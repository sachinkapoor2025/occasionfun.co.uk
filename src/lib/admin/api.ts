import { ACTION_VALUES, BROWSER_VALUES, DEVICE_VALUES, EVENT_TYPES, OS_VALUES, SOURCE_VALUES } from "@/lib/analytics/event-core";
import { REPORTING_TIME_ZONE } from "@/lib/analytics/dates";

export type AdminHealth =
  | {
      status: "ok";
      body: { ok: true; status: "ok"; service: "admin"; requestId: string };
    }
  | { status: "unauthorized" }
  | { status: "forbidden" }
  | { status: "unavailable" }
  | { status: "unconfigured" };

export function adminApiBase() {
  return (process.env.NEXT_PUBLIC_ADMIN_API_BASE ?? "").trim().replace(/\/$/, "");
}

export function isAdminApiConfigured() {
  return adminApiBase().length > 0;
}

function healthUrl(base: string, accessToken: string) {
  const endpoint = new URL("health", `${base}/`);
  if (endpoint.search || endpoint.username || endpoint.password) return null;
  if (endpoint.href.includes(accessToken)) return null;
  return endpoint;
}

export async function fetchAdminHealth(accessToken: string): Promise<AdminHealth> {
  const base = adminApiBase();
  if (!base) return { status: "unconfigured" };
  if (!accessToken) return { status: "unauthorized" };
  const endpoint = healthUrl(base, accessToken);
  if (!endpoint) return { status: "unavailable" };

  try {
    const response = await fetch(endpoint, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      cache: "no-store",
    });
    if (response.status === 401) return { status: "unauthorized" };
    if (response.status === 403) return { status: "forbidden" };
    if (!response.ok) return { status: "unavailable" };
    const body: unknown = await response.json();
    if (!isHealthBody(body)) return { status: "unavailable" };
    return { status: "ok", body };
  } catch {
    return { status: "unavailable" };
  }
}

function isHealthBody(
  body: unknown,
): body is { ok: true; status: "ok"; service: "admin"; requestId: string } {
  if (!body || typeof body !== "object") return false;
  const record = body as Record<string, unknown>;
  return (
    record.ok === true &&
    record.status === "ok" &&
    record.service === "admin" &&
    typeof record.requestId === "string"
  );
}

export const notificationStatuses = ["pending", "sending", "sent", "failed"] as const;
export const reviewStatuses = ["new", "reviewed", "closed"] as const;

export type NotificationStatus = (typeof notificationStatuses)[number];
export type ReviewStatus = (typeof reviewStatuses)[number];

export type Enquiry = {
  id: string;
  submittedAt: string;
  name: string;
  organisation: string;
  email: string;
  phone: string | null;
  enquiryType: string;
  message: string;
  messageTruncated: boolean;
  notificationStatus: NotificationStatus;
  reviewStatus: ReviewStatus;
  notificationAttempts?: number;
  lastNotificationError?: string;
  notifiedAt?: string;
};

export type EnquirySummary =
  | {
      status: "ok";
      total: number;
      byNotificationStatus: Record<NotificationStatus, number>;
    }
  | { status: "unauthorized" }
  | { status: "forbidden" }
  | { status: "unavailable" }
  | { status: "unconfigured" };

export type EnquiryList =
  | { status: "ok"; items: Enquiry[]; cursor: string | null }
  | { status: "unauthorized" }
  | { status: "forbidden" }
  | { status: "unavailable" }
  | { status: "unconfigured" };

export type EnquiryResult =
  | { status: "ok"; enquiry: Enquiry }
  | { status: "missing" }
  | { status: "unauthorized" }
  | { status: "forbidden" }
  | { status: "unavailable" }
  | { status: "unconfigured" };

export async function fetchEnquirySummary(accessToken: string): Promise<EnquirySummary> {
  const result = await readJson(accessToken, "enquiries/summary", undefined, (body) => {
    if (!body || typeof body !== "object") return null;
    const record = body as Record<string, unknown>;
    const counts = record.byNotificationStatus;
    if (record.ok !== true || typeof record.total !== "number" || !counts || typeof counts !== "object") {
      return null;
    }
    const byNotificationStatus = counts as Record<string, unknown>;
    if (!notificationStatuses.every((status) => typeof byNotificationStatus[status] === "number")) {
      return null;
    }
    return {
      total: record.total,
      byNotificationStatus: byNotificationStatus as Record<NotificationStatus, number>,
    };
  });
  if (!result.ok) return { status: enquiryStatus(result.status) };
  return { status: "ok", ...result.value };
}

export async function fetchEnquiries(
  accessToken: string,
  query: { status: NotificationStatus; cursor?: string | null; q?: string },
): Promise<EnquiryList> {
  const parameters: Record<string, string> = { status: query.status };
  if (query.cursor) parameters.cursor = query.cursor;
  if (query.q) parameters.q = query.q;
  const result = await readJson(accessToken, "enquiries", parameters, (body) => {
    if (!body || typeof body !== "object") return null;
    const record = body as Record<string, unknown>;
    if (record.ok !== true || !Array.isArray(record.items)) return null;
    if (record.cursor !== null && typeof record.cursor !== "string") return null;
    const items = record.items.map(readEnquiry).filter((item): item is Enquiry => item !== null);
    if (items.length !== record.items.length) return null;
    return { items, cursor: record.cursor };
  });
  if (!result.ok) return { status: enquiryStatus(result.status) };
  return { status: "ok", ...result.value };
}

