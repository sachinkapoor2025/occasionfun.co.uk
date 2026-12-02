import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  type GetCommandInput,
  type QueryCommandInput,
} from "@aws-sdk/lib-dynamodb";
import { outboxKey, type OutboxStatus } from "../../../src/lib/chatbot/outbox";
import {
  CHAT_ACTIVE,
  CHAT_EMAIL_FAILED,
  CHAT_EMAIL_PENDING,
  CHAT_EMAIL_SENDING,
  CHAT_EMAIL_SENT,
  chatKey,
  publicConversationStatus,
  publicEmailStatus,
  type ChatEnquiry,
  type ChatMessage,
  type ClosureReason,
  type PublicEmailStatus,
} from "../../../src/lib/chatbot/types";

const INDEX = "notification-due";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CONVERSATION_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const CONVERSATION_FILTERS = ["all", "active", "completed", "pending", "sending", "sent", "failed"] as const;
export type ConversationFilter = (typeof CONVERSATION_FILTERS)[number];

const PARTITIONS: Record<ConversationFilter, readonly string[]> = {
  all: [CHAT_ACTIVE, CHAT_EMAIL_PENDING, CHAT_EMAIL_SENDING, CHAT_EMAIL_SENT, CHAT_EMAIL_FAILED],
  active: [CHAT_ACTIVE],
  completed: [CHAT_EMAIL_PENDING, CHAT_EMAIL_SENDING, CHAT_EMAIL_SENT, CHAT_EMAIL_FAILED],
  pending: [CHAT_EMAIL_PENDING],
  sending: [CHAT_EMAIL_SENDING],
  sent: [CHAT_EMAIL_SENT],
  failed: [CHAT_EMAIL_FAILED],
};

export type ConversationSummary = {
  conversationId: string;
  name: string;
  email: string;
  phone: string;
  companyName: string | null;
  status: "ACTIVE" | "COMPLETED";
  notificationStatus: PublicEmailStatus;
  closureReason: ClosureReason | null;
  createdAt: string;
  closedAt: string | null;
  updatedAt: string;
  visitorMessageCount: number;
};

export type ConversationDetail = ConversationSummary & {
  messages: ChatMessage[];
  outboxStatus: OutboxStatus | null;
  enquiry: ChatEnquiry | null;
};

export type ConversationQuery = {
  status: ConversationFilter;
  limit: number;
  from?: string;
  to?: string;
  cursor?: ConversationCursor;
};

export type ConversationCursor = {
  partitions: Record<string, { notificationDueAt: string; idempotencyKey: string } | "start" | "end">;
};

export type ConversationPage = {
  items: ConversationSummary[];
  cursor?: ConversationCursor;
};

export interface ConversationStore {
  list(query: ConversationQuery): Promise<ConversationPage>;
  get(conversationId: string): Promise<ConversationDetail | null>;
}

export class ConversationUnavailable extends Error {
  constructor() {
    super("conversation_unavailable");
  }
}

type QueryResult = {
  Items?: Record<string, unknown>[];
  LastEvaluatedKey?: Record<string, unknown>;
};

export type ConversationDynamo = {
  query(input: Record<string, unknown>): Promise<QueryResult>;
  get(input: Record<string, unknown>): Promise<{ Item?: Record<string, unknown> }>;
};

type ListedRow = { item: ConversationSummary; partition: string; due: string; key: string };
type PartitionMark = { notificationDueAt: string; idempotencyKey: string } | "start" | "end";

export function isConversationId(value: string): boolean {
  return CONVERSATION_ID.test(value);
}

export function parseConversationQuery(
  parameters: Record<string, string | undefined> | undefined,
): { query: ConversationQuery } | { error: "invalid_query" } {
  const status = CONVERSATION_FILTERS.find((item) => item === parameters?.status) ?? "all";
  const limit = pageLimit(parameters?.limit);
  if (limit === null) return { error: "invalid_query" };
  const from = parameters?.from;
  const to = parameters?.to;
  if ((from === undefined) !== (to === undefined)) return { error: "invalid_query" };
  if (from !== undefined && to !== undefined) {
    if (!DATE.test(from) || !DATE.test(to) || from > to) return { error: "invalid_query" };
  }
  const cursor = parameters?.cursor ? decodeCursor(parameters.cursor, PARTITIONS[status]) : undefined;
  if (parameters?.cursor && !cursor) return { error: "invalid_query" };
  const unexpected = Object.keys(parameters ?? {}).filter(
    (key) => !["status", "limit", "from", "to", "cursor"].includes(key),
  );
  if (unexpected.length > 0) return { error: "invalid_query" };
  return {
    query: {
      status,
      limit,
      ...(from && to ? { from, to } : {}),
      ...(cursor ? { cursor } : {}),
    },
  };
}

