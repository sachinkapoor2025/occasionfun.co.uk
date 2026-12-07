/**
 * @vitest-environment jsdom
 */
import { cleanup, render, waitFor } from "@testing-library/react";
import { StrictMode, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AggregateMeasure } from "../src/components/analytics/AggregateMeasure";
import { acceptAggregateMeasurement } from "../src/lib/analytics/aggregate";
import {
  PENDING_PAGE_VIEW_KEY,
  createPageCollector,
} from "../src/lib/analytics/collector";
import {
  AGGREGATE_LANDING_FLAG_KEY,
  MEASURE_DEDUP_KEY,
  createMeasureClient,
  postMeasure,
  type MeasureClient,
} from "../src/lib/analytics/measure-client";
import {
  ANALYTICS_SESSION_ID_KEY,
  ANALYTICS_VISITOR_ID_KEY,
  resetConsentSession,
  saveConsent,
  withdrawAnalytics,
} from "../src/lib/consent";

const ENDPOINT = "https://measure.test/analytics/measure";
const COLLECT = "https://collect.test/analytics/collect";
const NOW = new Date("2026-11-25T09:03:32.000Z");

const nav = vi.hoisted(() => ({ pathname: "/" }));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  resetConsentSession();
  nav.pathname = "/";
  window.history.replaceState({}, "", "/");
  vi.unstubAllGlobals();
});

function clientFor(options: {
  endpoint?: string;
  pathname?: string;
  fetchMeasure?: (url: string, raw: string) => Promise<{ status: number }>;
  calls?: string[];
  getStorage?: () => Storage;
}): { client: MeasureClient; calls: string[]; urls: string[] } {
  const calls = options.calls ?? [];
  const urls: string[] = [];
  let pathname = options.pathname ?? "/contact";
  const client = createMeasureClient({
    endpoint: options.endpoint === undefined ? ENDPOINT : options.endpoint,
    fetchMeasure:
      options.fetchMeasure ??
      (async (url, raw) => {
        urls.push(url);
        calls.push(raw);
        return { status: 202 };
      }),
    getPathname: () => pathname,
    getStorage: options.getStorage,
  });
  return {
    client,
    calls,
    urls,
    setPath(next: string) {
      pathname = next;
    },
  } as { client: MeasureClient; calls: string[]; urls: string[] } & { setPath: (next: string) => void };
}

function body(raw: string): Record<string, unknown> {
  return JSON.parse(raw) as Record<string, unknown>;
}