export const conversationFilters = ["all", "active", "completed", "pending", "sending", "sent", "failed"] as const;
export type ConversationFilter = (typeof conversationFilters)[number];

export type ConversationSummary = {
  conversationId: string;
  name: string;
  email: string;
  phone: string;
  companyName: string | null;
  status: "ACTIVE" | "COMPLETED";
  notificationStatus: "NONE" | "PENDING" | "SENDING" | "SENT" | "FAILED";
  closureReason: "MANUAL" | "INACTIVITY" | null;
  createdAt: string;
  closedAt: string | null;
  updatedAt: string;
  visitorMessageCount: number;
};

export type ConversationMessage = {
  messageId: string;
  role: "visitor" | "assistant";
  content: string;
  createdAt: string;
  sequence: number;
};

export type ConversationEnquiry = {
  selectedServices: Array<{ slug: string; title: string }>;
  customRequirement: string | null;
  requirementDescription: string;
  followUps: Array<{ serviceSlug: string | null; question: string; answer: string }>;
  enquiryStatus: "submitted";
  submittedAt: string;
};

export type ConversationDetail = ConversationSummary & {
  messages: ConversationMessage[];
  outboxStatus: "chat-outbox-pending" | "chat-outbox-publishing" | "chat-outbox-published" | null;
  enquiry?: ConversationEnquiry | null;
};

export type ConversationList =
  | { status: "ok"; items: ConversationSummary[]; cursor: string | null }
  | { status: "unauthorized" }
  | { status: "forbidden" }
  | { status: "unavailable" }
  | { status: "unconfigured" }
  | { status: "invalid_query" };

export type ConversationResult =
  | { status: "ok"; conversation: ConversationDetail }
  | { status: "unauthorized" }
  | { status: "forbidden" }
  | { status: "unavailable" }
  | { status: "unconfigured" }
  | { status: "missing" };

export async function fetchConversations(
  accessToken: string,
  query: { status: ConversationFilter; cursor?: string | null; from?: string; to?: string },
): Promise<ConversationList> {
  const parameters: Record<string, string> = { status: query.status };
  if (query.cursor) parameters.cursor = query.cursor;
  if (query.from && query.to) {
    parameters.from = query.from;
    parameters.to = query.to;
  }
  const result = await readJson(accessToken, "conversations", parameters, (body) => {
    if (!body || typeof body !== "object") return null;
    const record = body as Record<string, unknown>;
    if (record.ok !== true || !Array.isArray(record.items)) return null;
    if (record.cursor !== null && typeof record.cursor !== "string") return null;
    const items = record.items.map(readConversationSummary).filter((item): item is ConversationSummary => item !== null);
    if (items.length !== record.items.length) return null;
    return { items, cursor: record.cursor };
  });
  if (!result.ok) return { status: result.status === "invalid_range" || result.status === "missing" ? "unavailable" : result.status };
  return { status: "ok", ...result.value };
}

export async function fetchConversation(accessToken: string, id: string): Promise<ConversationResult> {
  const result = await readJson(
    accessToken,
    `conversations/${encodeURIComponent(id)}`,
    undefined,
    (body) => {
      if (!body || typeof body !== "object") return null;
      return readConversationDetail((body as { conversation?: unknown }).conversation);
    },
    { notFound: true },
  );
  if (!result.ok) return { status: result.status === "invalid_range" ? "unavailable" : result.status };
  return { status: "ok", conversation: result.value };
}

function readConversationSummary(value: unknown): ConversationSummary | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.conversationId !== "string" || typeof record.name !== "string") return null;
  if (typeof record.email !== "string" || typeof record.phone !== "string") return null;
  if (record.companyName !== null && typeof record.companyName !== "string") return null;
  if (record.status !== "ACTIVE" && record.status !== "COMPLETED") return null;
  if (!["NONE", "PENDING", "SENDING", "SENT", "FAILED"].includes(String(record.notificationStatus))) return null;
  if (record.closureReason !== null && record.closureReason !== "MANUAL" && record.closureReason !== "INACTIVITY") return null;
  if (typeof record.createdAt !== "string" || typeof record.updatedAt !== "string") return null;
  if (record.closedAt !== null && typeof record.closedAt !== "string") return null;
  if (typeof record.visitorMessageCount !== "number") return null;
  return {
    conversationId: record.conversationId,
    name: record.name,
    email: record.email,
    phone: record.phone,
    companyName: record.companyName,
    status: record.status,
    notificationStatus: record.notificationStatus as ConversationSummary["notificationStatus"],
    closureReason: record.closureReason,
    createdAt: record.createdAt,
    closedAt: record.closedAt,
    updatedAt: record.updatedAt,
    visitorMessageCount: record.visitorMessageCount,
  };
}

function readConversationDetail(value: unknown): ConversationDetail | null {
  const summary = readConversationSummary(value);
  if (!summary || !value || typeof value !== "object" || !Array.isArray((value as { messages?: unknown }).messages)) return null;
  const messages: ConversationMessage[] = [];
  for (const item of (value as { messages: unknown[] }).messages) {
    if (!item || typeof item !== "object") return null;
    const message = item as Record<string, unknown>;
    if (typeof message.messageId !== "string" || typeof message.content !== "string" || typeof message.createdAt !== "string") return null;
    if (message.role !== "visitor" && message.role !== "assistant") return null;
    if (typeof message.sequence !== "number") return null;
    messages.push({
      messageId: message.messageId,
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
      sequence: message.sequence,
    });
  }
  const outbox = (value as { outboxStatus?: unknown }).outboxStatus;
  if (
    outbox !== null &&
    outbox !== "chat-outbox-pending" &&
    outbox !== "chat-outbox-publishing" &&
    outbox !== "chat-outbox-published"
  ) {
    return null;
  }
  return { ...summary, messages, outboxStatus: outbox, enquiry: readConversationEnquiry((value as { enquiry?: unknown }).enquiry) };
}

