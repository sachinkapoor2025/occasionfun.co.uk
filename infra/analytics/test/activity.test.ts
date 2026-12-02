import { describe, expect, it } from "vitest";
import { journeyBounds } from "@/lib/analytics/dates";
import {
  ActivityStoreError,
  PAGE_VIEW_INDEX,
  VISITOR_DAY_INDEX,
  mergePageViewDetails,
  pageViewDetailBatchInput,
  pageViewQueryInput,
  profileBatchInput,
  visitorDayQueryInput,
  type ActivityStore,
} from "../src/activity-query";
import { handleActivity, type ActivityDependencies, type ActivityEvent, type ActivityLog } from "../src/activity";

const NOW = new Date("2026-11-24T12:00:00.000Z");
const LIVE = 2_000_000_000;
const VISITOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SESSION = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EVENT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const IP = "203.0.113.50";

function viewItem(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    eventDay: "2026-11-24",
    eventSort: `2026-11-24T10:00:00.000Z#${EVENT}`,
    pagePath: "/contact",
    source: "search",
    referrerHost: "www.google.com",
    deviceCategory: "desktop",
    browserCategory: "chrome",
    occurredAt: "2026-11-24T10:00:00.000Z",
    expiresAt: LIVE,
    visitorId: VISITOR,
    sessionId: SESSION,
    eventId: EVENT,
    ip: IP,
    utmSource: "secret-campaign",
    ...overrides,
  };
}

function dayItem(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    visitorId: VISITOR,
    itemKey: "DAY#2026-11-24",
    day: "2026-11-24",
    dayFirstAt: "2026-11-24T10:00:00.000Z",
    lastEventAt: "2026-11-24T10:05:00.000Z",
    firstSeenDay: "2026-11-01",
    newVisitor: false,
    source: "search",
    landingPath: "/contact",
    expiresAt: LIVE,
    sessionId: SESSION,
    ip: IP,
    ...overrides,
  };
}

function memoryStore(options?: {
  views?: Record<string, unknown>[];
  days?: Record<string, unknown>[];
  profiles?: Map<string, string>;
  fail?: boolean;
  truncated?: boolean;
}): ActivityStore & { profileCalls: string[][] } {
  const profileCalls: string[][] = [];
  return {
    profileCalls,
    async pageViews() {
      if (options?.fail) throw new ActivityStoreError();
      return { items: options?.views ?? [], truncated: options?.truncated === true };
    },
    async visitorDays() {
      if (options?.fail) throw new ActivityStoreError();
      return { items: options?.days ?? [], truncated: options?.truncated === true };
    },
    async profiles(ids) {
      profileCalls.push([...ids]);
      if (options?.fail) throw new ActivityStoreError();
      const profiles = new Map<string, string>();
      const missing = new Set<string>();
      for (const id of ids) {
        const firstSeen = options?.profiles?.get(id);
        if (firstSeen) profiles.set(id, firstSeen);
        else missing.add(id);
      }
      return { profiles, missing, unprocessed: [] };
    },
  };
}

function harness(
  event: ActivityEvent,
  store: ActivityStore = memoryStore(),
): Promise<{ status: number; body: Record<string, unknown>; logs: ActivityLog[] }> {
  const logs: ActivityLog[] = [];
  const dependencies: ActivityDependencies = {
    visitorsTable: "occasionfun-co-uk-demo-visitors",
    pageViewsTable: "occasionfun-co-uk-demo-page-views",
    now: () => NOW,
    store,
    log: (entry) => logs.push(entry),
  };
  return handleActivity(event, dependencies).then((response) => ({
    status: response.statusCode,
    body: JSON.parse(response.body) as Record<string, unknown>,
    logs,
  }));
}

function adminEvent(
  route: string,
  query: Record<string, string> | null,
  access: "allow" | "deny" | "missing" = "allow",
): ActivityEvent {
  return {
    routeKey: route,
    queryStringParameters: query,
    requestContext: {
      requestId: "req-activity",
      http: { method: "GET", path: route.slice(4) },
      authorizer: access === "missing" ? {} : { lambda: { hasAdmin: access === "allow" ? "true" : "false" } },
    },
  };
}

const RANGE = { start: "2026-11-24", end: "2026-11-24" };