export function encodeConversationCursor(cursor: ConversationCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function conversationStore(tableName: string, dynamo: ConversationDynamo): ConversationStore {
  return {
    async list(query) {
      const partitions = PARTITIONS[query.status];
      const fetched = new Map<string, { rows: ListedRow[]; exhausted: boolean }>();
      const rows: ListedRow[] = [];
      for (const partition of partitions) {
        const start = query.cursor?.partitions[partition];
        if (start === "end") {
          fetched.set(partition, { rows: [], exhausted: true });
          continue;
        }
        const page = await readPartition(dynamo, tableName, partition, query, start);
        fetched.set(partition, page);
        rows.push(...page.rows);
      }
      const ordered = rows.sort(byNewest);
      const chosen = ordered.slice(0, query.limit);
      const marks: Record<string, PartitionMark> = {};
      for (const partition of partitions) {
        const page = fetched.get(partition) ?? { rows: [], exhausted: true };
        const included = chosen.filter((row) => row.partition === partition);
        if (page.exhausted && page.rows.length === 0) {
          marks[partition] = "end";
          continue;
        }
        if (included.length === 0) {
          marks[partition] = query.cursor?.partitions[partition] ?? "start";
          continue;
        }
        const last = included[included.length - 1];
        const lastFetched = page.rows[page.rows.length - 1];
        marks[partition] =
          page.exhausted && last.key === lastFetched?.key
            ? "end"
            : { notificationDueAt: last.due, idempotencyKey: last.key };
      }
      const unfinished = partitions.some((partition) => marks[partition] !== "end");
      return {
        items: chosen.map((row) => row.item),
        ...(unfinished ? { cursor: { partitions: marks } } : {}),
      };
    },
    async get(conversationId) {
      const result = await dynamo.get({
        TableName: tableName,
        Key: { idempotencyKey: chatKey(conversationId) },
      });
      const item = readDetail(result.Item);
      if (!item) return null;
      let outboxStatus: OutboxStatus | null = null;
      if (item.closureGeneration > 0) {
        const outbox = await dynamo.get({
          TableName: tableName,
          Key: { idempotencyKey: outboxKey(conversationId, item.closureGeneration) },
        });
        outboxStatus = readOutboxStatus(outbox.Item);
      }
      const { closureGeneration, ...detail } = item;
      void closureGeneration;
      return { ...detail, outboxStatus };
    },
  };
}

export function createDynamoConversationStore(tableName: string): ConversationStore {
  const document = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });
  const dynamo: ConversationDynamo = {
    query: (input) => document.send(new QueryCommand(input as QueryCommandInput)),
    get: (input) => document.send(new GetCommand(input as GetCommandInput)),
  };
  const store = conversationStore(tableName, dynamo);
  return {
    list: (query) => guard(() => store.list(query)),
    get: (id) => guard(() => store.get(id)),
  };
}

async function readPartition(
  dynamo: ConversationDynamo,
  tableName: string,
  partition: string,
  query: ConversationQuery,
  start: PartitionMark | undefined,
): Promise<{ rows: ListedRow[]; exhausted: boolean }> {
  const rows: ListedRow[] = [];
  let exclusive = start && start !== "end" && start !== "start" ? start : undefined;
  let exhausted = false;
  for (let attempt = 0; attempt < 5 && rows.length < query.limit; attempt += 1) {
    const names: Record<string, string> = { "#status": "notificationStatus" };
    const values: Record<string, unknown> = { ":status": partition };
    const filter = dateFilter(query, names, values);
    const result = await dynamo.query({
      TableName: tableName,
      IndexName: INDEX,
      KeyConditionExpression: "#status = :status",
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      ScanIndexForward: false,
      Limit: query.limit,
      ...(filter ? { FilterExpression: filter } : {}),
      ...(exclusive
        ? {
            ExclusiveStartKey: {
              notificationStatus: partition,
              notificationDueAt: exclusive.notificationDueAt,
              idempotencyKey: exclusive.idempotencyKey,
            },
          }
        : {}),
    });
    for (const item of result.Items ?? []) {
      const row = readSummary(item);
      if (!row) continue;
      rows.push({ item: row.summary, partition, due: row.due, key: row.key });
    }
    if (!result.LastEvaluatedKey) {
      exhausted = true;
      break;
    }
    const key = result.LastEvaluatedKey;
    if (typeof key.notificationDueAt !== "string" || typeof key.idempotencyKey !== "string") {
      throw new ConversationUnavailable();
    }
    exclusive = { notificationDueAt: key.notificationDueAt, idempotencyKey: key.idempotencyKey };
    if (!filter) break;
  }
  return { rows, exhausted };
}