function readConversationEnquiry(value: unknown): ConversationEnquiry | null {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (record.enquiryStatus !== "submitted" || typeof record.submittedAt !== "string") return null;
  if (typeof record.requirementDescription !== "string") return null;
  if (record.customRequirement !== null && typeof record.customRequirement !== "string") return null;
  if (!Array.isArray(record.selectedServices) || !Array.isArray(record.followUps)) return null;
  const selectedServices: ConversationEnquiry["selectedServices"] = [];
  for (const service of record.selectedServices) {
    if (!service || typeof service !== "object") return null;
    const row = service as Record<string, unknown>;
    if (typeof row.slug !== "string" || typeof row.title !== "string") return null;
    selectedServices.push({ slug: row.slug, title: row.title });
  }
  const followUps: ConversationEnquiry["followUps"] = [];
  for (const item of record.followUps) {
    if (!item || typeof item !== "object") return null;
    const row = item as Record<string, unknown>;
    if (row.serviceSlug !== null && typeof row.serviceSlug !== "string") return null;
    if (typeof row.question !== "string" || typeof row.answer !== "string") return null;
    followUps.push({
      serviceSlug: row.serviceSlug,
      question: row.question,
      answer: row.answer,
    });
  }
  return {
    selectedServices,
    customRequirement: typeof record.customRequirement === "string" ? record.customRequirement : null,
    requirementDescription: record.requirementDescription,
    followUps,
    enquiryStatus: "submitted",
    submittedAt: record.submittedAt,
  };
}

export async function fetchEnquiry(accessToken: string, id: string): Promise<EnquiryResult> {
  const result = await readJson(
    accessToken,
    `enquiries/${encodeURIComponent(id)}`,
    undefined,
    (body) => {
      if (!body || typeof body !== "object") return null;
      return readEnquiry((body as { enquiry?: unknown }).enquiry);
    },
    { notFound: true },
  );
  if (!result.ok) return { status: result.status === "invalid_range" ? "unavailable" : result.status };
  return { status: "ok", enquiry: result.value };
}

export async function updateEnquiryReview(
  accessToken: string,
  id: string,
  reviewStatus: ReviewStatus,
): Promise<EnquiryResult> {
  const result = await readJson(
    accessToken,
    `enquiries/${encodeURIComponent(id)}`,
    undefined,
    (body) => {
      if (!body || typeof body !== "object") return null;
      return readEnquiry((body as { enquiry?: unknown }).enquiry);
    },
    { method: "PATCH", body: { reviewStatus }, notFound: true },
  );
  if (!result.ok) return { status: result.status === "invalid_range" ? "unavailable" : result.status };
  return { status: "ok", enquiry: result.value };
}

const RANGE_REASONS = ["invalid_date", "inverted", "outside_window", "too_long"] as const;
export type AggregateRangeReason = (typeof RANGE_REASONS)[number];

export type AggregateDaily = {
  date: string;
  pageViews: number;
  visits: number;
  partial: boolean;
};

export type AggregateCountry = {
  country: string;
  pageViews: number;
  visits: number;
};

export type AggregateCount = {
  name: string;
  count: number;
};

export type AggregateReport = {
  period: { start: string; end: string; timeZone: typeof REPORTING_TIME_ZONE };
  pageViews: number;
  visits: number;
  daily: AggregateDaily[];
  countries: AggregateCountry[];
  countriesOther: { pageViews: number; visits: number };
  paths: AggregateCount[];
  pathsOther: number;
  sources: Record<(typeof SOURCE_VALUES)[number], number>;
  devices: Record<(typeof DEVICE_VALUES)[number], number>;
  browsers: Record<(typeof BROWSER_VALUES)[number], number>;
  partialDates: string[];
};

export type AggregateSummary =
  | { status: "ok"; report: AggregateReport }
  | { status: "unauthorized" }
  | { status: "forbidden" }
  | { status: "unavailable" }
  | { status: "unconfigured" }
  | { status: "invalid_range"; reason: AggregateRangeReason };

export async function fetchAggregateSummary(
  accessToken: string,
  range: { start: string; end: string },
): Promise<AggregateSummary> {
  const result = await readJson(
    accessToken,
    "analytics/summary",
    { start: range.start, end: range.end },
    readAggregateReport,
    { rangeError: true },
  );
  if (!result.ok) {
    if (result.status === "invalid_range") return { status: "invalid_range", reason: result.reason };
    return { status: result.status === "missing" ? "unavailable" : result.status };
  }
  return { status: "ok", report: result.value };
}

type GatewayStatus = "unauthorized" | "forbidden" | "unavailable" | "unconfigured" | "missing";
type ReadFailure = { ok: false; status: GatewayStatus } | { ok: false; status: "invalid_range"; reason: AggregateRangeReason };

