/**
 * Stored-list helper. campaignSending describes the saved list only.
 * No campaign worker calls campaignRecipientAllowed.
 *
 * Campaign delivery does not use this list. A campaign recipient must have
 * marketing consent and must not be unsubscribed, suppressed, or invalid.
 * The stored allowlist remains a demo note. An smtp-accepted sender is not
 * permission to send a campaign.
 */

export type CampaignSending = "blocked" | "restricted";

const EMAIL =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function normaliseEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isEmailAddress(value: string): boolean {
  const email = normaliseEmail(value);
  return email.length <= 200 && !/[\r\n]/.test(email) && EMAIL.test(email);
}

/** Describes the saved list. An empty list is "blocked"; any address is "restricted". */
export function campaignSending(emails: readonly string[]): CampaignSending {
  return emails.length === 0 ? "blocked" : "restricted";
}

/**
 * Empty list: every recipient is refused.
 * Matching is trimmed and case-insensitive.
 * An invalid address is refused.
 * Duplicate saved entries do not change the result.
 */
export function campaignRecipientAllowed(emails: readonly string[], recipient: string): boolean {
  if (emails.length === 0) return false;
  const target = normaliseEmail(recipient);
  if (!isEmailAddress(target)) return false;
  return emails.some((email) => normaliseEmail(email) === target);
}
