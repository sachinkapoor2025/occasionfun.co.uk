export const CHAT_ACTIVE = "chat-active";
export const CHAT_EMAIL_PENDING = "chat-email-pending";
export const CHAT_EMAIL_SENDING = "chat-email-sending";
export const CHAT_EMAIL_SENT = "chat-email-sent";
export const CHAT_EMAIL_FAILED = "chat-email-failed";

/** Contact-form notification statuses. Chat rows must never use these. */
export const CONTACT_NOTIFICATION_STATUSES = ["pending", "sending", "sent", "failed"] as const;

export const INACTIVITY_MS = 5 * 60 * 1000;
export const REOPEN_MS = 30 * 24 * 60 * 60 * 1000;
export const EMAIL_LOCK_MS = 90 * 1000;
export const MAX_EMAIL_ATTEMPTS = 6;
export const MIN_MESSAGE_GAP_MS = 1_500;
export const MAX_VISITOR_MESSAGES = 40;
export const MAX_CHAT_BODY_BYTES = 8_192;
/**
 * DynamoDB rejects an item at 400 KB. This ceiling is the UTF-8 size of the
 * stored JSON document, which is larger than the native item for string
 * attributes, and leaves room for attribute type overhead.
 */
export const MAX_CHAT_ITEM_BYTES = 350_000;

export type ClosureReason = "INACTIVITY" | "MANUAL";

export type ChatEnquiry = {
  selectedServices: Array<{ slug: string; title: string }>;
  customRequirement: string | null;
  requirementDescription: string;
  followUps: Array<{ serviceSlug: string | null; question: string; answer: string }>;
  enquiryStatus: "submitted";
  submittedAt: string;
};

export type ChatMessage = {
  messageId: string;
  role: "visitor" | "assistant";
  content: string;
  createdAt: string;
  sequence: number;
};

export type ChatRecord = {
  conversationId: string;
  tokenHash: string;
  name: string;
  email: string;
  phone: string;
  companyName: string | null;
  notificationStatus: string;
  notificationDueAt: string;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string;
  /** Set only when a visitor message is accepted. A greeting or checkpoint does not set it. */
  lastActivityAt: string | null;
  /** Increments once per accepted visitor message. */
  activityVersion: number;
  /** DynamoDB TTL, epoch seconds. Shared attribute name with contact leads; value is not a contact status. */
  expiresAt: number;
  closedAt: string | null;
  reopenedAt: string | null;
  closureReason: ClosureReason | null;
  closureGeneration: number;
  emailedGeneration: number;
  emailAttemptCount: number;
  sendingOwner?: string;
  messages: ChatMessage[];
  visitorMessageCount: number;
  /** Present only after the visitor submits the guided enquiry. */
  enquiry?: ChatEnquiry;
};

export type PublicEmailStatus = "NONE" | "PENDING" | "SENDING" | "SENT" | "FAILED";

export function isContactNotificationStatus(value: string): boolean {
  return (CONTACT_NOTIFICATION_STATUSES as readonly string[]).includes(value);
}

export function publicConversationStatus(status: string): "ACTIVE" | "COMPLETED" {
  return status === CHAT_ACTIVE ? "ACTIVE" : "COMPLETED";
}

export function publicEmailStatus(status: string): PublicEmailStatus {
  if (status === CHAT_EMAIL_PENDING) return "PENDING";
  if (status === CHAT_EMAIL_SENDING) return "SENDING";
  if (status === CHAT_EMAIL_SENT) return "SENT";
  if (status === CHAT_EMAIL_FAILED) return "FAILED";
  return "NONE";
}

export function inactivityDeadline(fromIso: string): string {
  return new Date(Date.parse(fromIso) + INACTIVITY_MS).toISOString();
}

export function chatKey(conversationId: string): string {
  return `chat#${conversationId}`;
}

/** Item written to the leads table. Contact notification statuses are never valid here. */
export function toChatItem(record: ChatRecord): Record<string, unknown> {
  const item: Record<string, unknown> = {
    idempotencyKey: chatKey(record.conversationId),
    recordType: "chat",
    ...record,
  };
  if (!record.sendingOwner) delete item.sendingOwner;
  return item;
}

export function chatItemByteSize(record: ChatRecord): number {
  return new TextEncoder().encode(JSON.stringify(toChatItem(record))).length;
}