function enquiryStatus(status: ReadFailure["status"]): Exclude<GatewayStatus, "missing"> {
  if (status === "missing" || status === "invalid_range") return "unavailable";
  return status;
}

async function readJson<T>(
  accessToken: string,
  path: string,
  query: Record<string, string> | undefined,
  parse: (body: unknown) => T | null,
  options?: { method?: "GET" | "PATCH"; body?: Record<string, string>; notFound?: boolean; rangeError?: boolean },
): Promise<{ ok: true; value: T } | ReadFailure> {
  const base = adminApiBase();
  if (!base) return { ok: false, status: "unconfigured" };
  if (!accessToken) return { ok: false, status: "unauthorized" };
  const endpoint = adminEndpoint(base, path, accessToken, query);
  if (!endpoint) return { ok: false, status: "unavailable" };
  try {
    const response = await fetch(endpoint, {
      method: options?.method ?? "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
        ...(options?.body ? { "Content-Type": "application/json" } : {}),
      },
      body: options?.body ? JSON.stringify(options.body) : undefined,
      cache: "no-store",
    });
    if (response.status === 401) return { ok: false, status: "unauthorized" };
    if (response.status === 403) return { ok: false, status: "forbidden" };
    if (response.status === 404 && options?.notFound) return { ok: false, status: "missing" };
    if (response.status === 400 && options?.rangeError) return { ok: false, ...rangeFailure(await response.json()) };
    if (!response.ok) return { ok: false, status: "unavailable" };
    const parsed = parse(await response.json());
    return parsed === null ? { ok: false, status: "unavailable" } : { ok: true, value: parsed };
  } catch {
    return { ok: false, status: "unavailable" };
  }
}

function adminEndpoint(
  base: string,
  path: string,
  accessToken: string,
  query?: Record<string, string>,
) {
  const endpoint = new URL(path, `${base}/`);
  for (const [key, value] of Object.entries(query ?? {})) endpoint.searchParams.set(key, value);
  if (endpoint.username || endpoint.password) return null;
  if (endpoint.href.includes(accessToken)) return null;
  return endpoint;
}

function readEnquiry(value: unknown): Enquiry | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.submittedAt !== "string" ||
    typeof record.name !== "string" ||
    typeof record.organisation !== "string" ||
    typeof record.email !== "string" ||
    typeof record.enquiryType !== "string" ||
    typeof record.message !== "string" ||
    typeof record.messageTruncated !== "boolean" ||
    !notificationStatuses.includes(record.notificationStatus as NotificationStatus) ||
    !reviewStatuses.includes(record.reviewStatus as ReviewStatus) ||
    !(record.phone === null || typeof record.phone === "string")
  ) {
    return null;
  }
  return {
    id: record.id,
    submittedAt: record.submittedAt,
    name: record.name,
    organisation: record.organisation,
    email: record.email,
    phone: record.phone,
    enquiryType: record.enquiryType,
    message: record.message,
    messageTruncated: record.messageTruncated,
    notificationStatus: record.notificationStatus as NotificationStatus,
    reviewStatus: record.reviewStatus as ReviewStatus,
    ...deliveryFields(record),
  };
}

const LONDON_DATE = /^\d{4}-\d{2}-\d{2}$/;
const COUNTRY_CODE = /^[A-Z]{2}$/;

function rangeFailure(body: unknown): { status: "invalid_range"; reason: AggregateRangeReason } {
  const reason = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  const matched = RANGE_REASONS.find((item) => item === reason);
  if (matched) return { status: "invalid_range", reason: matched };
  return { status: "invalid_range", reason: "invalid_date" };
}

function countValue(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
  return value;
}

function countRecord<T extends string>(value: unknown, keys: readonly T[]): Record<T, number> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== keys.length) return null;
  const counts = {} as Record<T, number>;
  for (const key of keys) {
    const count = countValue(record[key]);
    if (count === null) return null;
    counts[key] = count;
  }
  return counts;
}

function readAggregateReport(body: unknown): AggregateReport | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const period = record.period;
  if (!period || typeof period !== "object" || Array.isArray(period)) return null;
  const periodRecord = period as Record<string, unknown>;
  if (
    record.ok !== true ||
    typeof record.requestId !== "string" ||
    typeof periodRecord.start !== "string" ||
    typeof periodRecord.end !== "string" ||
    !LONDON_DATE.test(periodRecord.start) ||
    !LONDON_DATE.test(periodRecord.end) ||
    periodRecord.timeZone !== REPORTING_TIME_ZONE
  ) {
    return null;
  }
  const pageViews = countValue(record.pageViews);
  const visits = countValue(record.visits);
  const pathsOther = countValue(record.pathsOther);
  const sources = countRecord(record.sources, SOURCE_VALUES);
  const devices = countRecord(record.devices, DEVICE_VALUES);
  const browsers = countRecord(record.browsers, BROWSER_VALUES);
  const countriesOther = pairCounts(record.countriesOther);
  const daily = readDaily(record.daily);
  const countries = readCountries(record.countries);
  const paths = readCounts(record.paths);
  const partialDates = readDates(record.partialDates);
  if (
    pageViews === null ||
    visits === null ||
    pathsOther === null ||
    !sources ||
    !devices ||
    !browsers ||
    !countriesOther ||
    !daily ||
    !countries ||
    !paths ||
    !partialDates
  ) {
    return null;
  }
  return {
    period: { start: periodRecord.start, end: periodRecord.end, timeZone: REPORTING_TIME_ZONE },
    pageViews,
    visits,
    daily,
    countries,
    countriesOther,
    paths,
    pathsOther,
    sources,
    devices,
    browsers,
    partialDates,
  };
}

