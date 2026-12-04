/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from "vitest";
import { validateEvent } from "../src/lib/analytics/event";
import { visibleElapsed } from "../src/lib/analytics/engagement";
import {
  PENDING_ENGAGEMENT_KEY,
  PENDING_PAGE_VIEW_KEY,
  createPageCollector,
  type PageCollector,
  type PageSnapshot,
} from "../src/lib/analytics/collector";
import {
  ANALYTICS_SESSION_ID_KEY,
  ANALYTICS_VISITOR_ID_KEY,
  resetConsentSession,
  saveConsent,
  withdrawAnalytics,
} from "../src/lib/consent";

const NOW = new Date("2026-11-25T09:03:32.000Z");
const ACCEPTED = { status: 202, body: JSON.stringify({ code: "accepted", retry: false }) };
const DESKTOP_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 UniqueAgentToken";

let serial = 0;

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetConsentSession();
});

function nextId(): string {
  serial += 1;
  return `00000000-0000-4000-8000-${serial.toString(16).padStart(12, "0")}`;
}

function collectorFor(options: {
  endpoint?: string;
  page?: PageSnapshot;
  now?: () => Date;
  fetchPage?: (
    url: string,
    raw: string,
    signal: AbortSignal,
  ) => Promise<{ status: number; body: string }>;
  calls?: string[];
}): { collector: PageCollector; calls: string[]; page: PageSnapshot } {
  const calls = options.calls ?? [];
  const page = options.page ?? {
    pathname: "/cookies/",
    search: "",
    referrer: "",
    userAgent: DESKTOP_CHROME,
  };
  const collector = createPageCollector({
    endpoint: options.endpoint === undefined ? "https://collect.test/analytics/collect" : options.endpoint,
    now: options.now ?? (() => NOW),
    randomId: nextId,
    fetchPage:
      options.fetchPage ??
      (async (_url, raw) => {
        calls.push(raw);
        return ACCEPTED;
      }),
    getPage: () => page,
  });
  return { collector, calls, page };
}

function grant(): void {
  const saved = saveConsent("all", NOW);
  expect(saved.ok).toBe(true);
}

