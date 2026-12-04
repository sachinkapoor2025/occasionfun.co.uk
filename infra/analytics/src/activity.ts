/**
 * Authenticated admin reads for consent-based visitor days and page views.
 * Responses list pages, times, sources, and coarse device categories.
 * Visitor, session, and event identifiers stay out of the JSON body.
 */

import { aggregateReport, type PageViewFact, type VisitorDayFact } from "@/lib/analytics/report";
import { REPORTING_TIME_ZONE, validateReportRange } from "@/lib/analytics/dates";
import {
  ACTION_VALUES,
  BROWSER_VALUES,
  DEVICE_VALUES,
  EVENT_TYPES,
  OS_VALUES,
  SOURCE_VALUES,
  allowedPagePaths,
  normaliseIdentifier,
  type AnalyticsAction,
  type AnalyticsEventType,
  type BrowserCategory,
  type DeviceCategory,
  type OsCategory,
  type TrafficSource,
} from "@/lib/analytics/event-core";
import { visitorNeedsProfile } from "@/lib/analytics/visitor";
import { ActivityStoreError, documentActivityStore, type ActivityStore, type ProfileRead } from "./activity-query";

export const ACTIVITY_PAGE_DEFAULT = 25;
export const ACTIVITY_PAGE_MAX = 50;
export const ACTIVITY_READ_CAP = 2_000;

const REQUEST_ID = /^[A-Za-z0-9_=-]{1,128}$/;
const QUERY_KEYS = new Set(["start", "end", "limit", "offset", "path", "source", "device", "browser"]);
const ROUTES = new Set(["GET /analytics/visitors", "GET /analytics/page-views"]);

export type ActivityEvent = {
  routeKey?: string;
  rawPath?: string;
  queryStringParameters?: Record<string, string | undefined> | null;
  requestContext?: {
    requestId?: string;
    http?: { method?: string; path?: string };
    authorizer?: { lambda?: { hasAdmin?: unknown } };
  };
};

type ActivityResponse = {
  statusCode: number;
  headers: { "content-type": string; "cache-control": string };
  body: string;
};

export type ActivityLog = {
  requestId: string;
  route: string;
  status: number;
  error?: string;
};

export type ActivityDependencies = {
  visitorsTable: string;
  pageViewsTable: string;
  now: () => Date;
  store: ActivityStore;
  log: (entry: ActivityLog) => void;
};

type ListedView = {
  day: string;
  eventSort: string;
  pagePath: string;
  occurredAt: string;
  source: TrafficSource;
  referrerHost: string;
  deviceCategory: DeviceCategory;
  browserCategory: BrowserCategory;
  visitorId: string;
  kind: AnalyticsEventType;
  activeMs: number;
  action: AnalyticsAction | "";
  osCategory: OsCategory | "";
};

type ListedVisitor = {
  day: string;
  firstSeenAt: string;
  lastSeenAt: string;
  source: TrafficSource;
  landingPath: string;
  fact: VisitorDayFact;
};

type LoadedActivity = {
  views: ListedView[];
  visitors: ListedVisitor[];
  truncated: boolean;
};

function json(statusCode: number, body: Record<string, unknown>): ActivityResponse {
  return {
    statusCode,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
    body: JSON.stringify(body),
  };
}

function requestId(event: ActivityEvent): string {
  const value = event.requestContext?.requestId;
  return value && REQUEST_ID.test(value) ? value : "unknown";
}

function routeKey(event: ActivityEvent): string {
  if (event.routeKey && event.routeKey !== "$default") return event.routeKey;
  const method = event.requestContext?.http?.method ?? "";
  const path = event.requestContext?.http?.path ?? event.rawPath ?? "";
  return `${method} ${path}`;
}

function adminAccess(event: ActivityEvent): "allow" | "denied" | "missing" {
  const claim = event.requestContext?.authorizer?.lambda?.hasAdmin;
  if (claim === undefined) return "missing";
  return claim === "true" ? "allow" : "denied";
}

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[]): T | null {
  if (value === undefined) return null;
  return allowed.find((item) => item === value) ?? null;
}

