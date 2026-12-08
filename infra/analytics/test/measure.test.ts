import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { acceptAggregateMeasurement } from "@/lib/analytics/aggregate";
import { trustedViewerCountry } from "../src/country";
import { DEMO_MEASURE_ORIGIN, handleMeasure, type MeasureDependencies, type MeasureEvent, type MeasureLog } from "../src/measure";
import {
  COUNTER_UPDATE_EXPRESSION,
  type CounterUpdate,
  type SessionCommit,
  type TrafficUpdate,
} from "../src/traffic-stats";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOW = new Date("2026-11-24T12:00:00.000Z");
const SOURCE_IP = "203.0.113.50";
const TRUSTED_API = "measure-rest-api";
const PUBLIC_API = "public-http-api";
const CONSENT = {
  version: 1,
  value: "all",
  categories: { essential: true, analytics: true },
  updatedAt: "2026-11-24T11:00:00.000Z",
};
const DEDUP = "00000000-0000-4000-8000-000000000001";
const DEDUP_OTHER = "00000000-0000-4000-8000-000000000002";
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 UniqueAgentToken";
const REFERER = "https://www.google.co.uk/search?q=UniqueQueryToken&utm_source=google";

function memoryUpdates(): TrafficUpdate & { calls: CounterUpdate[]; guards: string[] } {
  const calls: CounterUpdate[] = [];
  const guards: string[] = [];
  const seen = new Set<string>();
  let queue = Promise.resolve();
  return {
    calls,
    guards,
    async commit(input: SessionCommit) {
      const run = async () => {
        const id = `${input.guard.statDay}\0${input.guard.statKey}`;
        if (seen.has(id)) return "duplicate" as const;
        seen.add(id);
        guards.push(input.guard.statKey);
        calls.push(input.counter);
        return "stored" as const;
      };
      const result = queue.then(run, run);
      queue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
}

function event(
  body: unknown,
  extra: Partial<MeasureEvent> = {},
  includeConsent = true,
  trust?: { country: string; apiId?: string },
): MeasureEvent {
  const payload =
    includeConsent && body && typeof body === "object" && !Array.isArray(body)
      ? { dedupKey: DEDUP, ...body, consent: CONSENT }
      : body;
  const headers: Record<string, string> = {
    referer: REFERER,
    "user-agent": USER_AGENT,
    "CloudFront-Viewer-Country": trust?.country ?? "US",
    "X-Forwarded-For": "8.8.8.8",
    "X-OccasionFun-Origin-Verify": "forged-by-caller",
  };
  return {
    body: JSON.stringify(payload),
    headers,
    requestContext: {
      apiId: trust ? (trust.apiId ?? TRUSTED_API) : PUBLIC_API,
      requestId: "req-1",
      http: { method: "POST" },
    },
    ...extra,
  };
}

function dependencies(overrides: {
  enabled?: boolean;
  trustedApiId?: string;
  dynamo?: TrafficUpdate & { calls: CounterUpdate[]; guards: string[] };
  now?: () => Date;
} = {}): MeasureDependencies & {
  dynamo: TrafficUpdate & { calls: CounterUpdate[]; guards: string[] };
  logs: MeasureLog[];
} {
  const logs: MeasureLog[] = [];
  return {
    tableName: "occasionfun-co-uk-demo-traffic-stats",
    enabled: overrides.enabled ?? true,
    trustedApiId: overrides.trustedApiId ?? TRUSTED_API,
    now: overrides.now ?? (() => NOW),
    dynamo: overrides.dynamo ?? memoryUpdates(),
    log(entry) {
      logs.push(entry);
    },
    logs,
  };
}

function parsed(response: { body: string }): Record<string, unknown> {
  return JSON.parse(response.body) as Record<string, unknown>;
}

describe("aggregate measurement handler", () => {
  it("accepts a page view and writes one country counter", async () => {
    const deps = dependencies();
    const response = await handleMeasure(event({ pagePath: "/", landing: true }, {}, true, { country: "FR" }), deps);
    expect(response.statusCode).toBe(202);
    expect(parsed(response)).toEqual({ code: "accepted", retry: false });
    expect(deps.dynamo.calls).toHaveLength(1);
    expect(deps.dynamo.calls[0]?.Key.statKey).toBe("cc#FR");
    expect(deps.dynamo.calls[0]?.ExpressionAttributeValues).not.toHaveProperty(":pagePath");
    expect(deps.dynamo.calls[0]?.ExpressionAttributeValues).not.toHaveProperty(":source");
  });

  it("lets the demo browser read the response and drops a different site before any count", async () => {
    const deps = dependencies();
    const accepted = await handleMeasure(
      event(
        { pagePath: "/", landing: true },
        { headers: { origin: DEMO_MEASURE_ORIGIN, "CloudFront-Viewer-Country": "FR" } },
        true,
        { country: "FR" },
      ),
      deps,
    );
    expect(accepted.statusCode).toBe(202);
    expect(accepted.headers["access-control-allow-origin"]).toBe(DEMO_MEASURE_ORIGIN);
    expect(deps.dynamo.calls.map((call) => call.ExpressionAttributeValues[":country"])).toEqual(["FR"]);

    const foreign = await handleMeasure(
      event(
        { pagePath: "/about", landing: false, dedupKey: DEDUP_OTHER },
        { headers: { origin: "https://evil.example", "CloudFront-Viewer-Country": "DE" } },
        true,
        { country: "DE" },
      ),
      deps,
    );
    expect(foreign.statusCode).toBe(403);
    expect(parsed(foreign)).toEqual({ code: "rejected", retry: false, reason: "forbidden_origin" });
    expect(foreign.headers).not.toHaveProperty("access-control-allow-origin");
    expect(foreign.body).not.toContain("evil.example");
    expect(deps.dynamo.calls).toHaveLength(1);
    expect(JSON.stringify(deps.logs)).not.toContain("evil.example");
  });

  it("rejects forged country, source, device, and browser fields", async () => {
    const deps = dependencies();
    const response = await handleMeasure(
      event({
        pagePath: "/",
        landing: true,
        country: "US",
        source: "campaign",
        device: "desktop",
        browser: "chrome",
        visitorId: "visitor-1",
      }),
      deps,
    );
    expect(response.statusCode).toBe(400);
    expect(parsed(response)).toEqual({ code: "rejected", retry: false, reason: "forbidden_field" });
    expect(deps.dynamo.calls).toHaveLength(0);
    expect(JSON.stringify(deps.logs)).not.toContain("US");
    expect(JSON.stringify(deps.logs)).not.toContain("visitor-1");
  });

  it("derives country from a verified CloudFront header and ignores a forged header", async () => {
    const deps = dependencies();
    const forged = await handleMeasure(event({ pagePath: "/", landing: false }), deps);
    const verified = await handleMeasure(
      event({ pagePath: "/contact", landing: false }, {}, true, { country: "FR" }),
      deps,
    );
    expect(forged.statusCode).toBe(202);
    expect(verified.statusCode).toBe(202);
    expect(deps.dynamo.calls.map((call) => call.ExpressionAttributeValues[":country"])).toEqual(["ZZ", "FR"]);
    const stored = JSON.stringify(deps.dynamo.calls);
    expect(stored).not.toContain("8.8.8.8");
    expect(stored).not.toContain(SOURCE_IP);
    expect(stored).not.toContain("UniqueAgentToken");
    expect(stored).not.toContain("UniqueQueryToken");
    expect(stored).not.toContain("utm_source");
    expect(JSON.stringify(deps.logs)).not.toContain(SOURCE_IP);
    expect(parsed(verified)).not.toHaveProperty("country");
  });

  it("stores ZZ when the address is missing", async () => {
    const deps = dependencies();
    const response = await handleMeasure(
      event(
        { pagePath: "/", landing: false },
        { requestContext: { requestId: "req-1", http: { method: "POST" } } },
      ),
      deps,
    );
    expect(response.statusCode).toBe(202);
    expect(deps.dynamo.calls[0]?.ExpressionAttributeValues[":country"]).toBe("ZZ");
    expect(JSON.stringify(deps.dynamo.calls)).not.toContain(SOURCE_IP);
  });

  it("counts one consenting session once when the same tab is refreshed", async () => {
    const deps = dependencies();
    const first = await handleMeasure(event({ pagePath: "/", landing: true }, {}, true, { country: "FR" }), deps);
    const second = await handleMeasure(event({ pagePath: "/about", landing: false }, {}, true, { country: "fr" }), deps);
    const expected = acceptAggregateMeasurement(
      { pagePath: "/", landing: true, dedupKey: DEDUP, consent: CONSENT },
      { country: "FR", now: NOW },
    );
    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(202);
    expect(parsed(second)).toEqual({ code: "accepted", retry: false });
    expect(expected.ok).toBe(true);
    if (!expected.ok) return;
    expect(deps.dynamo.calls).toHaveLength(1);
    expect(deps.dynamo.guards).toEqual([expected.measurement.guardKey]);
    const call = deps.dynamo.calls[0];
    expect(call?.Key).toEqual({ statDay: expected.measurement.statDay, statKey: "cc#FR" });
    expect(call?.UpdateExpression).toBe(COUNTER_UPDATE_EXPRESSION);
    expect(call?.ExpressionAttributeValues[":one"]).toBe(1);
    expect(call?.ExpressionAttributeValues[":country"]).toBe("FR");
    expect(JSON.stringify(deps.dynamo)).not.toContain(DEDUP);
    expect(JSON.stringify(deps.dynamo)).not.toContain(USER_AGENT);
    expect(JSON.stringify(deps.dynamo)).not.toContain(SOURCE_IP);
  });

  it("lets only one of two concurrent requests increment the counter", async () => {
    const deps = dependencies();
    const [first, second] = await Promise.all([
      handleMeasure(event({ pagePath: "/", landing: true }, {}, true, { country: "FR" }), deps),
      handleMeasure(event({ pagePath: "/", landing: true }, {}, true, { country: "FR" }), deps),
    ]);
    expect([first.statusCode, second.statusCode]).toEqual([202, 202]);
    expect(deps.dynamo.calls).toHaveLength(1);
    expect(deps.dynamo.guards).toHaveLength(1);
  });

  it("counts a different browser tab, country, and London day separately", async () => {
    const shared = memoryUpdates();
    const winter = dependencies({
      dynamo: shared,
      now: () => new Date("2026-11-24T23:30:00.000Z"),
    });
    const nextDay = dependencies({
      dynamo: shared,
      now: () => new Date("2026-11-25T00:30:00.000Z"),
    });
    await handleMeasure(event({ pagePath: "/", landing: true }, {}, true, { country: "FR" }), winter);
    await handleMeasure(
      event({ pagePath: "/", landing: true, dedupKey: DEDUP_OTHER }, {}, true, { country: "FR" }),
      winter,
    );
    await handleMeasure(event({ pagePath: "/", landing: false }, {}, true, { country: "DE" }), winter);
    await handleMeasure(event({ pagePath: "/", landing: false }, {}, true, { country: "FR" }), nextDay);
    expect(shared.calls).toHaveLength(4);
    expect(shared.guards[0]).toBe(shared.guards[3]);
    expect(shared.guards[0]).not.toBe(shared.guards[1]);
    expect(new Set(shared.calls.map((call) => `${call.Key.statDay}\0${call.Key.statKey}`)).size).toBe(3);
    expect(shared.calls.map((call) => call.ExpressionAttributeValues[":country"])).toEqual(["FR", "FR", "DE", "FR"]);
    expect(shared.calls.map((call) => call.Key.statDay)).toEqual([
      "2026-11-24",
      "2026-11-24",
      "2026-11-24",
      "2026-11-25",
    ]);
    expect(shared.guards.filter((key) => key.startsWith("sg#ZZ#"))).toHaveLength(0);
    expect(shared.guards.some((key) => key.startsWith("sg#FR#"))).toBe(true);
    expect(shared.guards.some((key) => key.startsWith("sg#DE#"))).toBe(true);
  });

  it("keeps an untrusted country in the unknown bucket and apart from a verified country", async () => {
    const deps = dependencies();
    await handleMeasure(event({ pagePath: "/", landing: false }), deps);
    await handleMeasure(event({ pagePath: "/", landing: false }, {}, true, { country: "FR" }), deps);
    expect(deps.dynamo.calls.map((call) => call.ExpressionAttributeValues[":country"])).toEqual(["ZZ", "FR"]);
    expect(deps.dynamo.guards[0]).toMatch(/^sg#ZZ#[a-f0-9]{64}$/);
    expect(deps.dynamo.guards[1]).toMatch(/^sg#FR#[a-f0-9]{64}$/);
    expect(deps.dynamo.guards[0]).not.toBe(deps.dynamo.guards[1]);
  });

  it("rejects a missing or invalid dedup key without writing", async () => {
    const deps = dependencies();
    const missing = await handleMeasure(
      event({ pagePath: "/", landing: true, dedupKey: undefined }, {}, true, { country: "GB" }),
      deps,
    );
    const email = await handleMeasure(
      event({ pagePath: "/", landing: true, dedupKey: "person@example.com" }, {}, true, { country: "GB" }),
      deps,
    );
    expect(parsed(missing)).toEqual({ code: "rejected", retry: false, reason: "invalid_dedup" });
    expect(parsed(email)).toEqual({ code: "rejected", retry: false, reason: "invalid_dedup" });
    expect(deps.dynamo.calls).toHaveLength(0);
    expect(JSON.stringify(deps.logs)).not.toContain("person@example.com");
  });

  it("does not store a source address when a verified country is present", async () => {
    const deps = dependencies();
    const response = await handleMeasure(
      event({ pagePath: "/", landing: false }, {}, true, { country: "US" }),
      deps,
    );
    expect(response.statusCode).toBe(202);
    expect(deps.dynamo.calls[0]?.ExpressionAttributeValues[":country"]).toBe("US");
    expect(JSON.stringify(deps.dynamo.calls)).not.toContain("2001:4860:4860::8888");
    expect(JSON.stringify(deps.dynamo.calls)).not.toContain(SOURCE_IP);
    expect(response.body).not.toContain("2001:4860:4860::8888");
  });

  it("does not increment a counter when analytics consent is missing", async () => {
    const deps = dependencies();
    const response = await handleMeasure(event({ pagePath: "/", landing: true }, {}, false), deps);
    expect(response.statusCode).toBe(400);
    expect(parsed(response)).toEqual({ code: "rejected", retry: false, reason: "invalid_consent" });
    expect(deps.dynamo.calls).toHaveLength(0);
    expect(JSON.stringify(deps.logs)).not.toContain(SOURCE_IP);
    expect(JSON.stringify(deps.dynamo.calls)).not.toContain(SOURCE_IP);
  });

  it("makes no DynamoDB call when measurement is disabled", async () => {
    const calls: CounterUpdate[] = [];
    const deps = dependencies({
      enabled: false,
      dynamo: {
        calls,
        guards: [],
        async commit() {
          throw new Error("dynamo must not be called");
        },
      },
    });
    const response = await handleMeasure(event({ pagePath: "/", landing: true, country: "US" }), deps);
    expect(response.statusCode).toBe(204);
    expect(parsed(response)).toEqual({ code: "disabled", retry: false });
    expect(calls).toHaveLength(0);
    expect(deps.logs).toEqual([]);
  });

  it("returns 503 when DynamoDB fails and does not log the address or the exception", async () => {
    const calls: CounterUpdate[] = [];
    const deps = dependencies({
      dynamo: {
        calls,
        guards: [],
        async commit(input) {
          calls.push(input.counter);
          throw new Error(`denied for ${SOURCE_IP} ${USER_AGENT}`);
        },
      },
    });
    const response = await handleMeasure(event({ pagePath: "/", landing: false }), deps);
    expect(response.statusCode).toBe(503);
    expect(parsed(response)).toEqual({ code: "unavailable", retry: false });
    expect(deps.logs).toEqual([{ code: "measure_failed", requestId: "req-1" }]);
    expect(JSON.stringify(deps.logs)).not.toContain(SOURCE_IP);
    expect(JSON.stringify(deps.logs)).not.toContain("UniqueAgentToken");
    expect(response.body).not.toContain(SOURCE_IP);
  });

  it("stores ZZ for a missing header, an invalid code, or a direct API call", async () => {
    const deps = dependencies();
    const missing = await handleMeasure(
      event({ pagePath: "/", landing: false }, { headers: { "content-type": "application/json" } }, true, { country: "GB" }),
      deps,
    );
    const invalid = await handleMeasure(
      event({ pagePath: "/", landing: false }, {}, true, { country: "United Kingdom" }),
      deps,
    );
    const direct = await handleMeasure(
      event({ pagePath: "/", landing: false, dedupKey: DEDUP_OTHER }, {}, true, { country: "FR", apiId: PUBLIC_API }),
      deps,
    );
    expect([missing.statusCode, invalid.statusCode, direct.statusCode]).toEqual([202, 202, 202]);
    expect(deps.dynamo.calls.map((call) => call.ExpressionAttributeValues[":country"])).toEqual(["ZZ", "ZZ"]);
    expect(deps.dynamo.guards.every((key) => key.startsWith("sg#ZZ#"))).toBe(true);
    expect(JSON.stringify(deps.dynamo.calls)).not.toContain(SOURCE_IP);
    expect(JSON.stringify(deps.dynamo.calls)).not.toContain("FR");
    expect(JSON.stringify(deps.dynamo.guards)).not.toContain("sg#FR#");
  });

  it("stores ZZ when the protected API id is not configured", async () => {
    const unconfigured = dependencies({ trustedApiId: "" });
    await handleMeasure(event({ pagePath: "/", landing: false }, {}, true, { country: "FR" }), unconfigured);
    expect(unconfigured.dynamo.calls[0]?.ExpressionAttributeValues[":country"]).toBe("ZZ");
    expect(JSON.stringify(unconfigured.dynamo.calls)).not.toContain("FR");
  });
});

describe("trusted viewer country", () => {
  const headers = {
    "CloudFront-Viewer-Country": "fr",
    "X-OccasionFun-Origin-Verify": "forged-by-caller",
    "X-Forwarded-For": SOURCE_IP,
  };

  it("accepts an assigned country only for the protected API id", () => {
    expect(trustedViewerCountry(headers, TRUSTED_API, TRUSTED_API)).toBe("FR");
    expect(trustedViewerCountry({ ...headers, "CloudFront-Viewer-Country": "gb" }, TRUSTED_API, TRUSTED_API)).toBe("GB");
  });

  it("rejects a direct call, a forged header, and codes that are not assigned countries", () => {
    expect(trustedViewerCountry(headers, PUBLIC_API, TRUSTED_API)).toBeUndefined();
    expect(trustedViewerCountry(headers, TRUSTED_API, "")).toBeUndefined();
    expect(trustedViewerCountry(headers, TRUSTED_API, "   ")).toBeUndefined();
    expect(trustedViewerCountry({ "CloudFront-Viewer-Country": "FR" }, undefined, TRUSTED_API)).toBeUndefined();
    expect(trustedViewerCountry({ ...headers, "CloudFront-Viewer-Country": "France" }, TRUSTED_API, TRUSTED_API)).toBeUndefined();
    expect(trustedViewerCountry({ ...headers, "CloudFront-Viewer-Country": "ZZ" }, TRUSTED_API, TRUSTED_API)).toBeUndefined();
    expect(trustedViewerCountry({ ...headers, "CloudFront-Viewer-Country": "XX" }, TRUSTED_API, TRUSTED_API)).toBeUndefined();
    expect(trustedViewerCountry({ ...headers, "CloudFront-Viewer-Country": "UK" }, TRUSTED_API, TRUSTED_API)).toBeUndefined();
  });
});

describe("measurement source boundaries", () => {
  it("does not import the consent collector or scan the table", () => {
    const measure = readFileSync(path.join(packageRoot, "src/measure.ts"), "utf8");
    const storage = readFileSync(path.join(packageRoot, "src/traffic-stats.ts"), "utf8");
    const country = readFileSync(path.join(packageRoot, "src/country.ts"), "utf8");
    expect(measure).not.toContain("collector");
    expect(measure).not.toContain("consent");
    expect(measure).not.toContain("sourceIp");
    expect(measure).not.toContain("maxmind");
    expect(measure).not.toContain("GEOLITE");
    expect(measure).toContain("trustedViewerCountry");
    expect(measure).toContain('AGGREGATE_MEASUREMENT_ENABLED === "true"');
    expect(storage).not.toContain("Scan");
    expect(storage).not.toContain("sourceIp");
    expect(storage).toContain("ADD #count :one");
    expect(storage).toContain("TransactWriteCommand");
    expect(storage).toContain("attribute_not_exists(#statKey)");
    expect(storage).toContain("SESSION_GUARD_METRIC");
    expect(storage).not.toContain("dedupKey");
    const aggregate = readFileSync(path.resolve(packageRoot, "../../src/lib/analytics/aggregate.ts"), "utf8");
    expect(aggregate).toContain('SESSION_GUARD_METRIC = "session_guard"');
    const query = readFileSync(path.join(packageRoot, "src/counter-query.ts"), "utf8");
    expect(query).toContain("begins_with(#statKey, :prefix)");
    expect(country).toContain("cloudfront-viewer-country");
    expect(country).toContain("isAssignedCountryCode");
    expect(country).not.toContain("maxmind");
    expect(country).not.toContain("ORIGIN_VERIFY_SECRET");
    expect(measure).toContain("MEASURE_TRUSTED_API_ID");
    expect(measure).not.toContain("ORIGIN_VERIFY_SECRET");
    expect(country).not.toContain("fetch(");
    expect(country).not.toContain("https.request");
  });
});
