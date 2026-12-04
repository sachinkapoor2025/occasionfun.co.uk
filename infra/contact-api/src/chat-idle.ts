import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { closePatch, type ChatPatch } from "../../../src/lib/chatbot/lifecycle";
import { CHAT_ACTIVE, isContactNotificationStatus, type ChatRecord } from "../../../src/lib/chatbot/types";
import { createDynamoChatStore, type ActiveDuePage } from "./chatbot-dynamo";

/** One minute can walk several index pages without holding the invocation open. */
export const IDLE_PAGE_SIZE = 25;
export const IDLE_MAX_PAGES = 4;

export type IdleSummary = {
  examined: number;
  completed: number;
  skipped: number;
  conflicts: number;
  pages: number;
  moreRemaining: boolean;
};

export type IdleStore = {
  queryActiveDue(
    dueBefore: string,
    limit: number,
    cursor?: Record<string, unknown>,
  ): Promise<ActiveDuePage>;
  read(conversationId: string): Promise<ChatRecord | null>;
  completeWithOutbox(
    conversationId: string,
    expectedStatus: string,
    patch: ChatPatch,
    options?: {
      dueBefore?: string;
      expectedClosureGeneration?: number;
      expectedActivityVersion?: number;
      expiresAt?: number;
    },
  ): Promise<"updated" | "conflict">;
};

/**
 * Completes chatbot conversations whose visitor inactivity deadline has passed.
 * The conversation update and its outbox row are one transaction.
 * This function never sends mail.
 */
export async function completeIdleConversations(input: {
  store: IdleStore;
  now?: Date;
  pageSize?: number;
  maxPages?: number;
}): Promise<IdleSummary> {
  const now = input.now ?? new Date();
  const dueBefore = now.toISOString();
  const pageSize = Math.min(Math.max(input.pageSize ?? IDLE_PAGE_SIZE, 1), IDLE_PAGE_SIZE);
  const maxPages = Math.min(Math.max(input.maxPages ?? IDLE_MAX_PAGES, 1), 20);
  const summary: IdleSummary = {
    examined: 0,
    completed: 0,
    skipped: 0,
    conflicts: 0,
    pages: 0,
    moreRemaining: false,
  };
  let cursor: Record<string, unknown> | undefined;
  let previousCursor = "";

  while (summary.pages < maxPages) {
    const page = await input.store.queryActiveDue(dueBefore, pageSize, cursor);
    summary.pages += 1;
    for (const candidate of page.records) {
      summary.examined += 1;
      const outcome = await completeOne(input.store, candidate, now, dueBefore);
      summary[outcome] += 1;
    }
    if (!page.cursor) return summary;
    const encoded = JSON.stringify(page.cursor);
    if (encoded === previousCursor) {
      summary.moreRemaining = true;
      return summary;
    }
    previousCursor = encoded;
    cursor = page.cursor;
  }

  summary.moreRemaining = true;
  return summary;
}

async function completeOne(
  store: IdleStore,
  candidate: ChatRecord,
  now: Date,
  dueBefore: string,
): Promise<"completed" | "skipped" | "conflicts"> {
  if (candidate.notificationStatus !== CHAT_ACTIVE || isContactNotificationStatus(candidate.notificationStatus)) {
    return "skipped";
  }
  const latest = await store.read(candidate.conversationId);
  if (!latest || latest.notificationStatus !== CHAT_ACTIVE) return "skipped";
  if (latest.activityVersion !== candidate.activityVersion) return "skipped";
  if (latest.closureGeneration !== candidate.closureGeneration) return "skipped";
  const patch = closePatch(latest, now, "INACTIVITY");
  if (!patch || isContactNotificationStatus(patch.notificationStatus)) return "skipped";
  const result = await store.completeWithOutbox(latest.conversationId, CHAT_ACTIVE, patch, {
    dueBefore,
    expectedClosureGeneration: latest.closureGeneration,
    expectedActivityVersion: latest.activityVersion,
    expiresAt: latest.expiresAt,
  });
  return result === "updated" ? "completed" : "conflicts";
}

export function idleLogRecord(summary: IdleSummary): string {
  return JSON.stringify({
    event: "chat-idle-finished",
    examined: summary.examined,
    completed: summary.completed,
    skipped: summary.skipped,
    conflicts: summary.conflicts,
    pages: summary.pages,
    moreRemaining: summary.moreRemaining,
  });
}

function dynamoStore(): IdleStore {
  const tableName = process.env.LEADS_TABLE_NAME;
  if (!tableName) throw new Error("LEADS_TABLE_NAME is required");
  return createDynamoChatStore(tableName, DynamoDBDocumentClient.from(new DynamoDBClient({})));
}

export async function idleHandler(
  _event?: unknown,
  overrides?: { store?: IdleStore; now?: Date; pageSize?: number; maxPages?: number },
): Promise<IdleSummary> {
  try {
    const summary = await completeIdleConversations({
      store: overrides?.store ?? dynamoStore(),
      now: overrides?.now,
      pageSize: overrides?.pageSize,
      maxPages: overrides?.maxPages,
    });
    console.info(idleLogRecord(summary));
    return summary;
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "chat-idle-failed",
        errorName: error instanceof Error ? error.name : "Error",
      }),
    );
    throw error;
  }
}