function pageNumber(value: string | undefined, fallback: number, max: number): number | null {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > max) return null;
  return parsed;
}

export async function handleActivity(event: ActivityEvent, dependencies: ActivityDependencies): Promise<ActivityResponse> {
  const id = requestId(event);
  const route = routeKey(event);
  const finish = (statusCode: number, body: Record<string, unknown>, error?: string) => {
    dependencies.log({ requestId: id, route, status: statusCode, error });
    return json(statusCode, { ...body, requestId: id });
  };

  if (event.requestContext?.http?.method !== "GET") {
    return finish(405, { ok: false, error: "method_not_allowed" }, "method_not_allowed");
  }
  if (!ROUTES.has(route)) return finish(404, { ok: false, error: "not_found" }, "not_found");
  const access = adminAccess(event);
  if (access === "missing") return finish(401, { ok: false, error: "unauthorized" }, "unauthorized");
  if (access === "denied") return finish(403, { ok: false, error: "forbidden" }, "forbidden");
  if (!dependencies.visitorsTable || !dependencies.pageViewsTable) {
    return finish(503, { ok: false, error: "unavailable" }, "misconfigured");
  }

  const query = event.queryStringParameters ?? {};
  if (Object.keys(query).some((key) => !QUERY_KEYS.has(key))) {
    return finish(400, { ok: false, error: "invalid_filter" }, "invalid_filter");
  }
  const range = validateReportRange(query.start ?? "", query.end ?? "", dependencies.now());
  if (!range.ok) return finish(400, { ok: false, error: range.reason }, range.reason);
  const limit = pageNumber(query.limit, ACTIVITY_PAGE_DEFAULT, ACTIVITY_PAGE_MAX);
  const offset = pageNumber(query.offset, 0, ACTIVITY_READ_CAP);
  if (limit === null || offset === null || limit < 1) {
    return finish(400, { ok: false, error: "invalid_page" }, "invalid_page");
  }
  const path = query.path === undefined || query.path === "" ? null : query.path;
  if (path !== null && !allowedPagePaths().includes(path)) {
    return finish(400, { ok: false, error: "invalid_filter" }, "invalid_filter");
  }
  const source = query.source === undefined || query.source === "" ? null : oneOf(query.source, SOURCE_VALUES);
  if ((query.source ?? "") !== "" && !source) {
    return finish(400, { ok: false, error: "invalid_filter" }, "invalid_filter");
  }
  const device = query.device === undefined || query.device === "" ? null : oneOf(query.device, DEVICE_VALUES);
  if ((query.device ?? "") !== "" && !device) {
    return finish(400, { ok: false, error: "invalid_filter" }, "invalid_filter");
  }
  const browser = query.browser === undefined || query.browser === "" ? null : oneOf(query.browser, BROWSER_VALUES);
  if ((query.browser ?? "") !== "" && !browser) {
    return finish(400, { ok: false, error: "invalid_filter" }, "invalid_filter");
  }

  let loaded: LoadedActivity;
  try {
    loaded = await loadActivity(range.dates, dependencies.store, dependencies.now());
  } catch (error) {
    if (error instanceof ActivityStoreError) return finish(503, { ok: false, error: "unavailable" }, "query_failed");
    throw error;
  }

  const period = { start: range.start, end: range.end, timeZone: REPORTING_TIME_ZONE };
  if (route === "GET /analytics/visitors") {
    const rows = loaded.visitors.filter((row) => matchesVisitor(row, path, source));
    const page = rows.slice(offset, offset + limit);
    let summary: Record<string, unknown>;
    try {
      summary = await visitorSummary(loaded, rows, dependencies.store, dependencies.now(), range.start, range.end);
    } catch (error) {
      if (error instanceof ActivityStoreError) return finish(503, { ok: false, error: "unavailable" }, "query_failed");
      throw error;
    }
    return finish(200, {
      ok: true,
      period,
      summary,
      items: page.map(publicVisitor),
      nextOffset: offset + page.length < rows.length ? offset + page.length : null,
    });
  }

  const rows = loaded.views.filter((row) => matchesView(row, path, source, device, browser));
  const pageRows = rows.filter((row) => row.kind === "page_view");
  const page = pageRows.slice(offset, offset + limit);
  return finish(200, {
    ok: true,
    period,
    summary: viewSummary(loaded, pageRows, rows, dependencies.now(), range.start, range.end),
    items: page.map(publicView),
    journeys: publicJourneys(rows),
    nextOffset: offset + page.length < pageRows.length ? offset + page.length : null,
  });
}