function dateFilter(
  query: ConversationQuery,
  names: Record<string, string>,
  values: Record<string, unknown>,
): string {
  if (!query.from || !query.to) return "";
  names["#created"] = "createdAt";
  values[":from"] = `${query.from}T00:00:00.000Z`;
  values[":to"] = `${query.to}T23:59:59.999Z`;
  return "#created BETWEEN :from AND :to";
}

function readSummary(item: Record<string, unknown> | undefined): { summary: ConversationSummary; due: string; key: string } | null {
  const record = readRecord(item);
  if (!record) return null;
  return {
    summary: {
      conversationId: record.conversationId,
      name: record.name,
      email: record.email,
      phone: record.phone,
      companyName: record.companyName,
      status: publicConversationStatus(record.notificationStatus),
      notificationStatus: publicEmailStatus(record.notificationStatus),
      closureReason: record.closureReason,
      createdAt: record.createdAt,
      closedAt: record.closedAt,
      updatedAt: record.updatedAt,
      visitorMessageCount: record.visitorMessageCount,
    },
    due: record.notificationDueAt,
    key: record.idempotencyKey,
  };
}

function readDetail(item: Record<string, unknown> | undefined): (ConversationDetail & { closureGeneration: number }) | null {
  const record = readRecord(item);
  if (!record || !Array.isArray(item?.messages)) return null;
  const summary = readSummary(item);
  if (!summary) return null;
  return {
    ...summary.summary,
    messages: record.messages,
    outboxStatus: null,
    enquiry: readEnquiry(item?.enquiry),
    closureGeneration: record.closureGeneration,
  };
}

function readEnquiry(value: unknown): ChatEnquiry | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (record.enquiryStatus !== "submitted" || typeof record.submittedAt !== "string") return null;
  if (typeof record.requirementDescription !== "string" || record.requirementDescription.length > 2_000) return null;
  if (record.customRequirement !== null && typeof record.customRequirement !== "string") return null;
  if (!Array.isArray(record.selectedServices) || record.selectedServices.length > 8) return null;
  if (!Array.isArray(record.followUps) || record.followUps.length > 6) return null;
  const selectedServices: ChatEnquiry["selectedServices"] = [];
  for (const service of record.selectedServices) {
    if (!service || typeof service !== "object") return null;
    const row = service as Record<string, unknown>;
    if (typeof row.slug !== "string" || !/^[a-z0-9-]{3,64}$/.test(row.slug) || typeof row.title !== "string" || row.title.length > 160) {
      return null;
    }
    selectedServices.push({ slug: row.slug, title: row.title });
  }
  const followUps: ChatEnquiry["followUps"] = [];
  for (const item of record.followUps) {
    if (!item || typeof item !== "object") return null;
    const row = item as Record<string, unknown>;
    if (row.serviceSlug !== null && typeof row.serviceSlug !== "string") return null;
    if (typeof row.question !== "string" || typeof row.answer !== "string") return null;
    followUps.push({ serviceSlug: row.serviceSlug, question: row.question, answer: row.answer });
  }
  return {
    selectedServices,
    customRequirement: typeof record.customRequirement === "string" && record.customRequirement.trim() ? record.customRequirement : null,
    requirementDescription: record.requirementDescription,
    followUps,
    enquiryStatus: "submitted",
    submittedAt: record.submittedAt,
  };
}

