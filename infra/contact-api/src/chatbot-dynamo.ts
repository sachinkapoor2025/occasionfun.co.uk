import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  CHAT_EMAIL_PENDING,
  CHAT_ACTIVE,
  chatKey,
  isContactNotificationStatus,
  toChatItem,
  type ChatMessage,
  type ChatRecord,
} from "../../../src/lib/chatbot/types";
import { readStoredEnquiry } from "../../../src/lib/chatbot/enquiry";
import {
  CHAT_OUTBOX_PENDING,
  CHAT_OUTBOX_PUBLISHED,
  CHAT_OUTBOX_PUBLISHING,
  DISPATCH_BACKOFF_MS,
  DISPATCH_LEASE_MS,
  newOutboxRecord,
  outboxItem,
  type OutboxRecord,
} from "../../../src/lib/chatbot/outbox";
import type { ChatPatch } from "../../../src/lib/chatbot/lifecycle";
import type { ChatPatchOptions, ChatStore } from "./chatbot";

const INDEX = "notification-due";

export type ActiveDuePage = {
  records: ChatRecord[];
  cursor?: Record<string, unknown>;
};

export type OutboxDuePage = {
  records: OutboxRecord[];
  cursor?: Record<string, unknown>;
};

export type DynamoChatStore = ChatStore & {
  queryActiveDue(
    dueBefore: string,
    limit: number,
    cursor?: Record<string, unknown>,
  ): Promise<ActiveDuePage>;
  queryOutboxDue(
    status: typeof CHAT_OUTBOX_PENDING | typeof CHAT_OUTBOX_PUBLISHING,
    dueBefore: string,
    limit: number,
    cursor?: Record<string, unknown>,
  ): Promise<OutboxDuePage>;
  claimOutbox(record: OutboxRecord, owner: string, now: Date): Promise<"updated" | "conflict">;
  markOutboxPublished(record: OutboxRecord, owner: string, messageId: string, now: Date): Promise<"updated" | "conflict">;
  releaseOutbox(record: OutboxRecord, owner: string, now: Date): Promise<"updated" | "conflict">;
};

function isConflict(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "ConditionalCheckFailedException") return true;
  if (error.name !== "TransactionCanceledException") return false;
  const reasons = (error as { CancellationReasons?: Array<{ Code?: string }> }).CancellationReasons;
  if (!reasons) return true;
  return reasons.some((reason) => reason.Code === "ConditionalCheckFailed");
}

function conversationWrite(
  conversationId: string,
  expectedStatus: string,
  patch: ChatPatch,
  options: ChatPatchOptions | undefined,
): { names: Record<string, string>; values: Record<string, unknown>; condition: string; update: string } | "conflict" {
  if (isContactNotificationStatus(patch.notificationStatus)) return "conflict";
  const names: Record<string, string> = { "#status": "notificationStatus" };
  const values: Record<string, unknown> = { ":expected": expectedStatus };
  const sets: string[] = [];
  const removes: string[] = [];
  if (patch.sendingOwner === undefined && Object.prototype.hasOwnProperty.call(patch, "sendingOwner")) {
    removes.push("sendingOwner");
  }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    names[`#${key}`] = key;
    values[`:${key}`] = value;
    sets.push(`#${key} = :${key}`);
  }
  let condition = "#status = :expected";
  if (options?.dueBefore) {
    condition += " AND notificationDueAt <= :dueBefore";
    values[":dueBefore"] = options.dueBefore;
  }
  if (options?.expectedClosureGeneration !== undefined) {
    condition += " AND closureGeneration = :generation";
    values[":generation"] = options.expectedClosureGeneration;
  }
  if (options?.expectedActivityVersion !== undefined) {
    condition += " AND activityVersion = :activityVersion";
    values[":activityVersion"] = options.expectedActivityVersion;
  }
  return {
    names,
    values,
    condition,
    update: `${sets.length ? `SET ${sets.join(", ")}` : ""}${removes.length ? ` REMOVE ${removes.join(", ")}` : ""}`.trim(),
  };
}