async function loadActivity(dates: readonly string[], store: ActivityStore, now: Date): Promise<LoadedActivity> {
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const views: ListedView[] = [];
  const visitors: ListedVisitor[] = [];
  let truncated = false;
  for (const day of dates) {
    const pages = await store.pageViews(day);
    const days = await store.visitorDays(day);
    if (pages.truncated || days.truncated) truncated = true;
    for (const item of pages.items) {
      const row = listedView(item, day, nowSeconds);
      if (row) views.push(row);
      if (views.length > ACTIVITY_READ_CAP) truncated = true;
    }
    for (const item of days.items) {
      const row = listedVisitor(item, day, nowSeconds);
      if (row) visitors.push(row);
      if (visitors.length > ACTIVITY_READ_CAP) truncated = true;
    }
    if (views.length > ACTIVITY_READ_CAP || visitors.length > ACTIVITY_READ_CAP) break;
  }
  views.sort((left, right) => (left.eventSort < right.eventSort ? -1 : left.eventSort > right.eventSort ? 1 : 0));
  visitors.sort((left, right) => {
    if (left.day !== right.day) return left.day < right.day ? -1 : 1;
    if (left.firstSeenAt !== right.firstSeenAt) return left.firstSeenAt < right.firstSeenAt ? -1 : 1;
    return left.landingPath < right.landingPath ? -1 : left.landingPath > right.landingPath ? 1 : 0;
  });
  return {
    views: views.slice(0, ACTIVITY_READ_CAP),
    visitors: visitors.slice(0, ACTIVITY_READ_CAP),
    truncated,
  };
}

function listedView(item: Record<string, unknown>, day: string, nowSeconds: number): ListedView | null {
  if (item.eventDay !== day || typeof item.eventSort !== "string" || !item.eventSort.startsWith(`${day}T`)) return null;
  if (typeof item.occurredAt !== "string" || typeof item.pagePath !== "string" || typeof item.referrerHost !== "string") {
    return null;
  }
  if (typeof item.expiresAt !== "number" || item.expiresAt <= nowSeconds) return null;
  if (!allowedPagePaths().includes(item.pagePath)) return null;
  const source = oneOf(typeof item.source === "string" ? item.source : undefined, SOURCE_VALUES);
  const deviceCategory = oneOf(typeof item.deviceCategory === "string" ? item.deviceCategory : undefined, DEVICE_VALUES);
  const browserCategory = oneOf(typeof item.browserCategory === "string" ? item.browserCategory : undefined, BROWSER_VALUES);
  if (!source || !deviceCategory || !browserCategory) return null;
  if (item.referrerHost.length === 0 || item.referrerHost.length > 253 || /[\s/]/.test(item.referrerHost)) return null;
  const kind = item.eventType === undefined ? "page_view" : oneOf(typeof item.eventType === "string" ? item.eventType : undefined, EVENT_TYPES);
  if (!kind) return null;
  const activeMs = readActiveMs(item.activeMs);
  if (activeMs === null) return null;
  const action = item.action === undefined ? "" : oneOf(typeof item.action === "string" ? item.action : undefined, ACTION_VALUES);
  if (item.action !== undefined && !action) return null;
  const osCategory = item.osCategory === undefined ? "" : oneOf(typeof item.osCategory === "string" ? item.osCategory : undefined, OS_VALUES);
  if (item.osCategory !== undefined && !osCategory) return null;
  return {
    day,
    eventSort: item.eventSort,
    pagePath: item.pagePath,
    occurredAt: item.occurredAt,
    source,
    referrerHost: item.referrerHost,
    deviceCategory,
    browserCategory,
    visitorId: normaliseIdentifier(item.visitorId) ?? "",
    kind,
    activeMs: activeMs ?? 0,
    action: action ?? "",
    osCategory: osCategory ?? "",
  };
}

