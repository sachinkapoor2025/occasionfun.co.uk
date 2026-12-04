import { EMAIL_LOCK_MS } from "./types";

/** Distinct from contact statuses pending and sending, so contact retry never claims these rows. */
export const CHAT_OUTBOX_PENDING = "chat-outbox-pending";
export const CHAT_OUTBOX_PUBLISHING = "chat-outbox-publishing";
export const CHAT_OUTBOX_PUBLISHED = "chat-outbox-published";

export const DISPATCH_LEASE_MS = EMAIL_LOCK_MS;
export const DISPATCH_BACKOFF_MS = 30_000;

export type OutboxStatus =
  | typeof CHAT_OUTBOX_PENDING
  | typeof CHAT_OUTBOX_PUBLISHING
  | typeof CHAT_OUTBOX_PUBLISHED;

export type OutboxRecord = {
  outboxKey: string;
  conversationId: string;
  closureGeneration: number;
  notificationStatus: OutboxStatus;
  notificationDueAt: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: number;
  dispatchAttemptCount: number;
  dispatchOwner?: string;
  sqsMessageId?: string;
};

export type EmailJob = {
  conversationId: string;
  closureGeneration: number;
  outboxKey: string;
};

/** One outbox row per conversation closure. A second close of the same generation hits the same key. */
export function outboxKey(conversationId: string, closureGeneration: number): string {
  return `chat-outbox#${conversationId}#${closureGeneration}`;
}

export function newOutboxRecord(input: {
  conversationId: string;
  closureGeneration: number;
  expiresAt: number;
  now: string;
}): OutboxRecord {
  return {
    outboxKey: outboxKey(input.conversationId, input.closureGeneration),
    conversationId: input.conversationId,
    closureGeneration: input.closureGeneration,
    notificationStatus: CHAT_OUTBOX_PENDING,
    notificationDueAt: input.now,
    createdAt: input.now,
    updatedAt: input.now,
    expiresAt: input.expiresAt,
    dispatchAttemptCount: 0,
  };
}

export function outboxItem(record: OutboxRecord): Record<string, unknown> {
  const item: Record<string, unknown> = {
    idempotencyKey: record.outboxKey,
    recordType: "chat-outbox",
    outboxKey: record.outboxKey,
    conversationId: record.conversationId,
    closureGeneration: record.closureGeneration,
    notificationStatus: record.notificationStatus,
    notificationDueAt: record.notificationDueAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    expiresAt: record.expiresAt,
    dispatchAttemptCount: record.dispatchAttemptCount,
  };
  if (record.dispatchOwner) item.dispatchOwner = record.dispatchOwner;
  if (record.sqsMessageId) item.sqsMessageId = record.sqsMessageId;
  return item;
}

export function isDispatchDue(record: OutboxRecord, now: Date): boolean {
  const due = record.notificationStatus === CHAT_OUTBOX_PENDING || record.notificationStatus === CHAT_OUTBOX_PUBLISHING;
  return due && record.notificationDueAt <= now.toISOString();
}

export function claimDispatch(record: OutboxRecord, now: Date, owner: string): OutboxRecord | null {
  if (!isDispatchDue(record, now)) return null;
  const at = now.toISOString();
  return {
    ...record,
    notificationStatus: CHAT_OUTBOX_PUBLISHING,
    notificationDueAt: new Date(now.getTime() + DISPATCH_LEASE_MS).toISOString(),
    dispatchOwner: owner,
    dispatchAttemptCount: record.dispatchAttemptCount + 1,
    updatedAt: at,
  };
}

export function publishDispatch(record: OutboxRecord, now: Date, owner: string, messageId: string): OutboxRecord | null {
  if (record.notificationStatus !== CHAT_OUTBOX_PUBLISHING || record.dispatchOwner !== owner) return null;
  return {
    ...record,
    notificationStatus: CHAT_OUTBOX_PUBLISHED,
    notificationDueAt: now.toISOString(),
    updatedAt: now.toISOString(),
    sqsMessageId: messageId,
  };
}

/** The queue publish failed. Return the row to pending so the next pass can try again. */
export function releaseDispatch(record: OutboxRecord, now: Date, owner: string): OutboxRecord | null {
  if (record.notificationStatus !== CHAT_OUTBOX_PUBLISHING || record.dispatchOwner !== owner) return null;
  return {
    ...record,
    notificationStatus: CHAT_OUTBOX_PENDING,
    notificationDueAt: new Date(now.getTime() + DISPATCH_BACKOFF_MS).toISOString(),
    updatedAt: now.toISOString(),
    dispatchOwner: undefined,
  };
}

export function emailJob(record: OutboxRecord): EmailJob {
  return {
    conversationId: record.conversationId,
    closureGeneration: record.closureGeneration,
    outboxKey: record.outboxKey,
  };
}
