import { describe, expect, it } from "vitest";

import {
  acceptAggregateMeasurement,
  counterKey,
  normaliseCountryCode,
  UNKNOWN_COUNTRY,
  type AggregateDimensions,
  type AggregateServerContext,
} from "@/lib/analytics/aggregate";
import { retentionInstant } from "@/lib/analytics/dates";

const WINTER = new Date("2026-11-24T12:00:00.000Z");
const CONSENT = {
  version: 1,
  value: "all",
  categories: { essential: true, analytics: true },
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function measured(fields: Record<string, unknown>): Record<string, unknown> {
  return { ...fields, consent: CONSENT };
}

function context(overrides: Partial<AggregateServerContext> = {}): AggregateServerContext {
  return {
    country: "gb",
    source: "search",
    deviceCategory: "mobile",
    browserCategory: "safari",
    now: WINTER,
    ...overrides,
  };
}

function dimensions(overrides: Partial<AggregateDimensions> = {}): AggregateDimensions {
  return {
    pagePath: "/contact",
    country: "GB",
    source: "search",
    deviceCategory: "mobile",
    browserCategory: "safari",
    ...overrides,
  };
}

describe("aggregate measurement", () => {
  it("accepts a page path and landing flag and builds both counter keys", () => {
    const accepted = acceptAggregateMeasurement(
      measured({ pagePath: "/contact/", landing: true }),
      context({ source: "Search", deviceCategory: "Mobile", browserCategory: "Safari" }),
    );
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    const dims = dimensions();
    expect(accepted.measurement).toEqual({
      ...dims,
      landing: true,
      statDay: "2026-11-24",
      expiresAt: retentionInstant("2026-11-24"),
      pageViewKey: counterKey("page_view", dims),
      visitKey: counterKey("visit", dims),
    });
    expect(accepted.measurement.pageViewKey).toBe("pv#GB#/contact#search#mobile#safari");
    expect(accepted.measurement.visitKey).toBe("vs#GB#/contact#search#mobile#safari");
    expect(accepted.measurement).not.toHaveProperty("visitorId");
    expect(accepted.measurement).not.toHaveProperty("sessionId");
    expect(accepted.measurement).not.toHaveProperty("eventId");
    expect(accepted.measurement).not.toHaveProperty("consent");
    expect(JSON.stringify(accepted.measurement)).not.toContain("203.0.113.50");
  });

  it("omits the visit key when the view is not a landing", () => {
    const accepted = acceptAggregateMeasurement(measured({ pagePath: "/", landing: false }), context({ country: undefined }));
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.measurement.country).toBe(UNKNOWN_COUNTRY);
    expect(accepted.measurement.pageViewKey).toBe("pv#ZZ#/#search#mobile#safari");
    expect(accepted.measurement.visitKey).toBeNull();
  });

  it("keeps the same key for the same dimensions and moves the London day at midnight", () => {
    const before = acceptAggregateMeasurement(
      measured({ pagePath: "/about", landing: false }),
      context({ now: new Date("2026-07-15T22:59:00.000Z"), country: "fr" }),
    );
    const after = acceptAggregateMeasurement(
      measured({ pagePath: "/about", landing: false }),
      context({ now: new Date("2026-07-15T23:30:00.000Z"), country: "FR" }),
    );
    expect(before.ok).toBe(true);
    expect(after.ok).toBe(true);
    if (!before.ok || !after.ok) return;
    expect(before.measurement.pageViewKey).toBe(after.measurement.pageViewKey);
    expect(before.measurement.statDay).toBe("2026-07-15");
    expect(after.measurement.statDay).toBe("2026-07-16");
    expect(before.measurement.expiresAt).toBe(retentionInstant("2026-07-15"));
    expect(after.measurement.expiresAt).toBe(retentionInstant("2026-07-16"));
  });

  it("uses the autumn London date and its retention instant", () => {
    const accepted = acceptAggregateMeasurement(
      measured({ pagePath: "/privacy", landing: true }),
      context({ now: new Date("2026-10-25T00:30:00.000Z"), country: "DE" }),
    );
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.measurement.statDay).toBe("2026-10-25");
    expect(accepted.measurement.expiresAt).toBe(retentionInstant("2026-10-25"));
    expect(new Date(accepted.measurement.expiresAt * 1000).toISOString()).toBe("2027-01-22T23:00:00.000Z");
  });

  it("rejects identifiers, country, consent, email, and other unapproved fields", () => {
    const forbidden = [
      "visitorId",
      "sessionId",
      "eventId",
      "ip",
      "IP",
      "ipAddress",
      "clientIp",
      "country",
      "email",
      "emailAddress",
      "userAgent",
      "ua",
      "referrer",
      "latitude",
      "longitude",
    ];
    for (const field of forbidden) {
      const result = acceptAggregateMeasurement(
        { pagePath: "/contact", landing: false, [field]: "secret" },
        context(),
      );
      expect(result, field).toEqual({ ok: false, reason: "forbidden_field" });
    }
    for (const field of ["source", "deviceCategory", "browserCategory", "utmSource", "occurredAt"]) {
      const result = acceptAggregateMeasurement(
        { pagePath: "/contact", landing: false, [field]: "search" },
        context(),
      );
      expect(result, field).toEqual({ ok: false, reason: "unsupported_field" });
    }
  });

  it("rejects a body that is not a page-view object", () => {
    expect(acceptAggregateMeasurement(null, context())).toEqual({ ok: false, reason: "invalid_body" });
    expect(acceptAggregateMeasurement([], context())).toEqual({ ok: false, reason: "invalid_body" });
    expect(acceptAggregateMeasurement("page", context())).toEqual({ ok: false, reason: "invalid_body" });
  });

  it("rejects a path or landing value outside the aggregate contract", () => {
    expect(acceptAggregateMeasurement({ pagePath: "/admin", landing: false }, context())).toEqual({
      ok: false,
      reason: "invalid_path",
    });
    expect(acceptAggregateMeasurement({ pagePath: "/missing", landing: true }, context())).toEqual({
      ok: false,
      reason: "invalid_path",
    });
    expect(acceptAggregateMeasurement({ pagePath: "/contact?ref=1", landing: false }, context())).toEqual({
      ok: false,
      reason: "invalid_path",
    });
    expect(acceptAggregateMeasurement({ landing: false }, context())).toEqual({
      ok: false,
      reason: "invalid_path",
    });
    expect(acceptAggregateMeasurement({ pagePath: "/contact", landing: "true" }, context())).toEqual({
      ok: false,
      reason: "invalid_landing",
    });
    expect(acceptAggregateMeasurement({ pagePath: "/contact" }, context())).toEqual({
      ok: false,
      reason: "invalid_landing",
    });
  });

  it("treats a missing country as unknown and rejects a code that is not two letters", () => {
    expect(normaliseCountryCode(undefined)).toEqual({ ok: true, country: "ZZ" });
    expect(normaliseCountryCode(null)).toEqual({ ok: true, country: "ZZ" });
    expect(normaliseCountryCode("")).toEqual({ ok: true, country: "ZZ" });
    expect(normaliseCountryCode("zz")).toEqual({ ok: true, country: "ZZ" });
    for (const country of ["GBR", "G", "G1", "U K", "uk1", 44, {}, "GB "]) {
      expect(normaliseCountryCode(country), String(country)).toEqual({ ok: false, reason: "invalid_country" });
      const result = acceptAggregateMeasurement(measured({ pagePath: "/contact", landing: false }), context({ country }));
      expect(result, String(country)).toEqual({ ok: false, reason: "invalid_country" });
    }
  });

  it("does not accept a measurement without analytics consent", () => {
    expect(acceptAggregateMeasurement({ pagePath: "/contact", landing: false }, context())).toEqual({
      ok: false,
      reason: "invalid_consent",
    });
    expect(
      acceptAggregateMeasurement(
        {
          pagePath: "/contact",
          landing: false,
          consent: { ...CONSENT, value: "essential" },
        },
        context(),
      ),
    ).toEqual({ ok: false, reason: "invalid_consent" });
  });

  it("rejects a source, device, or browser outside the existing enums", () => {
    const body = measured({ pagePath: "/contact", landing: false });
    expect(acceptAggregateMeasurement(body, context({ source: "email" }))).toEqual({
      ok: false,
      reason: "invalid_source",
    });
    expect(acceptAggregateMeasurement(body, context({ deviceCategory: "phone" }))).toEqual({
      ok: false,
      reason: "invalid_device",
    });
    expect(acceptAggregateMeasurement(body, context({ browserCategory: "opera" }))).toEqual({
      ok: false,
      reason: "invalid_browser",
    });
  });
});