function pairCounts(value: unknown): { pageViews: number; visits: number } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const pageViews = countValue(record.pageViews);
  const visits = countValue(record.visits);
  if (pageViews === null || visits === null || Object.keys(record).length !== 2) return null;
  return { pageViews, visits };
}

function readDaily(value: unknown): AggregateDaily[] | null {
  if (!Array.isArray(value)) return null;
  const daily: AggregateDaily[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const record = item as Record<string, unknown>;
    const pageViews = countValue(record.pageViews);
    const visits = countValue(record.visits);
    if (
      typeof record.date !== "string" ||
      !LONDON_DATE.test(record.date) ||
      pageViews === null ||
      visits === null ||
      typeof record.partial !== "boolean"
    ) {
      return null;
    }
    daily.push({ date: record.date, pageViews, visits, partial: record.partial });
  }
  return daily;
}

function readCountries(value: unknown): AggregateCountry[] | null {
  if (!Array.isArray(value)) return null;
  const countries: AggregateCountry[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const record = item as Record<string, unknown>;
    const pageViews = countValue(record.pageViews);
    const visits = countValue(record.visits);
    if (
      typeof record.country !== "string" ||
      !COUNTRY_CODE.test(record.country) ||
      pageViews === null ||
      visits === null
    ) {
      return null;
    }
    countries.push({ country: record.country, pageViews, visits });
  }
  return countries;
}

function readCounts(value: unknown): AggregateCount[] | null {
  if (!Array.isArray(value)) return null;
  const counts: AggregateCount[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const record = item as Record<string, unknown>;
    const count = countValue(record.count);
    if (typeof record.name !== "string" || record.name.length === 0 || record.name.length > 120 || count === null) {
      return null;
    }
    counts.push({ name: record.name, count });
  }
  return counts;
}

function readDates(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !LONDON_DATE.test(item))) return null;
  return value as string[];
}

const ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export type VisitorDayRow = {
  day: string;
  firstSeenAt: string;
  lastSeenAt: string;
  source: (typeof SOURCE_VALUES)[number];
  landingPath: string;
};

export type PageViewRow = {
  pagePath: string;
  occurredAt: string;
  source: (typeof SOURCE_VALUES)[number];
  referrerHost: string;
  deviceCategory: (typeof DEVICE_VALUES)[number];
  browserCategory: (typeof BROWSER_VALUES)[number];
};

export type VisitorDailyCount = { date: string; visitors: number };

export type PageViewDailyCount = { date: string; pageViews: number };

export type PageViewStat = { path: string; pageViews: number; visitors: number };

export type VisitorActivity = {
  period: { start: string; end: string; timeZone: typeof REPORTING_TIME_ZONE };
  summary: {
    recordedVisitors: number | null;
    returningVisitors: number | null;
    visitorDays: number | null;
    truncated: boolean;
    daily?: VisitorDailyCount[];
  };
  items: VisitorDayRow[];
  nextOffset: number | null;
};

export type JourneyEvent = {
  occurredAt: string;
  pagePath: string;
  kind: (typeof EVENT_TYPES)[number];
  activeMs?: number;
  action?: (typeof ACTION_VALUES)[number];
};

export type VisitorJourney = {
  reference: string;
  firstSeenAt: string;
  lastSeenAt: string;
  source: (typeof SOURCE_VALUES)[number];
  deviceCategory: (typeof DEVICE_VALUES)[number];
  browserCategory: (typeof BROWSER_VALUES)[number];
  osCategory: string;
  pageViews: number;
  activeMs: number;
  country: "Not collected";
  lead: "Not available";
  events: JourneyEvent[];
};

export type PageViewActivity = {
  period: { start: string; end: string; timeZone: typeof REPORTING_TIME_ZONE };
  summary: {
    pageViews: number | null;
    mostViewedPage: { path: string; count: number } | null;
    truncated: boolean;
    daily?: PageViewDailyCount[];
    sources?: Record<(typeof SOURCE_VALUES)[number], number>;
    devices?: Record<(typeof DEVICE_VALUES)[number], number>;
    pages?: PageViewStat[];
    otherPageViews?: number;
    activeMs?: number | null;
    interactions?: Partial<Record<(typeof ACTION_VALUES)[number], number>> | null;
    operatingSystems?: Record<(typeof OS_VALUES)[number], number> | null;
  };
  items: PageViewRow[];
  journeys?: VisitorJourney[];
  nextOffset: number | null;
};

export type ActivityResult<T> =
  | { status: "ok"; activity: T }
  | { status: "unauthorized" }
  | { status: "forbidden" }
  | { status: "unavailable" }
  | { status: "unconfigured" }
  | { status: "invalid_range"; reason: AggregateRangeReason }
  | { status: "invalid_query" };

export type ActivityFilter = {
  start: string;
  end: string;
  limit?: number;
  offset?: number;
  path?: string;
  source?: string;
  device?: string;
  browser?: string;
};

export async function fetchVisitorActivity(
  accessToken: string,
  filter: ActivityFilter,
): Promise<ActivityResult<VisitorActivity>> {
  return readActivity(accessToken, "analytics/visitors", filter, readVisitorActivity);
}

