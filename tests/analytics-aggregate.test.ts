import { describe, expect, it } from "vitest";

import {
  acceptAggregateMeasurement,
  countryCounterKey,
  hashDedupKey,
  normaliseCountryCode,
  sessionGuardExpiry,
  sessionGuardKey,
  UNKNOWN_COUNTRY,
  type AggregateServerContext,
} from "@/lib/analytics/aggregate";
import { retentionInstant } from "@/lib/analytics/dates";

const DEDUP = "00000000-0000-4000-8000-00000000000a";
const WINTER = new Date("2026-11-24T12:00:00.000Z");
const CONSENT = {
  version: 1,
  value: "all",
  categories: { essential: true, analytics: true },
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function measured(fields: Record<string, unknown>): Record<string, unknown> {
  return { dedupKey: DEDUP, ...fields, consent: CONSENT };
}

function guardFor(country: string, statDay: string) {
  return {
    guardKey: sessionGuardKey(country, hashDedupKey(DEDUP)),
    guardExpiresAt: sessionGuardExpiry(statDay),
  };
}

function context(overrides: Partial<AggregateServerContext> = {}): AggregateServerContext {
  return {
    country: "gb",
    now: WINTER,
    ...overrides,
  };
}

describe("aggregate measurement", () => {
  it("stores a date-and-country counter and discards the page path", () => {
    const accepted = acceptAggregateMeasurement(measured({ pagePath: "/contact/", landing: true }), context());
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.measurement).toEqual({
      country: "GB",
      statDay: "2026-11-24",
      expiresAt: retentionInstant("2026-11-24"),
      counterKey: countryCounterKey("GB"),
      ...guardFor("GB", "2026-11-24"),
    });
    expect(accepted.measurement.counterKey).toBe("cc#GB");
    expect(accepted.measurement.guardKey.startsWith("sg#GB#")).toBe(true);
    expect(JSON.stringify(accepted.measurement)).not.toContain(DEDUP);
    expect(accepted.measurement).not.toHaveProperty("pagePath");
    expect(accepted.measurement).not.toHaveProperty("visitorId");
    expect(accepted.measurement).not.toHaveProperty("sessionId");
    expect(accepted.measurement).not.toHaveProperty("consent");
    expect(JSON.stringify(accepted.measurement)).not.toContain("203.0.113.50");
  });

  it("uses the same country key for another page and stores ZZ when the country is missing", () => {
    const first = acceptAggregateMeasurement(measured({ pagePath: "/", landing: true }), context({ country: undefined }));
    const second = acceptAggregateMeasurement(measured({ pagePath: "/about", landing: false }), context({ country: undefined }));
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.measurement.country).toBe(UNKNOWN_COUNTRY);
    expect(first.measurement.counterKey).toBe("cc#ZZ");
    expect(second.measurement.counterKey).toBe(first.measurement.counterKey);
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
    expect(before.measurement.counterKey).toBe("cc#FR");
    expect(after.measurement.counterKey).toBe("cc#FR");
    expect(before.measurement.statDay).toBe("2026-07-15");
    expect(after.measurement.statDay).toBe("2026-07-16");
    expect(before.measurement.expiresAt).toBe(retentionInstant("2026-07-15"));
    expect(after.measurement.expiresAt).toBe(retentionInstant("2026-07-16"));
    expect(before.measurement.guardKey).toBe(after.measurement.guardKey);
    expect(before.measurement.guardExpiresAt).toBe(sessionGuardExpiry("2026-07-15"));
    expect(after.measurement.guardExpiresAt).toBe(sessionGuardExpiry("2026-07-16"));
    expect(before.measurement.statDay).not.toBe(after.measurement.statDay);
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

  it("rejects a missing or unsafe dedup key and keeps the raw value off the measurement", () => {
    expect(acceptAggregateMeasurement(measured({ pagePath: "/contact", landing: false, dedupKey: "" }), context())).toEqual({
      ok: false,
      reason: "invalid_dedup",
    });
    expect(
      acceptAggregateMeasurement(measured({ pagePath: "/contact", landing: false, dedupKey: "person@example.com" }), context()),
    ).toEqual({ ok: false, reason: "invalid_dedup" });
    const other = acceptAggregateMeasurement(
      measured({ pagePath: "/contact", landing: false, dedupKey: "00000000-0000-4000-8000-00000000000b" }),
      context(),
    );
    const same = acceptAggregateMeasurement(measured({ pagePath: "/about", landing: false }), context());
    expect(other.ok && same.ok).toBe(true);
    if (!other.ok || !same.ok) return;
    expect(other.measurement.guardKey).not.toBe(same.measurement.guardKey);
    expect(other.measurement.counterKey).toBe(same.measurement.counterKey);
    expect(JSON.stringify(other.measurement)).not.toContain("00000000-0000-4000-8000-00000000000b");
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

});