function withoutMark(value: Record<string, unknown>): Record<string, unknown> {
  const { dedupKey, ...rest } = value;
  expect(dedupKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  return rest;
}

function sent(pagePath: string, landing: boolean): Record<string, unknown> {
  return {
    pagePath,
    landing,
    consent: {
      version: 1,
      value: "all",
      categories: { essential: true, analytics: true },
      updatedAt: NOW.toISOString(),
    },
  };
}

describe("aggregate measure client", () => {
  beforeEach(() => {
    saveConsent("all", NOW);
  });

  it("does not measure before analytics consent", async () => {
    localStorage.clear();
    resetConsentSession();
    const { client, calls } = clientFor({ pathname: "/contact" });
    expect(await client.record()).toBe("blocked");
    expect(calls).toHaveLength(0);
    expect(sessionStorage.getItem(AGGREGATE_LANDING_FLAG_KEY)).toBeNull();
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
  });

  it("sends the page, landing flag, and consent record", async () => {
    const { client, calls, urls } = clientFor({ pathname: "/contact/" });
    await client.record();
    expect(urls).toEqual([ENDPOINT]);
    expect(calls).toHaveLength(1);
    const parsed = body(calls[0]);
    expect(withoutMark(parsed)).toEqual(sent("/contact", true));
    expect(calls[0]).not.toMatch(/visitor|session|eventId|utm|referrer|userAgent|country|\bip\b/i);
    const accepted = acceptAggregateMeasurement(parsed, {
      country: "GB",
      now: NOW,
    });
    expect(accepted.ok).toBe(true);
  });

  it("accepts an allow-listed path and rejects paths normalisation rejects", async () => {
    const allowed = clientFor({ pathname: "/services/cloud-aws-devops" });
    expect(await allowed.client.record()).toBe("sent");
    expect(body(allowed.calls[0]).pagePath).toBe("/services/cloud-aws-devops");

    const rejected = ["/missing", "/contact?ref=1", "/our-work/not-a-study", "", "/contact/../privacy"];
    for (const pathname of rejected) {
      const { client, calls } = clientFor({ pathname });
      expect(await client.record()).toBe("skipped");
      expect(calls).toHaveLength(0);
    }
  });

  it("does not measure admin routes or set the landing flag there", async () => {
    const { client, calls, setPath } = clientFor({ pathname: "/admin" }) as ReturnType<typeof clientFor> & {
      setPath: (next: string) => void;
    };
    expect(await client.record()).toBe("skipped");
    setPath("/admin/enquiries");
    expect(await client.record()).toBe("skipped");
    setPath("/Admin/");
    expect(await client.record()).toBe("skipped");
    expect(calls).toHaveLength(0);
    expect(sessionStorage.getItem(AGGREGATE_LANDING_FLAG_KEY)).toBeNull();

    setPath("/privacy");
    expect(await client.record()).toBe("sent");
    expect(withoutMark(body(calls[0]))).toEqual(sent("/privacy", true));
  });

  it("marks the first eligible page as a landing and later pages as not", async () => {
    const { client, calls, setPath } = clientFor({ pathname: "/" }) as ReturnType<typeof clientFor> & {
      setPath: (next: string) => void;
    };
    await client.record();
    setPath("/our-work/usarakhi");
    await client.record();
    setPath("/cookies/");
    await client.record();
    expect(calls.map((raw) => withoutMark(body(raw)))).toEqual([
      sent("/", true),
      sent("/our-work/usarakhi", false),
      sent("/cookies", false),
    ]);
    expect(new Set(calls.map((raw) => body(raw).dedupKey)).size).toBe(1);
    expect(sessionStorage.getItem(AGGREGATE_LANDING_FLAG_KEY)).toBe("1");
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
  });

  it("sends one request when the same navigation is recorded twice", async () => {
    let release: (value: { status: number }) => void = () => {};
    const calls: string[] = [];
    const { client } = clientFor({
      pathname: "/contact",
      fetchMeasure: (_url, raw) => {
        calls.push(raw);
        return new Promise((resolve) => {
          release = resolve;
        });
      },
    });
    const first = client.record();
    const second = client.record();
    await waitFor(() => expect(calls).toHaveLength(1));
    release({ status: 202 });
    expect(await first).toBe("sent");
    expect(await second).toBe("skipped");
    expect(calls).toHaveLength(1);
    await client.record();
    expect(calls).toHaveLength(1);
  });

  it("does not retry a network failure", async () => {
    let attempts = 0;
    const { client, setPath } = clientFor({
      pathname: "/contact",
      fetchMeasure: async () => {
        attempts += 1;
        throw new Error("offline");
      },
    }) as ReturnType<typeof clientFor> & { setPath: (next: string) => void };
    expect(await client.record()).toBe("failed");
    expect(await client.record()).toBe("skipped");
    expect(attempts).toBe(1);
    expect(sessionStorage.getItem(PENDING_PAGE_VIEW_KEY)).toBeNull();
    setPath("/about");
    expect(await client.record()).toBe("failed");
    expect(attempts).toBe(2);
  });

  it("does not report a disabled HTTP 204 as a collected page view", async () => {
    let attempts = 0;
    const { client } = clientFor({
      fetchMeasure: async () => {
        attempts += 1;
        return { status: 204, code: "disabled" };
      },
    });
    expect(await client.record()).toBe("disabled");
    expect(await client.record()).toBe("skipped");
    expect(attempts).toBe(1);
  });

  it("does not retry HTTP 503", async () => {
    let attempts = 0;
    const { client } = clientFor({
      fetchMeasure: async () => {
        attempts += 1;
        return { status: 503 };
      },
    });
    expect(await client.record()).toBe("failed");
    expect(await client.record()).toBe("skipped");
    expect(attempts).toBe(1);
    expect(sessionStorage.getItem(PENDING_PAGE_VIEW_KEY)).toBeNull();
  });

  it("stores no visitor, session, or other identifier", async () => {
    const { client, calls } = clientFor({ pathname: "/terms" });
    await client.record();
    expect(Object.keys(body(calls[0])).sort()).toEqual(["consent", "dedupKey", "landing", "pagePath"]);
    expect([...Array(sessionStorage.length)].map((_, index) => sessionStorage.key(index)).sort()).toEqual([
      AGGREGATE_LANDING_FLAG_KEY,
      MEASURE_DEDUP_KEY,
    ]);
    expect(sessionStorage.getItem(AGGREGATE_LANDING_FLAG_KEY)).toBe("1");
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(PENDING_PAGE_VIEW_KEY)).toBeNull();
  });

  it("leaves the individual collector and its identifiers alone", async () => {
    const collectCalls: string[] = [];
    const measureCalls: string[] = [];
    saveConsent("all", NOW);
    const collector = createPageCollector({
      endpoint: COLLECT,
      now: () => NOW,
      randomId: () => "00000000-0000-4000-8000-000000000001",
      fetchPage: async (_url, raw) => {
        collectCalls.push(raw);
        return { status: 202, body: JSON.stringify({ code: "accepted", retry: false }) };
      },
      getPage: () => ({
        pathname: "/cookies",
        search: "",
        referrer: "",
        userAgent: "Mozilla/5.0 Chrome/120.0.0.0",
      }),
    });
    await collector.sync();
    expect(collectCalls).toHaveLength(1);
    const visitorId = localStorage.getItem(ANALYTICS_VISITOR_ID_KEY);
    const sessionId = sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY);
    expect(visitorId).toBeTruthy();
    expect(sessionId).toBeTruthy();

    const { client, setPath } = clientFor({
      pathname: "/cookies",
      calls: measureCalls,
    }) as ReturnType<typeof clientFor> & { setPath: (next: string) => void };
    await client.record();
    expect(measureCalls).toHaveLength(1);
    expect(withoutMark(body(measureCalls[0]))).toEqual(sent("/cookies", true));
    expect(body(measureCalls[0]).dedupKey).not.toBe(sessionId);
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBe(visitorId);
    expect(sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY)).toBe(sessionId);
    expect(collectCalls).toHaveLength(1);

    expect(withdrawAnalytics(NOW).ok).toBe(true);
    await collector.sync();
    expect(collectCalls).toHaveLength(1);
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
    expect(sessionStorage.getItem(ANALYTICS_SESSION_ID_KEY)).toBeNull();

    setPath("/about");
    expect(await client.record()).toBe("blocked");
    expect(measureCalls).toHaveLength(1);
    expect(sessionStorage.getItem(AGGREGATE_LANDING_FLAG_KEY)).toBeNull();
    expect(sessionStorage.getItem(MEASURE_DEDUP_KEY)).toBeNull();
    expect(collectCalls).toHaveLength(1);
  });

  it("does nothing when no measurement URL is configured", async () => {
    const { client, calls } = clientFor({ endpoint: "  ", pathname: "/contact" });
    expect(await client.record()).toBe("inactive");
    expect(calls).toHaveLength(0);
    expect(sessionStorage.getItem(AGGREGATE_LANDING_FLAG_KEY)).toBeNull();
    expect(localStorage.getItem(ANALYTICS_VISITOR_ID_KEY)).toBeNull();
  });

  it("posts the two-field body once with no referrer and no abort signal", async () => {
    const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      async () => new Response(null, { status: 204 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(postMeasure(ENDPOINT, JSON.stringify({ pagePath: "/contact", landing: true }))).resolves.toEqual({
      status: 204,
      code: "disabled",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(ENDPOINT);
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("omit");
    expect(init.cache).toBe("no-store");
    expect(init.referrerPolicy).toBe("no-referrer");
    expect(init.body).toBe('{"pagePath":"/contact","landing":true}');
    expect(init.signal).toBeUndefined();
    expect(init.headers).toEqual({ "content-type": "application/json" });
  });
});

describe("aggregate measure component", () => {
  it("stays inactive and does not call fetch when no URL is configured", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(AggregateMeasure));
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(AGGREGATE_LANDING_FLAG_KEY)).toBeNull();
  });

  it("records the first page once and the next page as a later view", async () => {
    const calls: string[] = [];
    const client = createMeasureClient({
      endpoint: ENDPOINT,
      fetchMeasure: async (_url, raw) => {
        calls.push(raw);
        return { status: 202 };
      },
      getPathname: () => window.location.pathname,
    });
    saveConsent("all", NOW);
    window.history.replaceState({}, "", "/");
    nav.pathname = "/";
    const view = render(createElement(StrictMode, null, createElement(AggregateMeasure, { client })));
    await waitFor(() => expect(calls).toHaveLength(1));
    await Promise.resolve();
    expect(calls).toHaveLength(1);
    expect(withoutMark(body(calls[0]))).toEqual(sent("/", true));

    window.history.replaceState({}, "", "/contact/");
    nav.pathname = "/contact";
    view.rerender(createElement(StrictMode, null, createElement(AggregateMeasure, { client })));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(withoutMark(body(calls[1]))).toEqual(sent("/contact", false));
    expect(body(calls[0]).dedupKey).toBe(body(calls[1]).dedupKey);

    view.rerender(createElement(StrictMode, null, createElement(AggregateMeasure, { client })));
    await Promise.resolve();
    expect(calls).toHaveLength(2);
  });
});