function readActiveMs(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 900_000) return null;
  return value;
}

function listedVisitor(item: Record<string, unknown>, day: string, nowSeconds: number): ListedVisitor | null {
  if (item.day !== day || item.itemKey !== `DAY#${day}`) return null;
  if (typeof item.visitorId !== "string" || typeof item.firstSeenDay !== "string" || typeof item.newVisitor !== "boolean") {
    return null;
  }
  if (typeof item.dayFirstAt !== "string" || typeof item.lastEventAt !== "string" || typeof item.landingPath !== "string") {
    return null;
  }
  if (typeof item.expiresAt !== "number" || item.expiresAt <= nowSeconds) return null;
  if (!allowedPagePaths().includes(item.landingPath)) return null;
  const source = oneOf(typeof item.source === "string" ? item.source : undefined, SOURCE_VALUES);
  if (!source) return null;
  return {
    day,
    firstSeenAt: item.dayFirstAt,
    lastSeenAt: item.lastEventAt,
    source,
    landingPath: item.landingPath,
    fact: {
      visitorId: item.visitorId,
      day,
      expiresAt: item.expiresAt,
      firstSeenDay: item.firstSeenDay,
      newVisitor: item.newVisitor,
      source,
      landingPath: item.landingPath,
    },
  };
}

function matchesView(
  row: ListedView,
  path: string | null,
  source: TrafficSource | null,
  device: DeviceCategory | null,
  browser: BrowserCategory | null,
): boolean {
  if (path && row.pagePath !== path) return false;
  if (source && row.source !== source) return false;
  if (device && row.deviceCategory !== device) return false;
  if (browser && row.browserCategory !== browser) return false;
  return true;
}

function matchesVisitor(row: ListedVisitor, path: string | null, source: TrafficSource | null): boolean {
  if (path && row.landingPath !== path) return false;
  if (source && row.source !== source) return false;
  return true;
}

function publicView(row: ListedView): Record<string, string> {
  return {
    pagePath: row.pagePath,
    occurredAt: row.occurredAt,
    source: row.source,
    referrerHost: row.referrerHost,
    deviceCategory: row.deviceCategory,
    browserCategory: row.browserCategory,
  };
}

function publicJourneys(rows: readonly ListedView[]): Array<Record<string, unknown>> {
  const groups = new Map<string, ListedView[]>();
  for (const row of rows) {
    if (!row.visitorId) continue;
    const group = groups.get(row.visitorId);
    if (group) group.push(row);
    else groups.set(row.visitorId, [row]);
  }
  return [...groups.values()]
    .sort((left, right) => {
      const lastLeft = left[left.length - 1]?.occurredAt ?? "";
      const lastRight = right[right.length - 1]?.occurredAt ?? "";
      return lastLeft < lastRight ? 1 : lastLeft > lastRight ? -1 : 0;
    })
    .slice(0, 20)
    .map((events, index) => {
      const ordered = [...events].sort((left, right) => (left.occurredAt < right.occurredAt ? -1 : 1));
      const first = ordered[0];
      const last = ordered[ordered.length - 1];
      const pageViews = ordered.filter((event) => event.kind === "page_view");
      const sample = pageViews[0] ?? first;
      return {
        reference: `Journey ${index + 1}`,
        firstSeenAt: first?.occurredAt ?? "",
        lastSeenAt: last?.occurredAt ?? "",
        source: sample?.source ?? "direct",
        deviceCategory: sample?.deviceCategory ?? "other",
        browserCategory: sample?.browserCategory ?? "other",
        osCategory: sample?.osCategory || "Not collected",
        pageViews: pageViews.length,
        activeMs: ordered.reduce((sum, event) => (event.kind === "engagement" ? sum + event.activeMs : sum), 0),
        country: "Not collected",
        lead: "Not available",
        events: ordered.slice(0, 30).map((event) => ({
          occurredAt: event.occurredAt,
          pagePath: event.pagePath,
          kind: event.kind,
          ...(event.kind === "engagement" ? { activeMs: event.activeMs } : {}),
          ...(event.action ? { action: event.action } : {}),
        })),
      };
    });
}