function fromOutbox(item: Record<string, unknown> | undefined): OutboxRecord | null {
  if (!item || item.recordType !== "chat-outbox") return null;
  if (typeof item.conversationId !== "string" || typeof item.outboxKey !== "string") return null;
  if (typeof item.notificationStatus !== "string" || typeof item.notificationDueAt !== "string") return null;
  if (
    item.notificationStatus !== CHAT_OUTBOX_PENDING &&
    item.notificationStatus !== CHAT_OUTBOX_PUBLISHING &&
    item.notificationStatus !== CHAT_OUTBOX_PUBLISHED
  ) {
    return null;
  }
  return {
    outboxKey: item.outboxKey,
    conversationId: item.conversationId,
    closureGeneration: Number(item.closureGeneration ?? 0),
    notificationStatus: item.notificationStatus,
    notificationDueAt: item.notificationDueAt,
    createdAt: String(item.createdAt ?? ""),
    updatedAt: String(item.updatedAt ?? ""),
    expiresAt: typeof item.expiresAt === "number" ? item.expiresAt : 0,
    dispatchAttemptCount: Number(item.dispatchAttemptCount ?? 0),
    ...(typeof item.dispatchOwner === "string" ? { dispatchOwner: item.dispatchOwner } : {}),
    ...(typeof item.sqsMessageId === "string" ? { sqsMessageId: item.sqsMessageId } : {}),
  };
}

function isItemTooLarge(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== "ValidationException") return false;
  return /item size|maximum allowed size/i.test(error.message);
}

function fromItem(item: Record<string, unknown> | undefined): ChatRecord | null {
  if (!item || item.recordType !== "chat") return null;
  if (typeof item.conversationId !== "string" || typeof item.tokenHash !== "string") return null;
  if (typeof item.notificationStatus !== "string" || typeof item.notificationDueAt !== "string") return null;
  if (!Array.isArray(item.messages)) return null;
  const enquiry = readStoredEnquiry(item.enquiry);
  return {
    conversationId: item.conversationId,
    tokenHash: item.tokenHash,
    name: String(item.name ?? ""),
    email: String(item.email ?? ""),
    phone: String(item.phone ?? ""),
    companyName: typeof item.companyName === "string" ? item.companyName : null,
    notificationStatus: item.notificationStatus,
    notificationDueAt: item.notificationDueAt,
    createdAt: String(item.createdAt ?? ""),
    updatedAt: String(item.updatedAt ?? ""),
    lastMessageAt: String(item.lastMessageAt ?? ""),
    lastActivityAt: typeof item.lastActivityAt === "string" ? item.lastActivityAt : null,
    activityVersion: Number.isInteger(item.activityVersion) ? Number(item.activityVersion) : 0,
    expiresAt: typeof item.expiresAt === "number" ? item.expiresAt : 0,
    closedAt: typeof item.closedAt === "string" ? item.closedAt : null,
    reopenedAt: typeof item.reopenedAt === "string" ? item.reopenedAt : null,
    closureReason: item.closureReason === "MANUAL" || item.closureReason === "INACTIVITY" ? item.closureReason : null,
    closureGeneration: Number(item.closureGeneration ?? 0),
    emailedGeneration: Number(item.emailedGeneration ?? 0),
    emailAttemptCount: Number(item.emailAttemptCount ?? 0),
    ...(typeof item.sendingOwner === "string" ? { sendingOwner: item.sendingOwner } : {}),
    messages: item.messages as ChatMessage[],
    visitorMessageCount: Number(item.visitorMessageCount ?? 0),
    ...(enquiry ? { enquiry } : {}),
  };
}