export async function fetchPageViewActivity(
  accessToken: string,
  filter: ActivityFilter,
): Promise<ActivityResult<PageViewActivity>> {
  return readActivity(accessToken, "analytics/page-views", filter, readPageViewActivity);
}

const HIDDEN_ACTIVITY_FIELDS = ["visitorId", "sessionId", "eventId", "ip", "sourceIp", "userAgent", "payloadHash"];

async function readActivity<T>(
  accessToken: string,
  path: string,
  filter: ActivityFilter,
  parse: (body: unknown) => T | null,
): Promise<ActivityResult<T>> {
  const base = adminApiBase();
  if (!base) return { status: "unconfigured" };
  if (!accessToken) return { status: "unauthorized" };
  const endpoint = adminEndpoint(base, path, accessToken, activityQuery(filter));
  if (!endpoint) return { status: "unavailable" };
  try {
    const response = await fetch(endpoint, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });
    if (response.status === 401) return { status: "unauthorized" };
    if (response.status === 403) return { status: "forbidden" };
    if (response.status === 400) return activityFailure(await response.json());
    if (!response.ok) return { status: "unavailable" };
    const parsed = parse(await response.json());
    return parsed === null ? { status: "unavailable" } : { status: "ok", activity: parsed };
  } catch {
    return { status: "unavailable" };
  }
}

function activityFailure(body: unknown): ActivityResult<never> {
  const reason = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  const matched = RANGE_REASONS.find((item) => item === reason);
  if (matched) return { status: "invalid_range", reason: matched };
  if (reason === "invalid_filter" || reason === "invalid_page") return { status: "invalid_query" };
  return { status: "unavailable" };
}

function activityQuery(filter: ActivityFilter): Record<string, string> {
  const query: Record<string, string> = { start: filter.start, end: filter.end };
  if (filter.limit !== undefined) query.limit = String(filter.limit);
  if (filter.offset !== undefined && filter.offset > 0) query.offset = String(filter.offset);
  if (filter.path) query.path = filter.path;
  if (filter.source) query.source = filter.source;
  if (filter.device) query.device = filter.device;
  if (filter.browser) query.browser = filter.browser;
  return query;
}

function readVisitorActivity(body: unknown): VisitorActivity | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const period = readPeriod(record.period);
  const summary = record.summary;
  if (!period || !summary || typeof summary !== "object" || !Array.isArray(record.items)) return null;
  const counts = summary as Record<string, unknown>;
  const recordedVisitors = nullableCount(counts.recordedVisitors);
  const returningVisitors = nullableCount(counts.returningVisitors);
  const visitorDays = nullableCount(counts.visitorDays);
  if (recordedVisitors === undefined || returningVisitors === undefined || visitorDays === undefined) return null;
  if (typeof counts.truncated !== "boolean") return null;
  const daily = readVisitorDaily(counts.daily);
  if (daily === undefined) return null;
  const items: VisitorDayRow[] = [];
  for (const item of record.items) {
    const row = readVisitorRow(item);
    if (!row) return null;
    items.push(row);
  }
  const nextOffset = readOffset(record.nextOffset);
  if (nextOffset === undefined) return null;
  return {
    period,
    summary: {
      recordedVisitors,
      returningVisitors,
      visitorDays,
      truncated: counts.truncated,
      ...(daily ? { daily } : {}),
    },
    items,
    nextOffset,
  };
}

function readPageViewActivity(body: unknown): PageViewActivity | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const period = readPeriod(record.period);
  const summary = record.summary;
  if (!period || !summary || typeof summary !== "object" || !Array.isArray(record.items)) return null;
  const counts = summary as Record<string, unknown>;
  const pageViews = nullableCount(counts.pageViews);
  if (pageViews === undefined || typeof counts.truncated !== "boolean") return null;
  const mostViewedPage = readTopPage(counts.mostViewedPage);
  if (mostViewedPage === undefined) return null;
  const daily = readPageDaily(counts.daily);
  const sources = counts.sources === undefined ? null : countRecord(counts.sources, SOURCE_VALUES);
  const devices = counts.devices === undefined ? null : countRecord(counts.devices, DEVICE_VALUES);
  const pages = readPageStats(counts.pages);
  const otherPageViews = counts.otherPageViews === undefined ? null : countValue(counts.otherPageViews);
  if (daily === undefined || pages === undefined) return null;
  if (counts.sources !== undefined && !sources) return null;
  if (counts.devices !== undefined && !devices) return null;
  if (counts.otherPageViews !== undefined && otherPageViews === null) return null;
  const items: PageViewRow[] = [];
  for (const item of record.items) {
    const row = readPageViewRow(item);
    if (!row) return null;
    items.push(row);
  }
  const nextOffset = readOffset(record.nextOffset);
  if (nextOffset === undefined) return null;
  const activeMs = counts.activeMs === undefined ? undefined : nullableCount(counts.activeMs);
  const interactions = readInteractions(counts.interactions);
  const operatingSystems = readOperatingSystems(counts.operatingSystems);
  const journeys = readJourneys(record.journeys);
  if (activeMs === undefined && counts.activeMs !== undefined) return null;
  if (interactions === undefined || operatingSystems === undefined || journeys === undefined) return null;
  return {
    period,
    summary: {
      pageViews,
      mostViewedPage,
      truncated: counts.truncated,
      ...(daily ? { daily } : {}),
      ...(sources ? { sources } : {}),
      ...(devices ? { devices } : {}),
      ...(pages ? { pages } : {}),
      ...(otherPageViews !== null ? { otherPageViews } : {}),
      ...(counts.activeMs !== undefined ? { activeMs } : {}),
      ...(counts.interactions !== undefined ? { interactions } : {}),
      ...(counts.operatingSystems !== undefined ? { operatingSystems } : {}),
    },
    items,
    ...(record.journeys !== undefined ? { journeys: journeys ?? [] } : {}),
    nextOffset,
  };
}