function publicVisitor(row: ListedVisitor): Record<string, string> {
  return {
    day: row.day,
    firstSeenAt: row.firstSeenAt,
    lastSeenAt: row.lastSeenAt,
    source: row.source,
    landingPath: row.landingPath,
  };
}

async function visitorSummary(
  loaded: LoadedActivity,
  rows: readonly ListedVisitor[],
  store: ActivityStore,
  now: Date,
  start: string,
  end: string,
): Promise<Record<string, unknown>> {
  if (loaded.truncated) {
    return { recordedVisitors: null, returningVisitors: null, visitorDays: null, truncated: true };
  }
  const facts = rows.map((row) => row.fact);
  const required = requiredProfiles(facts);
  const profiles = required.length === 0 ? emptyProfiles() : await store.profiles(required);
  const report = summarise(start, end, now, [], facts, profiles);
  if (report.status !== "ok") {
    return { recordedVisitors: null, returningVisitors: null, visitorDays: null, truncated: true };
  }
  return {
    recordedVisitors: report.uniqueVisitors,
    returningVisitors: report.newReturning.status === "complete" ? report.newReturning.returningVisitors : null,
    visitorDays: report.visitorDays,
    truncated: false,
    daily: report.daily.map((item) => ({ date: item.date, visitors: item.visitorDays })),
  };
}

function viewSummary(
  loaded: LoadedActivity,
  pageRows: readonly ListedView[],
  rows: readonly ListedView[],
  now: Date,
  start: string,
  end: string,
): Record<string, unknown> {
  if (loaded.truncated) {
    return { pageViews: null, mostViewedPage: null, truncated: true, activeMs: null, interactions: null, operatingSystems: null };
  }
  const report = summarise(start, end, now, pageRows, [], emptyProfiles());
  if (report.status !== "ok") {
    return { pageViews: null, mostViewedPage: null, truncated: true, activeMs: null, interactions: null, operatingSystems: null };
  }
  const top = report.paths.find((item) => item.count > 0) ?? null;
  const sources = emptySources();
  for (const row of pageRows) sources[row.source] += 1;
  const pages = pageBreakdown(pageRows);
  const interactions: Partial<Record<AnalyticsAction, number>> = {};
  let activeMs = 0;
  for (const row of rows) {
    if (row.kind === "engagement") activeMs += row.activeMs;
    if (row.kind === "interaction" && row.action) {
      interactions[row.action] = (interactions[row.action] ?? 0) + 1;
    }
  }
  const operatingSystems = operatingSystemCounts(pageRows);
  return {
    pageViews: report.pageViews,
    mostViewedPage: top ? { path: top.name, count: top.count } : null,
    truncated: false,
    daily: report.daily.map((item) => ({ date: item.date, pageViews: item.pageViews })),
    sources,
    devices: report.devices,
    pages: pages.pages,
    otherPageViews: pages.otherPageViews,
    activeMs,
    interactions,
    operatingSystems,
  };
}

