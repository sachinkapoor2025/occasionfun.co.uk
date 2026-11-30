import { isEmailAddress, normaliseEmail } from "./marketing-policy";

export const CSV_MAX_BYTES = 256_000;
export const CSV_MAX_ROWS = 500;
export const CONTACT_PAGE = 25;

export type SubscriptionStatus = "pending" | "subscribed" | "unsubscribed" | "archived";
export type ConsentStatus = "unknown" | "granted" | "withdrawn";

export type MarketingContact = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  tags: string[];
  custom: Record<string, string>;
  subscriptionStatus: SubscriptionStatus;
  consentStatus: ConsentStatus;
  consentSource: string | null;
  consentAt: string | null;
  unsubscribedAt: string | null;
  unsubscribeToken: string;
  createdAt: string;
  updatedAt: string;
};

export type CampaignStatus =
  | "DRAFT"
  | "SCHEDULED"
  | "QUEUED"
  | "SENDING"
  | "PAUSED"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export type RecipientState =
  | "PENDING"
  | "QUEUED"
  | "PROCESSING"
  | "ACCEPTED_BY_SMTP"
  | "FAILED"
  | "SKIPPED"
  | "CANCELLED";

export type RecipientCriteria = {
  mode: "all" | "tags" | "segment";
  tags: string[];
  segmentId: string | null;
  excludeTags: string[];
  excludeEmails: string[];
};

export type MarketingCampaign = {
  id: string;
  name: string;
  description: string;
  subject: string;
  senderName: string;
  senderEmail: string;
  replyTo: string;
  html: string;
  text: string;
  criteria: RecipientCriteria;
  status: CampaignStatus;
  scheduledAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  contentFrozen: boolean;
  stats: CampaignStats;
  sendWindowStart: string | null;
  sendWindowCount: number;
};

export type CampaignStats = {
  eligible: number;
  queued: number;
  processing: number;
  acceptedBySmtp: number;
  failed: number;
  skipped: number;
  cancelled: number;
  unsubscribed: number;
};

export type CampaignRecipient = {
  campaignId: string;
  email: string;
  contactId: string;
  state: RecipientState;
  idempotencyKey: string;
  attempts: number;
  claimToken: string | null;
  updatedAt: string;
  lastQueuedAt: string | null;
  lastError: string | null;
};

export const STARTER_TEMPLATES = [
  {
    id: "plain-note",
    name: "Plain note",
    subject: "A note from OccasionFun",
    html: "<p>Hello {{firstName}},</p><p>Write your message here.</p><p><a href=\"{{unsubscribeUrl}}\">Unsubscribe</a></p>",
    text: "Hello {{firstName}},\n\nWrite your message here.\n\nUnsubscribe: {{unsubscribeUrl}}",
  },
  {
    id: "invitation",
    name: "Invitation",
    subject: "You are invited",
    html: "<h1>Hello {{firstName}}</h1><p>Join us for the next OccasionFun briefing.</p><p><a href=\"{{unsubscribeUrl}}\">Unsubscribe</a></p>",
    text: "Hello {{firstName}},\n\nJoin us for the next OccasionFun briefing.\n\nUnsubscribe: {{unsubscribeUrl}}",
  },
] as const;

const TAG = /^[a-z0-9][a-z0-9-]{0,30}$/;
const CUSTOM_KEY = /^[a-z][a-z0-9_]{0,20}$/;
const NAME = /^[^\r\n<>]{0,80}$/;

export function emptyStats(): CampaignStats {
  return {
    eligible: 0,
    queued: 0,
    processing: 0,
    acceptedBySmtp: 0,
    failed: 0,
    skipped: 0,
    cancelled: 0,
    unsubscribed: 0,
  };
}

export function newToken(): string {
  return crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
}

export function isTag(value: string): boolean {
  return TAG.test(value);
}

export function readTags(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 10) return null;
  const tags: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return null;
    const tag = entry.trim().toLowerCase();
    if (!isTag(tag) || tags.includes(tag)) return null;
    tags.push(tag);
  }
  return tags;
}

