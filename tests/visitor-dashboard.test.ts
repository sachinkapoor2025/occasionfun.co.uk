import { describe, expect, it } from "vitest";
import { sanitiseEvent } from "@/lib/analytics/event-core";
import {
  UNKNOWN_COUNTRY,
  bucketSource,
  containsHiddenAnalyticsField,
  countryPosition,
  deviceRows,
  filterCountries,
  londonMonthRange,
  pageVisitorLabel,
  pagesPerVisitor,
  periodComparison,
  presentCountries,
  previousEquivalentRange,
  trafficBuckets,
  trafficShares,
  type SourceCounts,
} from "@/lib/analytics/visitor-dashboard";

const NOW = new Date("2026-11-24T12:00:00.000Z");
const SOURCES: SourceCounts = {
  direct: 2,
  internal: 4,
  search: 3,
  social: 1,
  referral: 5,
  campaign: 6,
};

describe("visitor dashboard model", () => {
  it("keeps internal and campaign separate from other", () => {
    expect(trafficBuckets(SOURCES)).toEqual({
      direct: 2,
      search: 3,
      social: 1,
      referral: 5,
      campaign: 6,
      internal: 4,
      other: 0,
    });
    expect(bucketSource("internal")).toBe("internal");
    expect(bucketSource("campaign")).toBe("campaign");
    const shares = trafficShares(SOURCES);
    expect(shares.total).toBe(21);
    expect(shares.externalTotal).toBe(17);
    expect(shares.rows.find((row) => row.id === "internal")).toMatchObject({ count: 4, share: 19, externalShare: null });
    expect(shares.rows.find((row) => row.id === "search")).toMatchObject({ count: 3, share: 14.3, externalShare: 17.6 });
    expect(shares.rows.find((row) => row.id === "other")?.count).toBe(0);
  });

  it("does not turn a missing page visitor count into a displayed zero", () => {
    expect(pageVisitorLabel(4, 0)).toBe("Not available");
    expect(pageVisitorLabel(4, 2)).toBe("2");
  });

  it("labels an unknown device and keeps the stored categories", () => {
    const rows = deviceRows({ desktop: 2, mobile: 0, tablet: 1, other: 3 });
    expect(rows.map((row) => row.label)).toEqual(["Desktop", "Mobile", "Tablet", "Unknown"]);
    expect(rows.find((row) => row.id === "other")?.count).toBe(3);
  });

  it("calculates pages per visitor only when both totals are complete", () => {
    expect(pagesPerVisitor(5, 2)).toBe(2.5);
    expect(pagesPerVisitor(null, 2)).toBeNull();
    expect(pagesPerVisitor(5, 0)).toBeNull();
  });

  it("compares an earlier period only when both totals exist and omits a percentage from zero", () => {
    expect(periodComparison(8, 4)).toEqual({ difference: 4, percent: 100 });
    expect(periodComparison(3, 0)).toEqual({ difference: 3, percent: null });
    expect(periodComparison(3, null)).toBeNull();
  });

  it("uses London calendar dates for the previous range and this month", () => {
    expect(previousEquivalentRange("2026-10-26", "2026-11-01", NOW)).toEqual({
      start: "2026-10-19",
      end: "2026-10-25",
    });
    expect(previousEquivalentRange("2026-08-27", "2026-11-24", NOW)).toBeNull();
    expect(londonMonthRange(NOW)).toEqual({ start: "2026-11-01", end: "2026-11-24" });
  });

  it("keeps an empty country set empty", () => {
    const presented = presentCountries([], { visits: 0, pageViews: 0 });
    expect(presented.identified).toEqual([]);
    expect(presented.others).toBeNull();
    expect(presented.unknown).toEqual({ visits: 0, pageViews: 0 });
  });

  it("does not plot the unknown country bucket", () => {
    const presented = presentCountries(
      [
        { country: UNKNOWN_COUNTRY, visits: 4, pageViews: 9 },
        { country: "GB", visits: 3, pageViews: 5 },
        { country: "US", visits: 1, pageViews: 1 },
      ],
      { visits: 0, pageViews: 0 },
    );
    expect(presented.unknown).toEqual({ visits: 4, pageViews: 9 });
    expect(presented.identified.map((item) => item.country)).toEqual(["GB", "US"]);
    expect(presented.identified[0]?.share).toBe(75);
    expect(countryPosition(UNKNOWN_COUNTRY)).toBeNull();
    expect(countryPosition("GB")).toEqual({ latitude: 54, longitude: -2 });
  });

  it("groups smaller countries and can filter to one stored country", () => {
    const presented = presentCountries(
      [
        { country: "GB", visits: 10, pageViews: 12 },
        { country: "US", visits: 8, pageViews: 8 },
        { country: "FR", visits: 4, pageViews: 4 },
        { country: "DE", visits: 3, pageViews: 3 },
        { country: "IE", visits: 2, pageViews: 2 },
        { country: "IN", visits: 1, pageViews: 1 },
      ],
      { visits: 7, pageViews: 9 },
      5,
    );
    expect(presented.identified.map((item) => item.country)).toEqual(["GB", "US", "FR", "DE", "IE"]);
    expect(presented.others).toMatchObject({ visits: 8, pageViews: 10 });
    const filtered = filterCountries(presented, "GB");
    expect(filtered.identified.map((item) => item.country)).toEqual(["GB"]);
    expect(filtered.others).toBeNull();
    expect(filtered.identified[0]?.share).toBe(presented.identified[0]?.share);
  });

  it("rejects a hidden address or identifier field", () => {
    expect(containsHiddenAnalyticsField({ ip: "203.0.113.10" })).toBe(true);
    expect(containsHiddenAnalyticsField({ sourceIp: "203.0.113.10" })).toBe(true);
    expect(containsHiddenAnalyticsField({ visitorId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" })).toBe(true);
    expect(containsHiddenAnalyticsField({ pageViews: 1 })).toBe(false);
  });

  it("does not accept an analytics event for essential-only consent or a raw address", () => {
    const essential = sanitiseEvent(
      {
        visitorId: "11111111-1111-4111-8111-111111111111",
        sessionId: "22222222-2222-4222-8222-222222222222",
        eventId: "33333333-3333-4333-8333-333333333333",
        occurredAt: "2026-11-24T11:00:00.000Z",
        pagePath: "/contact",
        source: "direct",
        referrerHost: "direct",
        deviceCategory: "desktop",
        browserCategory: "chrome",
        consent: {
          version: 1,
          value: "essential",
          categories: { essential: true, analytics: false },
          updatedAt: "2026-11-24T10:00:00.000Z",
        },
      },
      NOW,
    );
    expect(essential).toEqual({ ok: false, reason: "invalid_consent" });

    const granted = sanitiseEvent(
      {
        visitorId: "11111111-1111-4111-8111-111111111111",
        sessionId: "22222222-2222-4222-8222-222222222222",
        eventId: "33333333-3333-4333-8333-333333333333",
        occurredAt: "2026-11-24T11:00:00.000Z",
        pagePath: "/contact",
        source: "search",
        referrerHost: "www.google.com",
        deviceCategory: "other",
        browserCategory: "other",
        consent: {
          version: 1,
          value: "all",
          categories: { essential: true, analytics: true },
          updatedAt: "2026-11-24T10:00:00.000Z",
        },
      },
      NOW,
    );
    expect(granted.ok).toBe(true);
    if (!granted.ok) return;
    expect(granted.event).not.toHaveProperty("ip");
    expect(JSON.stringify(granted.event)).not.toContain("203.0.113");
  });
});
