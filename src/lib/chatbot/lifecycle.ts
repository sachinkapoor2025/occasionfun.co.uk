import {
  CHAT_ACTIVE,
  CHAT_EMAIL_FAILED,
  CHAT_EMAIL_PENDING,
  CHAT_EMAIL_SENDING,
  CHAT_EMAIL_SENT,
  EMAIL_LOCK_MS,
  MAX_EMAIL_ATTEMPTS,
  REOPEN_MS,
  type ChatRecord,
  type ClosureReason,
  inactivityDeadline,
} from "./types";

export type ChatPatch = Partial<ChatRecord> & { notificationStatus: string };

export function isInactivityDue(record: ChatRecord, now: Date): boolean {
  return (
    record.notificationStatus === CHAT_ACTIVE &&
    record.notificationDueAt <= now.toISOString()
  );
}

/** A new visitor message moves the deadline. A close cannot win if that deadline is still ahead. */
export function closePatch(
  record: ChatRecord,
  now: Date,
  reason: ClosureReason,
): ChatPatch | null {
  if (record.notificationStatus !== CHAT_ACTIVE) return null;
  if (reason === "INACTIVITY" && !isInactivityDue(record, now)) return null;
  const at = now.toISOString();
  return {
    notificationStatus: CHAT_EMAIL_PENDING,
    notificationDueAt: at,
    closedAt: at,
    updatedAt: at,
    closureReason: reason,
    closureGeneration: record.closureGeneration + 1,
  };
}

/** Visitor messages are the only events that move the inactivity clock. */
export function visitorActivityFields(record: ChatRecord, at: string): {
  lastActivityAt: string;
  lastMessageAt: string;
  activityVersion: number;
  notificationDueAt: string;
} {
  return {
    lastActivityAt: at,
    lastMessageAt: at,
    activityVersion: record.activityVersion + 1,
    notificationDueAt: inactivityDeadline(at),
  };
}

export type ReopenDecision =
  | { outcome: "patch"; patch: ChatPatch }
  | { outcome: "open" }
  | { outcome: "busy" }
  | { outcome: "expired" }
  | { outcome: "unavailable" };

export function reopenDecision(record: ChatRecord, now: Date): ReopenDecision {
  if (record.notificationStatus === CHAT_ACTIVE) return { outcome: "open" };
  if (record.notificationStatus === CHAT_EMAIL_SENDING) return { outcome: "busy" };
  if (!record.closedAt) return { outcome: "unavailable" };
  if (Date.parse(now.toISOString()) - Date.parse(record.closedAt) > REOPEN_MS) {
    return { outcome: "expired" };
  }
  const unsent =
    record.emailedGeneration < record.closureGeneration &&
    (record.notificationStatus === CHAT_EMAIL_PENDING ||
      record.notificationStatus === CHAT_EMAIL_FAILED);
  const at = now.toISOString();
  return {
    outcome: "patch",
    patch: {
      notificationStatus: CHAT_ACTIVE,
      notificationDueAt: inactivityDeadline(at),
      lastMessageAt: at,
      reopenedAt: at,
      updatedAt: at,
      closureReason: null,
      closureGeneration: unsent ? Math.max(0, record.closureGeneration - 1) : record.closureGeneration,
    },
  };
}

export function canClaimEmail(record: ChatRecord, now: Date): boolean {
  if (record.emailedGeneration >= record.closureGeneration) return false;
  if (record.emailAttemptCount >= MAX_EMAIL_ATTEMPTS && record.notificationStatus !== CHAT_EMAIL_SENDING) {
    return false;
  }
  if (record.notificationStatus === CHAT_EMAIL_PENDING) return true;
  if (record.notificationStatus === CHAT_EMAIL_FAILED) return record.emailAttemptCount < MAX_EMAIL_ATTEMPTS;
  if (record.notificationStatus === CHAT_EMAIL_SENDING) return record.notificationDueAt <= now.toISOString();
  return false;
}

export function claimEmailPatch(record: ChatRecord, now: Date, owner: string): ChatPatch | null {
  if (!canClaimEmail(record, now)) return null;
  const at = now.toISOString();
  return {
    notificationStatus: CHAT_EMAIL_SENDING,
    notificationDueAt: new Date(now.getTime() + EMAIL_LOCK_MS).toISOString(),
    sendingOwner: owner,
    emailAttemptCount: record.emailAttemptCount + 1,
    updatedAt: at,
  };
}

/**
 * SMTP failed before acceptance, or the worker is giving the queue another try.
 * Stay in sending with an expired lock so the redelivery can claim. Do not
 * return to chat-email-pending: that status is only created with the outbox.
 */
export function releaseEmailLockPatch(now: Date): ChatPatch {
  const at = now.toISOString();
  return {
    notificationStatus: CHAT_EMAIL_SENDING,
    notificationDueAt: at,
    updatedAt: at,
    sendingOwner: undefined,
  };
}

export function emailFailedPatch(now: Date): ChatPatch {
  const at = now.toISOString();
  return {
    notificationStatus: CHAT_EMAIL_FAILED,
    notificationDueAt: at,
    updatedAt: at,
    sendingOwner: undefined,
  };
}

export function emailSentPatch(record: ChatRecord, now: Date): ChatPatch {
  return {
    notificationStatus: CHAT_EMAIL_SENT,
    emailedGeneration: record.closureGeneration,
    notificationDueAt: now.toISOString(),
    updatedAt: now.toISOString(),
    sendingOwner: undefined,
  };
}

export function emailRetryPatch(record: ChatRecord, now: Date, failed: boolean): ChatPatch {
  const at = now.toISOString();
  if (failed || record.emailAttemptCount >= MAX_EMAIL_ATTEMPTS) {
    return {
      notificationStatus: CHAT_EMAIL_FAILED,
      notificationDueAt: at,
      updatedAt: at,
      sendingOwner: undefined,
    };
  }
  return {
    notificationStatus: CHAT_EMAIL_PENDING,
    notificationDueAt: new Date(now.getTime() + 5 * 60 * 1000).toISOString(),
    updatedAt: at,
    sendingOwner: undefined,
  };
}

export function withinMessageGap(record: ChatRecord, now: Date): boolean {
  if (record.visitorMessageCount === 0) return false;
  return now.getTime() - Date.parse(record.lastMessageAt) < 1_500;
}