export function readCustom(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 5) return null;
  const custom: Record<string, string> = {};
  for (const [key, field] of entries) {
    if (!CUSTOM_KEY.test(key) || typeof field !== "string" || field.length > 80 || /[\r\n]/.test(field)) return null;
    custom[key] = field;
  }
  return custom;
}

export function personName(value: unknown): string | null {
  if (typeof value !== "string" || !NAME.test(value.trim()) || value.trim().length > 80) return null;
  return value.trim();
}

/** Imported rows are not marketing recipients until consent is explicitly granted. */
export function contactIsEligible(contact: MarketingContact, suppressed: ReadonlySet<string>): boolean {
  return (
    contact.subscriptionStatus === "subscribed" &&
    contact.consentStatus === "granted" &&
    Boolean(contact.consentAt) &&
    !contact.unsubscribedAt &&
    isEmailAddress(contact.email) &&
    !suppressed.has(normaliseEmail(contact.email))
  );
}

export function matchesCriteria(
  contact: MarketingContact,
  criteria: RecipientCriteria,
  segmentTags: readonly string[],
  suppressed: ReadonlySet<string>,
): boolean {
  if (!contactIsEligible(contact, suppressed)) return false;
  const email = normaliseEmail(contact.email);
  if (criteria.excludeEmails.map(normaliseEmail).includes(email)) return false;
  if (criteria.excludeTags.some((tag) => contact.tags.includes(tag))) return false;
  if (criteria.mode === "all") return true;
  if (criteria.mode === "tags") return criteria.tags.some((tag) => contact.tags.includes(tag));
  return segmentTags.some((tag) => contact.tags.includes(tag));
}

export function idempotencyKey(campaignId: string, email: string): string {
  return `${campaignId}#${normaliseEmail(email)}`;
}

const EDITABLE: readonly CampaignStatus[] = ["DRAFT", "SCHEDULED"];

export function canEditCampaign(status: CampaignStatus): boolean {
  return EDITABLE.includes(status);
}

const TRANSITIONS: Record<CampaignStatus, readonly CampaignStatus[]> = {
  DRAFT: ["SCHEDULED", "CANCELLED"],
  SCHEDULED: ["DRAFT", "QUEUED", "CANCELLED"],
  QUEUED: ["SENDING", "PAUSED", "CANCELLED"],
  SENDING: ["PAUSED", "COMPLETED", "FAILED", "CANCELLED"],
  PAUSED: ["QUEUED", "CANCELLED"],
  COMPLETED: [],
  FAILED: [],
  CANCELLED: [],
};