function operatingSystemCounts(rows: readonly ListedView[]): Record<OsCategory, number> | null {
  const known = rows.filter((row) => row.osCategory);
  if (known.length === 0) return null;
  const counts = Object.fromEntries(OS_VALUES.map((item) => [item, 0])) as Record<OsCategory, number>;
  for (const row of known) {
    if (row.osCategory) counts[row.osCategory] += 1;
  }
  return counts;
}

function emptySources(): Record<TrafficSource, number> {
  return { direct: 0, internal: 0, search: 0, social: 0, referral: 0, campaign: 0 };
}

function pageBreakdown(rows: readonly ListedView[]): {
  pages: Array<{ path: string; pageViews: number; visitors: number }>;
  otherPageViews: number;
} {
  const views = new Map<string, number>();
  const people = new Map<string, Set<string>>();
  for (const row of rows) {
    views.set(row.pagePath, (views.get(row.pagePath) ?? 0) + 1);
    const ids = people.get(row.pagePath) ?? new Set<string>();
    if (row.visitorId) ids.add(row.visitorId);
    people.set(row.pagePath, ids);
  }
  const ranked = [...views.entries()].sort((left, right) => {
    if (right[1] !== left[1]) return right[1] - left[1];
    return left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0;
  });
  return {
    pages: ranked.slice(0, 8).map(([path, pageViews]) => ({
      path,
      pageViews,
      visitors: people.get(path)?.size ?? 0,
    })),
    otherPageViews: ranked.slice(8).reduce((sum, entry) => sum + entry[1], 0),
  };
}

function viewFact(row: ListedView): PageViewFact {
  return {
    visitorId: "",
    expiresAt: Number.MAX_SAFE_INTEGER,
    pagePath: row.pagePath,
    source: row.source,
    deviceCategory: row.deviceCategory,
    browserCategory: row.browserCategory,
  };
}

function requiredProfiles(facts: readonly VisitorDayFact[]): string[] {
  const grouped = new Map<string, VisitorDayFact[]>();
  for (const fact of facts) {
    const group = grouped.get(fact.visitorId);
    if (group) group.push(fact);
    else grouped.set(fact.visitorId, [fact]);
  }
  const required: string[] = [];
  for (const [visitorId, items] of grouped) {
    if (visitorNeedsProfile(items)) required.push(visitorId);
  }
  return required;
}

function emptyProfiles(): ProfileRead {
  return { profiles: new Map(), missing: new Set(), unprocessed: [] };
}

function summarise(
  start: string,
  end: string,
  now: Date,
  views: readonly ListedView[],
  visitors: readonly VisitorDayFact[],
  profiles: ProfileRead,
) {
  return aggregateReport(start, end, now, {
    pageViews(day) {
      return views.filter((row) => row.day === day).map(viewFact);
    },
    visitorDays(day) {
      return visitors.filter((item) => item.day === day);
    },
    lookupProfiles(ids) {
      const found = new Map<string, { firstSeenDay: string }>();
      const missing = new Set<string>();
      const waiting = new Set(profiles.unprocessed);
      const unprocessed: string[] = [];
      for (const id of ids) {
        if (waiting.has(id)) {
          unprocessed.push(id);
          continue;
        }
        const firstSeenDay = profiles.profiles.get(id);
        if (firstSeenDay) found.set(id, { firstSeenDay });
        else missing.add(id);
      }
      return { profiles: found, missing, unprocessed };
    },
  });
}

export async function handler(event: ActivityEvent): Promise<ActivityResponse> {
  const visitorsTable = process.env.VISITORS_TABLE_NAME?.trim() ?? "";
  const pageViewsTable = process.env.PAGE_VIEWS_TABLE_NAME?.trim() ?? "";
  return handleActivity(event, {
    visitorsTable,
    pageViewsTable,
    now: () => new Date(),
    store: documentActivityStore(visitorsTable, pageViewsTable),
    log: (entry) => {
      console.info(JSON.stringify(entry));
    },
  });
}