function readRecord(item: Record<string, unknown> | undefined): {
  conversationId: string;
  idempotencyKey: string;
  notificationStatus: string;
  notificationDueAt: string;
  name: string;
  email: string;
  phone: string;
  companyName: string | null;
  closureReason: ClosureReason | null;
  createdAt: string;
  closedAt: string | null;
  updatedAt: string;
  visitorMessageCount: number;
  closureGeneration: number;
  messages: ChatMessage[];
} | null {
  if (!item || item.recordType !== "chat") return null;
  if (typeof item.conversationId !== "string" || !isConversationId(item.conversationId)) return null;
  if (typeof item.idempotencyKey !== "string" || item.idempotencyKey !== chatKey(item.conversationId)) return null;
  if (typeof item.notificationStatus !== "string" || typeof item.notificationDueAt !== "string") return null;
  if (typeof item.name !== "string" || typeof item.email !== "string" || typeof item.phone !== "string") return null;
  if (typeof item.createdAt !== "string" || typeof item.updatedAt !== "string") return null;
  const closureReason: ClosureReason | null =
    item.closureReason === "MANUAL" || item.closureReason === "INACTIVITY" ? item.closureReason : null;
  const messages = Array.isArray(item.messages) ? item.messages.filter(isMessage) : [];
  return {
    conversationId: item.conversationId,
    idempotencyKey: item.idempotencyKey,
    notificationStatus: item.notificationStatus,
    notificationDueAt: item.notificationDueAt,
    name: item.name,
    email: item.email,
    phone: item.phone,
    companyName: typeof item.companyName === "string" ? item.companyName : null,
    closureReason,
    createdAt: item.createdAt,
    closedAt: typeof item.closedAt === "string" ? item.closedAt : null,
    updatedAt: item.updatedAt,
    visitorMessageCount: Number(item.visitorMessageCount ?? messages.filter((message) => message.role === "visitor").length),
    closureGeneration: Number(item.closureGeneration ?? 0),
    messages,
  };
}

function isMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as Record<string, unknown>;
  return (
    typeof message.messageId === "string" &&
    (message.role === "visitor" || message.role === "assistant") &&
    typeof message.content === "string" &&
    typeof message.createdAt === "string" &&
    typeof message.sequence === "number"
  );
}

function readOutboxStatus(item: Record<string, unknown> | undefined): OutboxStatus | null {
  if (!item || item.recordType !== "chat-outbox") return null;
  if (item.notificationStatus === "chat-outbox-pending") return "chat-outbox-pending";
  if (item.notificationStatus === "chat-outbox-publishing") return "chat-outbox-publishing";
  if (item.notificationStatus === "chat-outbox-published") return "chat-outbox-published";
  return null;
}

function byNewest(
  left: { due: string; key: string },
  right: { due: string; key: string },
): number {
  if (left.due === right.due) return right.key.localeCompare(left.key);
  return left.due < right.due ? 1 : -1;
}

function pageLimit(value: string | undefined): number | null {
  if (value === undefined) return 20;
  if (!/^\d+$/.test(value)) return null;
  const limit = Number(value);
  if (limit < 1 || limit > 50) return null;
  return limit;
}

function decodeCursor(value: string, partitions: readonly string[]): ConversationCursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as {
      partitions?: Record<string, unknown>;
    };
    if (!parsed.partitions || typeof parsed.partitions !== "object") return null;
    const keys = Object.keys(parsed.partitions);
    if (keys.length !== partitions.length || keys.some((key) => !partitions.includes(key))) return null;
    const marks: ConversationCursor["partitions"] = {};
    for (const partition of partitions) {
      const mark = parsed.partitions[partition];
      if (mark === "end" || mark === "start") {
        marks[partition] = mark;
        continue;
      }
      if (!mark || typeof mark !== "object") return null;
      const record = mark as { notificationDueAt?: unknown; idempotencyKey?: unknown };
      if (typeof record.notificationDueAt !== "string" || typeof record.idempotencyKey !== "string") return null;
      if (!record.idempotencyKey.startsWith("chat#")) return null;
      marks[partition] = {
        notificationDueAt: record.notificationDueAt,
        idempotencyKey: record.idempotencyKey,
      };
    }
    return { partitions: marks };
  } catch {
    return null;
  }
}

async function guard<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof ConversationUnavailable) throw error;
    throw new ConversationUnavailable();
  }
}
