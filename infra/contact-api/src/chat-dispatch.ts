import { randomUUID } from "node:crypto";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import {
  CHAT_OUTBOX_PENDING,
  CHAT_OUTBOX_PUBLISHING,
  emailJob,
  type EmailJob,
  type OutboxRecord,
} from "../../../src/lib/chatbot/outbox";
import { createDynamoChatStore } from "./chatbot-dynamo";

export const DISPATCH_PAGE_SIZE = 25;
export const DISPATCH_MAX_PAGES = 4;
export const DISPATCH_STATUSES = [CHAT_OUTBOX_PENDING, CHAT_OUTBOX_PUBLISHING] as const;

export type DispatchSummary = {
  examined: number;
  published: number;
  recovered: number;
  released: number;
  unconfirmed: number;
  conflicts: number;
  pages: number;
  moreRemaining: boolean;
};

export type DispatchStore = {
  queryOutboxDue(
    status: (typeof DISPATCH_STATUSES)[number],
    dueBefore: string,
    limit: number,
    cursor?: Record<string, unknown>,
  ): Promise<{ records: OutboxRecord[]; cursor?: Record<string, unknown> }>;
  claimOutbox(record: OutboxRecord, owner: string, now: Date): Promise<"updated" | "conflict">;
  markOutboxPublished(record: OutboxRecord, owner: string, messageId: string, now: Date): Promise<"updated" | "conflict">;
  releaseOutbox(record: OutboxRecord, owner: string, now: Date): Promise<"updated" | "conflict">;
};

/**
 * Publishes due outbox rows. A crash after SendMessage and before the
 * published mark leaves the lease in place. The next pass publishes again.
 * The worker treats that second job as a duplicate.
 */
export async function dispatchOutbox(input: {
  store: DispatchStore;
  publish: (job: EmailJob) => Promise<string>;
  now?: Date;
  owner?: string;
  pageSize?: number;
  maxPages?: number;
}): Promise<DispatchSummary> {
  const now = input.now ?? new Date();
  const owner = input.owner ?? randomUUID();
  const dueBefore = now.toISOString();
  const pageSize = Math.min(Math.max(input.pageSize ?? DISPATCH_PAGE_SIZE, 1), DISPATCH_PAGE_SIZE);
  const maxPages = Math.min(Math.max(input.maxPages ?? DISPATCH_MAX_PAGES, 1), 20);
  const summary: DispatchSummary = {
    examined: 0,
    published: 0,
    recovered: 0,
    released: 0,
    unconfirmed: 0,
    conflicts: 0,
    pages: 0,
    moreRemaining: false,
  };

  for (const status of DISPATCH_STATUSES) {
    let cursor: Record<string, unknown> | undefined;
    let previousCursor = "";
    let exhausted = false;
    while (summary.pages < maxPages) {
      const page = await input.store.queryOutboxDue(status, dueBefore, pageSize, cursor);
      summary.pages += 1;
      for (const record of page.records) {
        summary.examined += 1;
        const outcome = await publishOne(input.store, input.publish, record, owner, now);
        summary[outcome] += 1;
      }
      if (!page.cursor) {
        exhausted = true;
        break;
      }
      const encoded = JSON.stringify(page.cursor);
      if (encoded === previousCursor) {
        summary.moreRemaining = true;
        return summary;
      }
      previousCursor = encoded;
      cursor = page.cursor;
    }
    if (!exhausted) summary.moreRemaining = true;
  }
  return summary;
}

async function publishOne(
  store: DispatchStore,
  publish: (job: EmailJob) => Promise<string>,
  record: OutboxRecord,
  owner: string,
  now: Date,
): Promise<"published" | "recovered" | "released" | "unconfirmed" | "conflicts"> {
  if (record.notificationStatus !== CHAT_OUTBOX_PENDING && record.notificationStatus !== CHAT_OUTBOX_PUBLISHING) {
    return "conflicts";
  }
  const recovering = record.notificationStatus === CHAT_OUTBOX_PUBLISHING;
  const claimed = await store.claimOutbox(record, owner, now);
  if (claimed !== "updated") return "conflicts";
  try {
    const messageId = await publish(emailJob(record));
    const marked = await store.markOutboxPublished(record, owner, messageId, now);
    if (marked !== "updated") return "unconfirmed";
    return recovering ? "recovered" : "published";
  } catch (error) {
    console.error(JSON.stringify({ event: "chat-dispatch-publish-failed", errorName: errorName(error) }));
    const released = await store.releaseOutbox(record, owner, now);
    return released === "updated" ? "released" : "unconfirmed";
  }
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "Error";
}

export function dispatchLog(summary: DispatchSummary): string {
  return JSON.stringify({ event: "chat-dispatch-finished", ...summary });
}

function queuePublisher(queueUrl: string): (job: EmailJob) => Promise<string> {
  const client = new SQSClient({});
  return async (job) => {
    const result = await client.send(
      new SendMessageCommand({
        QueueUrl: queueUrl,
        MessageBody: JSON.stringify({
          conversationId: job.conversationId,
          closureGeneration: job.closureGeneration,
          outboxKey: job.outboxKey,
        }),
      }),
    );
    return result.MessageId ?? "sent";
  };
}

export async function dispatchHandler(
  _event?: unknown,
  overrides?: {
    store?: DispatchStore;
    publish?: (job: EmailJob) => Promise<string>;
    now?: Date;
    owner?: string;
    pageSize?: number;
    maxPages?: number;
  },
): Promise<DispatchSummary> {
  const tableName = process.env.LEADS_TABLE_NAME;
  const queueUrl = process.env.CHAT_EMAIL_QUEUE_URL;
  if (!overrides?.store && !tableName) throw new Error("LEADS_TABLE_NAME is required");
  if (!overrides?.publish && !queueUrl) throw new Error("CHAT_EMAIL_QUEUE_URL is required");
  const store = overrides?.store ?? createDynamoChatStore(tableName ?? "", DynamoDBDocumentClient.from(new DynamoDBClient({})));
  const publish = overrides?.publish ?? queuePublisher(queueUrl ?? "");
  try {
    const summary = await dispatchOutbox({
      store,
      publish,
      now: overrides?.now,
      owner: overrides?.owner,
      pageSize: overrides?.pageSize,
      maxPages: overrides?.maxPages,
    });
    console.info(dispatchLog(summary));
    return summary;
  } catch (error) {
    console.error(JSON.stringify({ event: "chat-dispatch-failed", errorName: errorName(error) }));
    throw error;
  }
}