function readInteractions(
  value: unknown,
): Partial<Record<(typeof ACTION_VALUES)[number], number>> | null | undefined {
  if (value === undefined) return null;
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value) || exposesHiddenField(value)) return undefined;
  const record = value as Record<string, unknown>;
  const interactions: Partial<Record<(typeof ACTION_VALUES)[number], number>> = {};
  for (const [key, count] of Object.entries(record)) {
    const action = ACTION_VALUES.find((item) => item === key);
    const parsed = countValue(count);
    if (!action || parsed === null) return undefined;
    interactions[action] = parsed;
  }
  return interactions;
}

function readOperatingSystems(value: unknown): Record<(typeof OS_VALUES)[number], number> | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value) || exposesHiddenField(value)) return undefined;
  const record = value as Record<string, unknown>;
  const counts = Object.fromEntries(OS_VALUES.map((item) => [item, 0])) as Record<(typeof OS_VALUES)[number], number>;
  for (const [key, count] of Object.entries(record)) {
    const name = OS_VALUES.find((item) => item === key);
    const parsed = countValue(count);
    if (!name || parsed === null) return undefined;
    counts[name] = parsed;
  }
  return counts;
}

function readJourneys(value: unknown): VisitorJourney[] | null | undefined {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length > 20) return undefined;
  const journeys: VisitorJourney[] = [];
  for (const item of value) {
    const journey = readJourney(item);
    if (!journey) return undefined;
    journeys.push(journey);
  }
  return journeys;
}

function readJourney(value: unknown): VisitorJourney | null {
  if (!value || typeof value !== "object" || exposesHiddenDeep(value)) return null;
  const record = value as Record<string, unknown>;
  const pageViews = countValue(record.pageViews);
  const activeMs = countValue(record.activeMs);
  if (
    typeof record.reference !== "string" ||
    !/^Journey \d{1,2}$/.test(record.reference) ||
    typeof record.firstSeenAt !== "string" ||
    !TIMESTAMP.test(record.firstSeenAt) ||
    typeof record.lastSeenAt !== "string" ||
    !TIMESTAMP.test(record.lastSeenAt) ||
    typeof record.osCategory !== "string" ||
    record.osCategory.length > 40 ||
    record.country !== "Not collected" ||
    record.lead !== "Not available" ||
    pageViews === null ||
    activeMs === null ||
    !SOURCE_VALUES.includes(record.source as (typeof SOURCE_VALUES)[number]) ||
    !DEVICE_VALUES.includes(record.deviceCategory as (typeof DEVICE_VALUES)[number]) ||
    !BROWSER_VALUES.includes(record.browserCategory as (typeof BROWSER_VALUES)[number]) ||
    !Array.isArray(record.events) ||
    record.events.length > 30
  ) {
    return null;
  }
  const events: JourneyEvent[] = [];
  for (const item of record.events) {
    const event = readJourneyEvent(item);
    if (!event) return null;
    events.push(event);
  }
  return {
    reference: record.reference,
    firstSeenAt: record.firstSeenAt,
    lastSeenAt: record.lastSeenAt,
    source: record.source as VisitorJourney["source"],
    deviceCategory: record.deviceCategory as VisitorJourney["deviceCategory"],
    browserCategory: record.browserCategory as VisitorJourney["browserCategory"],
    osCategory: record.osCategory,
    pageViews,
    activeMs,
    country: "Not collected",
    lead: "Not available",
    events,
  };
}

function readJourneyEvent(value: unknown): JourneyEvent | null {
  if (!value || typeof value !== "object" || exposesHiddenDeep(value)) return null;
  const record = value as Record<string, unknown>;
  const kind = EVENT_TYPES.find((item) => item === record.kind);
  if (!kind || typeof record.occurredAt !== "string" || !TIMESTAMP.test(record.occurredAt)) return null;
  if (typeof record.pagePath !== "string" || record.pagePath.length === 0 || record.pagePath.length > 120) return null;
  const event: JourneyEvent = { occurredAt: record.occurredAt, pagePath: record.pagePath, kind };
  if (record.activeMs !== undefined) {
    const activeMs = countValue(record.activeMs);
    if (activeMs === null || activeMs > 900_000) return null;
    event.activeMs = activeMs;
  }
  if (record.action !== undefined) {
    const action = ACTION_VALUES.find((item) => item === record.action);
    if (!action) return null;
    event.action = action;
  }
  return event;
}

function exposesHiddenDeep(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (exposesHiddenField(value as object)) return true;
  const entries = Array.isArray(value) ? value : Object.values(value);
  return entries.some((item) => exposesHiddenDeep(item));
}

function readVisitorDaily(value: unknown): VisitorDailyCount[] | null | undefined {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length > 90) return undefined;
  const daily: VisitorDailyCount[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || exposesHiddenField(item)) return undefined;
    const record = item as Record<string, unknown>;
    const visitors = countValue(record.visitors);
    if (typeof record.date !== "string" || !LONDON_DATE.test(record.date) || visitors === null) return undefined;
    if (Object.keys(record).some((key) => key !== "date" && key !== "visitors")) return undefined;
    daily.push({ date: record.date, visitors });
  }
  return daily;
}