describe("consent-aware page views", () => {
  it("does not track while consent is pending", async () => {
    const { collector, calls } = collectorFor({});
    await collector.sync();
    expect(calls).toHaveLength(0);
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(PENDING_PAGE_VIEW_KEY)).toBeNull();
  });

  it("does not track an essential-only choice", async () => {
    const saved = saveConsent("essential", NOW);
    expect(saved.ok).toBe(true);
    const { collector, calls } = collectorFor({});
    await collector.sync();
    expect(calls).toHaveLength(0);
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY)).toBeNull();
  });

  it("does not create identifiers when the collect endpoint is absent", async () => {
    grant();
    const { collector, calls } = collectorFor({ endpoint: "" });
    await collector.sync();
    expect(calls).toHaveLength(0);
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY)).toBeNull();
  });

  it("sends one validated page view after analytics consent", async () => {
    grant();
    const { collector, calls } = collectorFor({
      page: {
        pathname: "/cookies/",
        search: "?utm_source=spring_fair&utm_medium=email&utm_campaign=booth&email=person@example.com",
        referrer: "https://www.google.com/search?q=secret-query",
        userAgent: DESKTOP_CHROME,
      },
    });
    await collector.sync();
    expect(calls).toHaveLength(1);
    const body = JSON.parse(calls[0]) as Record<string, unknown>;
    expect(validateEvent(body, NOW).ok).toBe(true);
    expect(body.pagePath).toBe("/cookies");
    expect(body.source).toBe("campaign");
    expect(body.referrerHost).toBe("www.google.com");
    expect(body.utmSource).toBe("spring_fair");
    expect(body.utmMedium).toBe("email");
    expect(body.utmCampaign).toBe("booth");
    expect(body.deviceCategory).toBe("desktop");
    expect(body.browserCategory).toBe("chrome");
    expect(body.visitorId).toBe(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY));
    expect(body.sessionId).toBe(sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY));
    expect(localStorage.getItem(ANALYTICS_SESSION_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
    expect(calls[0]).not.toContain("UniqueAgentToken");
    expect(calls[0]).not.toContain("secret-query");
    expect(calls[0]).not.toContain("person@example.com");
    expect(calls[0]).not.toContain("title");
    const allowed = [
      "visitorId",
      "sessionId",
      "eventId",
      "occurredAt",
      "pagePath",
      "source",
      "referrerHost",
      "utmSource",
      "utmMedium",
      "utmCampaign",
      "utmTerm",
      "utmContent",
      "deviceCategory",
      "browserCategory",
      "osCategory",
      "consent",
    ];
    expect(Object.keys(body).every((key) => allowed.includes(key))).toBe(true);
  });

  it("sends one event per route and ignores a repeated view of the current route", async () => {
    grant();
    const page: PageSnapshot = {
      pathname: "/",
      search: "",
      referrer: "",
      userAgent: DESKTOP_CHROME,
    };
    const { collector, calls } = collectorFor({ page });
    await collector.sync();
    page.pathname = "/about/";
    await collector.sync();
    await collector.sync();
    expect(calls.map((raw) => (JSON.parse(raw) as { pagePath: string }).pagePath)).toEqual(["/", "/about"]);
    expect((JSON.parse(calls[1]) as { source: string; referrerHost: string }).source).toBe("internal");
    expect((JSON.parse(calls[1]) as { referrerHost: string }).referrerHost).toBe("internal");
    const ids = calls.map((raw) => (JSON.parse(raw) as { eventId: string }).eventId);
    expect(new Set(ids).size).toBe(2);
  });

  it("does not send a second page view when the same route is collected twice together", async () => {
    grant();
    const { collector, calls } = collectorFor({});
    await Promise.all([collector.sync(), collector.sync()]);
    expect(calls).toHaveLength(1);
  });

  it("does not track admin routes or create identifiers for them", async () => {
    grant();
    const page: PageSnapshot = {
      pathname: "/admin",
      search: "",
      referrer: "",
      userAgent: DESKTOP_CHROME,
    };
    const { collector, calls } = collectorFor({ page });
    await collector.sync();
    page.pathname = "/admin/";
    await collector.sync();
    page.pathname = "/admin/login";
    await collector.sync();
    expect(calls).toHaveLength(0);
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY)).toBeNull();
  });

  it("stops immediately when analytics consent is withdrawn", async () => {
    grant();
    const { collector, calls } = collectorFor({});
    await collector.sync();
    expect(calls).toHaveLength(1);
    const withdrawn = withdrawAnalytics(new Date("2026-11-25T09:04:00.000Z"));
    expect(withdrawn.ok).toBe(true);
    await collector.sync();
    expect(calls).toHaveLength(1);
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(PENDING_PAGE_VIEW_KEY)).toBeNull();
  });

  it("retries a failed request with the same event id and exact payload", async () => {
    grant();
    const stamps = ["2026-11-25T09:03:32.000Z", "2026-11-25T09:20:00.000Z"];
    let tick = 0;
    let fail = true;
    const calls: string[] = [];
    const { collector } = collectorFor({
      calls,
      now: () => new Date(stamps[Math.min(tick++, stamps.length - 1)]),
      fetchPage: async (_url, raw) => {
        calls.push(raw);
        if (fail) throw new Error("offline");
        return ACCEPTED;
      },
    });
    await collector.sync();
    const pending = sessionStorage.getItem(PENDING_PAGE_VIEW_KEY);
    expect(pending).toBe(calls[0]);
    fail = false;
    await collector.sync();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toBe(calls[0]);
    expect(calls[1]).toBe(pending);
    expect((JSON.parse(calls[1]) as { occurredAt: string }).occurredAt).toBe(stamps[0]);
  });

  it("keeps the same payload for a retryable ingest response and drops a terminal rejection", async () => {
    grant();
    const calls: string[] = [];
    let status = 503;
    const { collector } = collectorFor({
      calls,
      fetchPage: async (_url, raw) => {
        calls.push(raw);
        if (status === 503) {
          return { status: 503, body: JSON.stringify({ code: "event_unavailable", retry: true }) };
        }
        return { status: 409, body: JSON.stringify({ code: "event_conflict", retry: false }) };
      },
    });
    await collector.sync();
    const pending = sessionStorage.getItem(PENDING_PAGE_VIEW_KEY);
    expect(pending).toBe(calls[0]);
    status = 409;
    await collector.sync();
    expect(calls[1]).toBe(calls[0]);
    expect(sessionStorage.getItem(PENDING_PAGE_VIEW_KEY)).toBeNull();
    await collector.sync();
    expect(calls).toHaveLength(2);
  });

  it("flushes a pending payload on a new page load and then records that load", async () => {
    grant();
    let fail = true;
    const first = collectorFor({
      fetchPage: async () => {
        if (fail) throw new Error("offline");
        return ACCEPTED;
      },
    });
    await first.collector.sync();
    const raw = sessionStorage.getItem(PENDING_PAGE_VIEW_KEY);
    expect(raw).toBeTruthy();
    fail = false;
    const secondCalls: string[] = [];
    const second = collectorFor({
      page: first.page,
      calls: secondCalls,
      fetchPage: async (_url, body) => {
        secondCalls.push(body);
        return ACCEPTED;
      },
    });
    await second.collector.sync();
    expect(secondCalls[0]).toBe(raw);
    expect(secondCalls).toHaveLength(2);
    const firstId = (JSON.parse(secondCalls[0]) as { eventId: string }).eventId;
    const secondId = (JSON.parse(secondCalls[1]) as { eventId: string }).eventId;
    expect(secondId).not.toBe(firstId);
    expect((JSON.parse(secondCalls[1]) as { pagePath: string }).pagePath).toBe("/cookies");
  });

  it("drops an in-flight event when consent is withdrawn", async () => {
    grant();
    let entered: () => void = () => undefined;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const calls: string[] = [];
    const { collector } = collectorFor({
      fetchPage: (_url, raw, signal) => {
        calls.push(raw);
        entered();
        return new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        });
      },
    });
    const running = collector.sync();
    await enteredPromise;
    expect(withdrawAnalytics(new Date("2026-11-25T09:04:00.000Z")).ok).toBe(true);
    collector.abandon();
    await running;
    expect(sessionStorage.getItem(PENDING_PAGE_VIEW_KEY)).toBeNull();
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
    await collector.sync();
    expect(calls).toHaveLength(1);
  });

  it("does not turn a hidden or sleeping gap into active time", () => {
    expect(visibleElapsed(10_000)).toBe(10_000);
    expect(visibleElapsed(60_000)).toBe(15_000);
    expect(visibleElapsed(0)).toBe(0);
    expect(visibleElapsed(-5)).toBe(0);
  });

  it("tracks a named action without form values and clears it on withdrawal", async () => {
    grant();
    const { collector, calls } = collectorFor({});
    await collector.sync();
    await collector.track("contact_form_submitted");
    const action = JSON.parse(calls[1] ?? "{}") as Record<string, unknown>;
    expect(action.eventType).toBe("interaction");
    expect(action.action).toBe("contact_form_submitted");
    expect(JSON.stringify(action)).not.toContain("person@example.com");
    expect(JSON.stringify(action)).not.toContain("password");
    expect(withdrawAnalytics(NOW).ok).toBe(true);
    await collector.track("contact_click");
    expect(calls).toHaveLength(2);
    expect(sessionStorage.getItem(PENDING_ENGAGEMENT_KEY)).toBeNull();
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
  });
});