export function createDynamoChatStore(tableName: string, client: DynamoDBDocumentClient): DynamoChatStore {
  return {
    async insert(record) {
      if (isContactNotificationStatus(record.notificationStatus)) return "rejected";
      try {
        await client.send(
          new PutCommand({
            TableName: tableName,
            Item: toChatItem(record),
            ConditionExpression: "attribute_not_exists(idempotencyKey)",
          }),
        );
        return "created";
      } catch (error) {
        if (isConflict(error)) return "duplicate";
        throw error;
      }
    },
    async read(conversationId) {
      const result = await client.send(
        new GetCommand({ TableName: tableName, Key: { idempotencyKey: chatKey(conversationId) } }),
      );
      return fromItem(result.Item as Record<string, unknown> | undefined);
    },
    async applyPatch(conversationId, expectedStatus, patch, options) {
      const write = conversationWrite(conversationId, expectedStatus, patch, options);
      if (write === "conflict") return "conflict";
      try {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { idempotencyKey: chatKey(conversationId) },
            ConditionExpression: write.condition,
            UpdateExpression: write.update,
            ExpressionAttributeNames: write.names,
            ExpressionAttributeValues: write.values,
          }),
        );
        return "updated";
      } catch (error) {
        if (isConflict(error)) return "conflict";
        throw error;
      }
    },
    async completeWithOutbox(conversationId, expectedStatus, patch, options) {
      if (patch.notificationStatus !== CHAT_EMAIL_PENDING || typeof patch.closureGeneration !== "number") return "conflict";
      const write = conversationWrite(conversationId, expectedStatus, patch, options);
      if (write === "conflict") return "conflict";
      const created = newOutboxRecord({
        conversationId,
        closureGeneration: patch.closureGeneration,
        expiresAt: options?.expiresAt ?? 0,
        now: String(patch.updatedAt ?? patch.notificationDueAt ?? new Date().toISOString()),
      });
      try {
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: tableName,
                  Key: { idempotencyKey: chatKey(conversationId) },
                  ConditionExpression: write.condition,
                  UpdateExpression: write.update,
                  ExpressionAttributeNames: write.names,
                  ExpressionAttributeValues: write.values,
                },
              },
              {
                Put: {
                  TableName: tableName,
                  Item: outboxItem(created),
                  ConditionExpression: "attribute_not_exists(idempotencyKey)",
                },
              },
            ],
          }),
        );
        return "updated";
      } catch (error) {
        if (isConflict(error)) return "conflict";
        throw error;
      }
    },
    async appendMessages(conversationId, tokenHash, messages, fields) {
      try {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { idempotencyKey: chatKey(conversationId) },
            ConditionExpression:
              "notificationStatus = :active AND tokenHash = :token AND activityVersion = :expectedVersion",
            UpdateExpression:
              "SET #messages = list_append(if_not_exists(#messages, :empty), :added), lastMessageAt = :last, lastActivityAt = :activity, notificationDueAt = :due, updatedAt = :updated, visitorMessageCount = :count, activityVersion = :version",
            ExpressionAttributeNames: { "#messages": "messages" },
            ExpressionAttributeValues: {
              ":active": "chat-active",
              ":token": tokenHash,
              ":expectedVersion": fields.expectedActivityVersion,
              ":empty": [],
              ":added": messages,
              ":last": fields.lastMessageAt,
              ":activity": fields.lastActivityAt,
              ":due": fields.notificationDueAt,
              ":updated": fields.updatedAt,
              ":count": fields.visitorMessageCount,
              ":version": fields.activityVersion,
            },
          }),
        );
        return "updated";
      } catch (error) {
        if (isConflict(error)) return "conflict";
        if (isItemTooLarge(error)) return "too_large";
        throw error;
      }
    },
    async listDue(status, dueBefore, limit) {
      const result = await client.send(
        new QueryCommand({
          TableName: tableName,
          IndexName: INDEX,
          KeyConditionExpression: "notificationStatus = :status AND notificationDueAt <= :due",
          ExpressionAttributeValues: { ":status": status, ":due": dueBefore },
          Limit: limit,
        }),
      );
      return (result.Items ?? [])
        .map((item) => fromItem(item as Record<string, unknown>))
        .filter((item): item is ChatRecord => item !== null);
    },
    async queryActiveDue(dueBefore, limit, cursor) {
      const result = await client.send(
        new QueryCommand({
          TableName: tableName,
          IndexName: INDEX,
          KeyConditionExpression: "notificationStatus = :status AND notificationDueAt <= :due",
          ExpressionAttributeValues: { ":status": CHAT_ACTIVE, ":due": dueBefore },
          Limit: limit,
          ...(cursor ? { ExclusiveStartKey: cursor } : {}),
        }),
      );
      return {
        records: (result.Items ?? [])
          .map((item) => fromItem(item as Record<string, unknown>))
          .filter((item): item is ChatRecord => item !== null && item.notificationStatus === CHAT_ACTIVE),
        ...(result.LastEvaluatedKey ? { cursor: result.LastEvaluatedKey as Record<string, unknown> } : {}),
      };
    },
    async queryOutboxDue(status, dueBefore, limit, cursor) {
      const result = await client.send(
        new QueryCommand({
          TableName: tableName,
          IndexName: INDEX,
          KeyConditionExpression: "notificationStatus = :status AND notificationDueAt <= :due",
          ExpressionAttributeValues: { ":status": status, ":due": dueBefore },
          Limit: limit,
          ...(cursor ? { ExclusiveStartKey: cursor } : {}),
        }),
      );
      return {
        records: (result.Items ?? [])
          .map((item) => fromOutbox(item as Record<string, unknown>))
          .filter((item): item is OutboxRecord => item !== null && item.notificationStatus === status),
        ...(result.LastEvaluatedKey ? { cursor: result.LastEvaluatedKey as Record<string, unknown> } : {}),
      };
    },
    async claimOutbox(record, owner, now) {
      const at = now.toISOString();
      return updateOutbox(client, tableName, record.outboxKey, {
        condition: "notificationStatus = :expected AND notificationDueAt <= :due AND closureGeneration = :generation",
        values: {
          ":expected": record.notificationStatus,
          ":due": at,
          ":generation": record.closureGeneration,
          ":status": CHAT_OUTBOX_PUBLISHING,
          ":nextDue": new Date(now.getTime() + DISPATCH_LEASE_MS).toISOString(),
          ":owner": owner,
          ":attempts": record.dispatchAttemptCount + 1,
          ":updated": at,
        },
        update:
          "SET notificationStatus = :status, notificationDueAt = :nextDue, dispatchOwner = :owner, dispatchAttemptCount = :attempts, updatedAt = :updated",
      });
    },
    async markOutboxPublished(record, owner, messageId, now) {
      const at = now.toISOString();
      return updateOutbox(client, tableName, record.outboxKey, {
        condition: "notificationStatus = :publishing AND dispatchOwner = :owner AND closureGeneration = :generation",
        values: {
          ":publishing": CHAT_OUTBOX_PUBLISHING,
          ":owner": owner,
          ":generation": record.closureGeneration,
          ":status": CHAT_OUTBOX_PUBLISHED,
          ":due": at,
          ":updated": at,
          ":message": messageId,
        },
        update:
          "SET notificationStatus = :status, notificationDueAt = :due, updatedAt = :updated, sqsMessageId = :message",
      });
    },
    async releaseOutbox(record, owner, now) {
      const at = now.toISOString();
      return updateOutbox(client, tableName, record.outboxKey, {
        condition: "notificationStatus = :publishing AND dispatchOwner = :owner",
        values: {
          ":publishing": CHAT_OUTBOX_PUBLISHING,
          ":owner": owner,
          ":status": CHAT_OUTBOX_PENDING,
          ":due": new Date(now.getTime() + DISPATCH_BACKOFF_MS).toISOString(),
          ":updated": at,
        },
        update: "SET notificationStatus = :status, notificationDueAt = :due, updatedAt = :updated REMOVE dispatchOwner",
      });
    },
  };
}

async function updateOutbox(
  client: DynamoDBDocumentClient,
  tableName: string,
  outboxKey: string,
  write: { condition: string; values: Record<string, unknown>; update: string },
): Promise<"updated" | "conflict"> {
  try {
    await client.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { idempotencyKey: outboxKey },
        ConditionExpression: write.condition,
        UpdateExpression: write.update,
        ExpressionAttributeValues: write.values,
      }),
    );
    return "updated";
  } catch (error) {
    if (isConflict(error)) return "conflict";
    throw error;
  }
}