function readPageDaily(value: unknown): PageViewDailyCount[] | null | undefined {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length > 90) return undefined;
  const daily: PageViewDailyCount[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || exposesHiddenField(item)) return undefined;
    const record = item as Record<string, unknown>;
    const pageViews = countValue(record.pageViews);
    if (typeof record.date !== "string" || !LONDON_DATE.test(record.date) || pageViews === null) return undefined;
    if (Object.keys(record).some((key) => key !== "date" && key !== "pageViews")) return undefined;
    daily.push({ date: record.date, pageViews });
  }
  return daily;
}

function readPageStats(value: unknown): PageViewStat[] | null | undefined {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length > 50) return undefined;
  const pages: PageViewStat[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || exposesHiddenField(item)) return undefined;
    const record = item as Record<string, unknown>;
    const pageViews = countValue(record.pageViews);
    const visitors = countValue(record.visitors);
    if (typeof record.path !== "string" || record.path.length === 0 || record.path.length > 120) return undefined;
    if (pageViews === null || visitors === null) return undefined;
    if (Object.keys(record).some((key) => key !== "path" && key !== "pageViews" && key !== "visitors")) return undefined;
    pages.push({ path: record.path, pageViews, visitors });
  }
  return pages;
}

function readPeriod(value: unknown): VisitorActivity["period"] | null {
  if (!value || typeof value !== "object") return null;
  const period = value as Record<string, unknown>;
  if (
    typeof period.start !== "string" ||
    typeof period.end !== "string" ||
    period.timeZone !== REPORTING_TIME_ZONE ||
    !LONDON_DATE.test(period.start) ||
    !LONDON_DATE.test(period.end)
  ) {
    return null;
  }
  return { start: period.start, end: period.end, timeZone: REPORTING_TIME_ZONE };
}

function nullableCount(value: unknown): number | null | undefined {
  if (value === null) return null;
  return countValue(value);
}

function readOffset(value: unknown): number | null | undefined {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return undefined;
  return value;
}

function readTopPage(value: unknown): { path: string; count: number } | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const count = countValue(record.count);
  if (typeof record.path !== "string" || record.path.length === 0 || record.path.length > 120 || count === null) {
    return undefined;
  }
  if (exposesHiddenField(record)) return undefined;
  return { path: record.path, count };
}

function readVisitorRow(value: unknown): VisitorDayRow | null {
  if (!value || typeof value !== "object" || exposesHiddenField(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.day !== "string" ||
    !LONDON_DATE.test(record.day) ||
    typeof record.firstSeenAt !== "string" ||
    !TIMESTAMP.test(record.firstSeenAt) ||
    typeof record.lastSeenAt !== "string" ||
    !TIMESTAMP.test(record.lastSeenAt) ||
    typeof record.landingPath !== "string" ||
    !SOURCE_VALUES.includes(record.source as (typeof SOURCE_VALUES)[number])
  ) {
    return null;
  }
  return {
    day: record.day,
    firstSeenAt: record.firstSeenAt,
    lastSeenAt: record.lastSeenAt,
    source: record.source as VisitorDayRow["source"],
    landingPath: record.landingPath,
  };
}

function readPageViewRow(value: unknown): PageViewRow | null {
  if (!value || typeof value !== "object" || exposesHiddenField(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.pagePath !== "string" ||
    typeof record.occurredAt !== "string" ||
    !TIMESTAMP.test(record.occurredAt) ||
    typeof record.referrerHost !== "string" ||
    record.referrerHost.length === 0 ||
    record.referrerHost.length > 253 ||
    !SOURCE_VALUES.includes(record.source as (typeof SOURCE_VALUES)[number]) ||
    !DEVICE_VALUES.includes(record.deviceCategory as (typeof DEVICE_VALUES)[number]) ||
    !BROWSER_VALUES.includes(record.browserCategory as (typeof BROWSER_VALUES)[number])
  ) {
    return null;
  }
  return {
    pagePath: record.pagePath,
    occurredAt: record.occurredAt,
    source: record.source as PageViewRow["source"],
    referrerHost: record.referrerHost,
    deviceCategory: record.deviceCategory as PageViewRow["deviceCategory"],
    browserCategory: record.browserCategory as PageViewRow["browserCategory"],
  };
}

function exposesHiddenField(value: object): boolean {
  return Object.keys(value).some((key) => HIDDEN_ACTIVITY_FIELDS.includes(key));
}

function deliveryFields(
  record: Record<string, unknown>,
): Pick<Enquiry, "notificationAttempts" | "lastNotificationError" | "notifiedAt"> {
  const attempts = record.notificationAttempts;
  const error = record.lastNotificationError;
  const sentAt = record.notifiedAt;
  return {
    ...(typeof attempts === "number" && Number.isInteger(attempts) && attempts >= 0 && attempts <= 99
      ? { notificationAttempts: attempts }
      : {}),
    ...(typeof error === "string" && ERROR_NAME.test(error) ? { lastNotificationError: error } : {}),
    ...(typeof sentAt === "string" && TIMESTAMP.test(sentAt) ? { notifiedAt: sentAt } : {}),
  };
}