export function canTransition(from: CampaignStatus, to: CampaignStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function sanitizeHtml(html: string): string {
  let value = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  value = value.replace(/<\/?(?:script|iframe|object|embed|form|link|meta|base)\b[^>]*>/gi, "");
  value = value.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  value = value.replace(/\s(?:href|src)\s*=\s*(['"])\s*(?:javascript|data):[^'"]*\1/gi, "");
  return value;
}

const TOKEN = /\{\{\s*(firstName|lastName|email|unsubscribeUrl)\s*\}\}/g;

export function personalise(template: string, values: { firstName: string; lastName: string; email: string; unsubscribeUrl: string }): string {
  return template.replace(TOKEN, (_match, name: string) => {
    const raw = values[name as keyof typeof values] ?? "";
    const value = name === "firstName" && raw.trim().length === 0 ? "there" : raw;
    return name === "unsubscribeUrl" ? value : escapeText(value);
  });
}

function escapeText(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

export function campaignContentErrors(campaign: Pick<MarketingCampaign, "name" | "subject" | "senderName" | "senderEmail" | "replyTo" | "html" | "text">): string[] {
  const errors: string[] = [];
  if (campaign.name.trim().length < 1 || campaign.name.length > 120) errors.push("name");
  if (campaign.subject.trim().length < 1 || campaign.subject.length > 200 || /[\r\n]/.test(campaign.subject)) errors.push("subject");
  if (!campaign.senderName.trim() || /[\r\n<>"]/.test(campaign.senderName)) errors.push("senderName");
  if (!isEmailAddress(campaign.senderEmail)) errors.push("senderEmail");
  if (!isEmailAddress(campaign.replyTo)) errors.push("replyTo");
  if (!campaign.html.includes("{{unsubscribeUrl}}") || !campaign.text.includes("{{unsubscribeUrl}}")) errors.push("unsubscribe");
  if (campaign.html.length > 100_000 || campaign.text.length > 20_000) errors.push("content");
  return errors;
}

export function csvCell(value: string): string {
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export type ImportRow = {
  email: string;
  firstName: string;
  lastName: string;
  tags: string[];
  consent: "granted" | "unknown";
};

export type ImportSummary = {
  imported: number;
  skipped: number;
  invalid: number;
  duplicate: number;
};

export function parseCsv(text: string): { rows: ImportRow[]; invalid: number } | "too_large" {
  if (Buffer.byteLength(text) > CSV_MAX_BYTES) return "too_large";
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return { rows: [], invalid: 0 };
  const header = splitCsvLine(lines[0]).map((cell) => cell.trim().toLowerCase());
  const emailAt = header.indexOf("email");
  if (emailAt === -1) return { rows: [], invalid: lines.length - 1 };
  if (lines.length - 1 > CSV_MAX_ROWS) return "too_large";
  const rows: ImportRow[] = [];
  let invalid = 0;
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line);
    const email = normaliseEmail(cells[emailAt] ?? "");
    const firstName = (cells[header.indexOf("firstname")] ?? "").trim();
    const lastName = (cells[header.indexOf("lastname")] ?? "").trim();
    const tags = (cells[header.indexOf("tags")] ?? "")
      .split(/[;|]/)
      .map((tag) => tag.trim().toLowerCase())
      .filter(Boolean);
    const consentCell = (cells[header.indexOf("consent")] ?? "").trim().toLowerCase();
    if (!isEmailAddress(email) || !NAME.test(firstName) || !NAME.test(lastName) || tags.some((tag) => !isTag(tag))) {
      invalid += 1;
      continue;
    }
    rows.push({
      email,
      firstName,
      lastName,
      tags,
      consent: consentCell === "granted" ? "granted" : "unknown",
    });
  }
  return { rows, invalid };
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else quoted = !quoted;
    } else if (char === "," && !quoted) {
      cells.push(current);
      current = "";
    } else current += char;
  }
  cells.push(current);
  return cells;
}

export function isTransientSmtp(error: unknown): boolean {
  const record = error && typeof error === "object" ? (error as { code?: unknown; responseCode?: unknown }) : {};
  const code = typeof record.code === "string" ? record.code : "";
  if (["ECONNRESET", "ETIMEDOUT", "ECONNECTION", "ESOCKET", "EDNS", "EAI_AGAIN"].includes(code)) return true;
  const response = typeof record.responseCode === "number" ? record.responseCode : 0;
  return response === 421 || response === 450 || response === 451 || response === 452;
}

export function isAuthenticationSmtp(error: unknown): boolean {
  const record = error && typeof error === "object" ? (error as { responseCode?: unknown; message?: unknown }) : {};
  const response = typeof record.responseCode === "number" ? record.responseCode : 0;
  if (response === 530 || response === 535) return true;
  const message = typeof record.message === "string" ? record.message : error instanceof Error ? error.message : "";
  return /authentication failed|invalid login|535 /i.test(message);
}

export function isPermanentSmtp(error: unknown): boolean {
  if (isAuthenticationSmtp(error)) return false;
  const record = error && typeof error === "object" ? (error as { responseCode?: unknown }) : {};
  const response = typeof record.responseCode === "number" ? record.responseCode : 0;
  return response >= 500 && !isTransientSmtp(error);
}
