/**
 * IAM ForAllValues on dynamodb:LeadingKeys is true when the key is omitted.
 * A matching request must present at least one partition key, and every
 * presented key must match an allowed value or prefix.
 */
export function dynamoLeadingKeysAllow(allowed: readonly string[], presented: readonly string[] | null | undefined): boolean {
  if (presented == null || presented.length === 0) return false;
  return presented.every((key) => allowed.some((pattern) => matchesLeadingKey(pattern, key)));
}

function matchesLeadingKey(pattern: string, key: string): boolean {
  if (pattern.endsWith("*")) return key.startsWith(pattern.slice(0, -1));
  return key === pattern;
}

export const CHAT_CONVERSATION_KEYS = ["chat#*"] as const;
export const CHAT_OUTBOX_KEYS = ["chat-outbox#*"] as const;
export const CHAT_TRANSACTION_KEYS = ["chat#*", "chat-outbox#*"] as const;
export const CHAT_ACTIVE_QUERY_KEYS = ["chat-active"] as const;
export const CHAT_OUTBOX_QUERY_KEYS = ["chat-outbox-pending", "chat-outbox-publishing"] as const;