describe("activity query shape", () => {
  it("queries the day indexes and reads profiles by key", () => {
    const bounds = journeyBounds("2026-11-24", "2026-11-24");
    const pages = pageViewQueryInput("page-views", "2026-11-24");
    const visitors = visitorDayQueryInput("visitors", "2026-11-24");
    const profiles = profileBatchInput("visitors", [VISITOR]);
    expect(pages.IndexName).toBe(PAGE_VIEW_INDEX);
    expect(pages.KeyConditionExpression).toContain("BETWEEN");
    expect(pages.ExpressionAttributeValues).toMatchObject({
      ":day": "2026-11-24",
      ":start": bounds.start,
      ":end": bounds.endInclusive,
    });
    expect(pages.ProjectionExpression).toContain("visitorId");
    expect(pages.ProjectionExpression).not.toContain("eventType");
    expect(pages.ProjectionExpression).not.toContain("activeMs");
    expect(pages.ProjectionExpression).not.toContain("osCategory");
    expect(pages.ProjectionExpression).not.toMatch(/\baction\b/);
    const detail = pageViewDetailBatchInput("page-views", [
      { visitorId: VISITOR, eventSort: `2026-11-24T10:00:00.000Z#${EVENT}` },
    ]);
    const request = detail.RequestItems?.["page-views"];
    expect(request?.ProjectionExpression).toContain("eventType");
    expect(request?.ProjectionExpression).toContain("#action");
    expect(request?.ProjectionExpression).not.toContain("sessionId");
    expect(request?.ProjectionExpression).not.toContain("eventId");
    const sort = `2026-11-24T10:00:00.000Z#${EVENT}`;
    const merged = mergePageViewDetails(
      [viewItem({ eventSort: sort })],
      [{ visitorId: VISITOR, eventSort: sort, eventType: "engagement", activeMs: 15000 }],
    );
    expect(merged[0]?.eventType).toBe("engagement");
    expect(merged[0]?.activeMs).toBe(15000);
    const historical = mergePageViewDetails([viewItem({ eventSort: sort })], []);
    expect(historical[0]?.eventType).toBeUndefined();
    expect(historical[0]?.visitorId).toBe(VISITOR);
    expect(JSON.stringify(pages)).not.toContain("Scan");
    expect(visitors.IndexName).toBe(VISITOR_DAY_INDEX);
    expect(visitors.KeyConditionExpression).toContain("#day = :day");
    expect(JSON.stringify(visitors)).not.toContain("Scan");
    expect(profiles.RequestItems?.visitors?.Keys).toEqual([{ visitorId: VISITOR, itemKey: "PROFILE" }]);
  });

  it("defines every visitor-day projection placeholder, including source", () => {
    const visitors = visitorDayQueryInput("visitors", "2026-11-24");
    expect(visitors.IndexName).toBe(VISITOR_DAY_INDEX);
    expect(visitors.KeyConditionExpression).toBe("#day = :day");
    expect(visitors.ExpressionAttributeValues).toEqual({ ":day": "2026-11-24" });
    expect(visitors.ExpressionAttributeNames).toEqual({ "#day": "day", "#source": "source" });
    const names = visitors.ExpressionAttributeNames ?? {};
    for (const placeholder of visitors.ProjectionExpression?.match(/#[A-Za-z0-9_]+/g) ?? []) {
      expect(names).toHaveProperty(placeholder);
    }
  });
});

describe("admin activity routes", () => {
  it("rejects a missing or non-admin token", async () => {
    const missing = await harness(adminEvent("GET /analytics/visitors", RANGE, "missing"));
    const denied = await harness(adminEvent("GET /analytics/page-views", RANGE, "deny"));
    expect(missing.status).toBe(401);
    expect(missing.body.error).toBe("unauthorized");
    expect(denied.status).toBe(403);
    expect(denied.body.error).toBe("forbidden");
  });

  it("rejects an invalid date, an unknown parameter, and a bad page size", async () => {
    const date = await harness(adminEvent("GET /analytics/visitors", { start: "24-11-2026", end: "2026-11-24" }));
    const extra = await harness(adminEvent("GET /analytics/page-views", { ...RANGE, visitorId: VISITOR }));
    const page = await harness(adminEvent("GET /analytics/page-views", { ...RANGE, limit: "0" }));
    expect(date.status).toBe(400);
    expect(date.body.error).toBe("invalid_date");
    expect(extra.status).toBe(400);
    expect(extra.body.error).toBe("invalid_filter");
    expect(page.status).toBe(400);
    expect(page.body.error).toBe("invalid_page");
  });

  it("returns an empty authorised result without inventing rows", async () => {
    const visitors = await harness(adminEvent("GET /analytics/visitors", RANGE));
    const pages = await harness(adminEvent("GET /analytics/page-views", RANGE));
    expect(visitors.status).toBe(200);
    expect(visitors.body).toMatchObject({
      ok: true,
      summary: { recordedVisitors: 0, returningVisitors: 0, visitorDays: 0, truncated: false },
      items: [],
      nextOffset: null,
    });
    expect(pages.body).toMatchObject({
      ok: true,
      summary: { pageViews: 0, mostViewedPage: null, truncated: false },
      items: [],
    });
  });

  it("lists page views and visitor days without identifiers", async () => {
    const store = memoryStore({ views: [viewItem()], days: [dayItem()], profiles: new Map([[VISITOR, "2026-11-01"]]) });
    const pages = await harness(adminEvent("GET /analytics/page-views", RANGE), store);
    const visitors = await harness(adminEvent("GET /analytics/visitors", RANGE), store);
    expect(pages.status).toBe(200);
    expect(pages.body.summary).toMatchObject({
      pageViews: 1,
      mostViewedPage: { path: "/contact", count: 1 },
      truncated: false,
      daily: [{ date: "2026-11-24", pageViews: 1 }],
      sources: { direct: 0, internal: 0, search: 1, social: 0, referral: 0, campaign: 0 },
      devices: { desktop: 1, mobile: 0, tablet: 0, other: 0 },
      pages: [{ path: "/contact", pageViews: 1, visitors: 1 }],
      otherPageViews: 0,
    });
    expect(pages.body.items).toEqual([
      {
        pagePath: "/contact",
        occurredAt: "2026-11-24T10:00:00.000Z",
        source: "search",
        referrerHost: "www.google.com",
        deviceCategory: "desktop",
        browserCategory: "chrome",
      },
    ]);
    expect(visitors.body.summary).toMatchObject({
      recordedVisitors: 1,
      returningVisitors: 1,
      visitorDays: 1,
      truncated: false,
      daily: [{ date: "2026-11-24", visitors: 1 }],
    });
    expect(visitors.body.items).toEqual([
      {
        day: "2026-11-24",
        firstSeenAt: "2026-11-24T10:00:00.000Z",
        lastSeenAt: "2026-11-24T10:05:00.000Z",
        source: "search",
        landingPath: "/contact",
      },
    ]);
    const encoded = `${JSON.stringify(pages.body)}${JSON.stringify(visitors.body)}`;
    expect(encoded).not.toContain(VISITOR);
    expect(encoded).not.toContain(SESSION);
    expect(encoded).not.toContain(EVENT);
    expect(encoded).not.toContain(IP);
    expect(encoded).not.toContain("secret-campaign");
    expect(encoded).not.toContain("visitorId");
    expect(encoded).not.toContain("203.0.113.50");
    expect(encoded).not.toContain("sourceIp");
    expect(encoded).not.toContain("sessionId");
    expect(encoded).not.toContain("eventId");
    expect(pages.logs[0]).toEqual({ requestId: "req-activity", route: "GET /analytics/page-views", status: 200 });
  });

  it("counts a new visitor only after the profile confirms the first day", async () => {
    const store = memoryStore({
      days: [dayItem({ firstSeenDay: "2026-11-24", newVisitor: true })],
      profiles: new Map([[VISITOR, "2026-11-24"]]),
    });
    const result = await harness(adminEvent("GET /analytics/visitors", RANGE), store);
    expect(result.body.summary).toMatchObject({ recordedVisitors: 1, returningVisitors: 0 });
    expect(store.profileCalls).toEqual([[VISITOR]]);
  });

  it("leaves returning visitors unset when the profile cannot be read", async () => {
    const store = memoryStore({ days: [dayItem({ firstSeenDay: "2026-11-24", newVisitor: true })] });
    const result = await harness(adminEvent("GET /analytics/visitors", RANGE), store);
    expect(result.body.summary).toMatchObject({ recordedVisitors: 1, returningVisitors: null });
  });

  it("pages page views and applies a source filter", async () => {
    const views = [0, 1, 2].map((index) =>
      viewItem({
        eventSort: `2026-11-24T10:0${index}:00.000Z#${EVENT}`,
        occurredAt: `2026-11-24T10:0${index}:00.000Z`,
        source: index === 2 ? "direct" : "search",
        referrerHost: index === 2 ? "direct" : "www.google.com",
        pagePath: index === 1 ? "/about" : "/contact",
      }),
    );
    const store = memoryStore({ views });
    const page = await harness(adminEvent("GET /analytics/page-views", { ...RANGE, limit: "2" }), store);
    expect(page.body.items).toHaveLength(2);
    expect(page.body.nextOffset).toBe(2);
    const next = await harness(adminEvent("GET /analytics/page-views", { ...RANGE, limit: "2", offset: "2" }), store);
    expect(next.body.items).toHaveLength(1);
    expect(next.body.nextOffset).toBeNull();
    const filtered = await harness(adminEvent("GET /analytics/page-views", { ...RANGE, source: "direct" }), store);
    expect(filtered.body.summary).toMatchObject({ pageViews: 1, mostViewedPage: { path: "/contact", count: 1 } });
    expect(filtered.body.items).toHaveLength(1);
  });

  it("reports a store failure instead of an empty list", async () => {
    const result = await harness(adminEvent("GET /analytics/visitors", RANGE), memoryStore({ fail: true }));
    expect(result.status).toBe(503);
    expect(result.body.error).toBe("unavailable");
    expect(result.body.items).toBeUndefined();
    expect(result.logs[0]?.error).toBe("query_failed");
  });

  it("marks a capped read as truncated instead of a complete total", async () => {
    const result = await harness(
      adminEvent("GET /analytics/page-views", RANGE),
      memoryStore({ views: [viewItem()], truncated: true }),
    );
    expect(result.status).toBe(200);
    expect(result.body.summary).toEqual({
      pageViews: null,
      mostViewedPage: null,
      truncated: true,
      activeMs: null,
      interactions: null,
      operatingSystems: null,
    });
  });

  it("counts one visitor for duplicate page views and ignores a missing visitor id", async () => {
    const second = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const store = memoryStore({
      views: [
        viewItem(),
        viewItem({
          eventSort: `2026-11-24T10:01:00.000Z#${second}`,
          occurredAt: "2026-11-24T10:01:00.000Z",
          eventId: second,
        }),
        viewItem({
          eventSort: "2026-11-24T10:02:00.000Z#eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          occurredAt: "2026-11-24T10:02:00.000Z",
          visitorId: "",
          pagePath: "/about",
        }),
        viewItem({
          eventSort: "2026-11-24T10:03:00.000Z#ffffffff-ffff-4fff-8fff-ffffffffffff",
          occurredAt: "2026-11-24T10:03:00.000Z",
          eventType: "engagement",
          activeMs: 15000,
          pagePath: "/contact",
        }),
      ],
    });
    const pages = await harness(adminEvent("GET /analytics/page-views", RANGE), store);
    expect(pages.body.summary).toMatchObject({
      pageViews: 3,
      pages: [
        { path: "/contact", pageViews: 2, visitors: 1 },
        { path: "/about", pageViews: 1, visitors: 0 },
      ],
      activeMs: 15000,
    });
    expect(pages.body.items).toHaveLength(3);
    const encoded = JSON.stringify(pages.body);
    expect(encoded).not.toContain(VISITOR);
    expect(encoded).not.toContain("visitorId");
    expect(encoded).toContain("Journey 1");
    expect(encoded).toContain("Not collected");
    expect(encoded).toContain("Not available");
  });

  it("filters page views by device and keeps journey events in time order", async () => {
    const later = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const action = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const store = memoryStore({
      views: [
        viewItem({
          eventSort: `2026-11-24T10:05:00.000Z#${later}`,
          occurredAt: "2026-11-24T10:05:00.000Z",
          eventId: later,
          deviceCategory: "mobile",
        }),
        viewItem(),
        viewItem({
          eventSort: `2026-11-24T10:02:00.000Z#${action}`,
          occurredAt: "2026-11-24T10:02:00.000Z",
          eventId: action,
          eventType: "interaction",
          action: "contact_click",
        }),
      ],
    });
    const filtered = await harness(adminEvent("GET /analytics/page-views", { ...RANGE, device: "desktop" }), store);
    expect(filtered.status).toBe(200);
    expect(filtered.body.summary).toMatchObject({ pageViews: 1, interactions: { contact_click: 1 } });
    const journeys = filtered.body.journeys as Array<{ events: { occurredAt: string }[] }>;
    const events = journeys[0]?.events ?? [];
    expect(events.map((event) => event.occurredAt)).toEqual([
      "2026-11-24T10:00:00.000Z",
      "2026-11-24T10:02:00.000Z",
    ]);
    expect(JSON.stringify(filtered.body)).not.toContain(VISITOR);
  });
});
