import { describe, expect, it } from "vitest";

import { TOP_LIST_LIMIT } from "@/lib/analytics/report";
import {
  aggregateStatistics,
  type AggregateCounterRow,
} from "@/lib/analytics/aggregate-report";
import { retentionInstant } from "@/lib/analytics/dates";

const NOW = new Date("2026-11-24T12:00:00.000Z");
const LIVE = 2_000_000_000;

function row(overrides: Partial<AggregateCounterRow> = {}): AggregateCounterRow {
  return {
    statDay: "2026-11-24",
    metric: "page_view",
    country: "GB",
    pagePath: "/contact",
    source: "search",
    deviceCategory: "mobile",
    browserCategory: "safari",
    count: 1,
    expiresAt: LIVE,
    ...overrides,
  };
}

describe("aggregate statistics", () => {
  it("sums page views, visits, countries, pages, sources, devices, and browsers", () => {
    const report = aggregateStatistics("2026-11-23", "2026-11-24", NOW, [
      row({ count: 2 }),
      row({ metric: "visit", count: 1 }),
      row({
        country: "FR",
        pagePath: "/about",
        source: "direct",
        deviceCategory: "desktop",
        browserCategory: "firefox",
      }),
      row({
        country: "DE",
        pagePath: "/about",
        source: "direct",
        deviceCategory: "desktop",
        browserCategory: "chrome",
        count: 2,
      }),
      row({ metric: "visit", country: "DE", count: 3, pagePath: "/about", source: "direct" }),
      row({ statDay: "2026-11-23", country: "US", source: "social", count: 4, pagePath: "/privacy" }),
      row({ count: 9, expiresAt: 1 }),
      row({ statDay: "2026-11-22", count: 8 }),
      row({ pagePath: "/admin", count: 7 }),
      row({ country: "England", count: 6 }),
      row({ count: 0 }),
    ]);
    expect(report.status).toBe("ok");
    if (report.status !== "ok") return;
    expect(report.pageViews).toBe(9);
    expect(report.visits).toBe(4);
    expect(report.dates).toEqual(["2026-11-23", "2026-11-24"]);
    expect(report.partialDates).toEqual(["2026-11-24"]);
    expect(report.daily).toEqual([
      { date: "2026-11-23", pageViews: 4, visits: 0, partial: false },
      { date: "2026-11-24", pageViews: 5, visits: 4, partial: true },
    ]);
    expect(report.countries).toEqual([
      { country: "US", pageViews: 4, visits: 0 },
      { country: "DE", pageViews: 2, visits: 3 },
      { country: "GB", pageViews: 2, visits: 1 },
      { country: "FR", pageViews: 1, visits: 0 },
    ]);
    expect(report.countriesOther).toEqual({ pageViews: 0, visits: 0 });
    expect(report.paths).toEqual([
      { name: "/privacy", count: 4 },
      { name: "/about", count: 3 },
      { name: "/contact", count: 2 },
    ]);
    expect(report.pathsOther).toBe(0);
    expect(report.sources).toEqual({
      direct: 3,
      internal: 0,
      search: 2,
      social: 4,
      referral: 0,
      campaign: 0,
    });
    expect(report.devices).toEqual({ desktop: 3, mobile: 6, tablet: 0, other: 0 });
    expect(report.browsers).toEqual({ chrome: 2, safari: 6, firefox: 1, edge: 0, other: 0 });
    expect(JSON.stringify(report)).not.toContain("visitor");
    expect(JSON.stringify(report)).not.toContain("journey");
  });

  it("sorts equal country totals by country code and keeps the overflow in other", () => {
    const rows = Array.from({ length: TOP_LIST_LIMIT + 1 }, (_, index) => {
      const first = String.fromCharCode(65 + Math.floor(index / 26));
      const second = String.fromCharCode(65 + (index % 26));
      return row({
        country: `${first}${second}`,
        metric: index === TOP_LIST_LIMIT ? "visit" : "page_view",
        count: index === TOP_LIST_LIMIT ? 4 : 1,
      });
    });
    const report = aggregateStatistics("2026-11-24", "2026-11-24", NOW, rows);
    expect(report.status).toBe("ok");
    if (report.status !== "ok") return;
    expect(report.countries).toHaveLength(TOP_LIST_LIMIT);
    expect(report.countries[0]).toEqual({ country: "AA", pageViews: 1, visits: 0 });
    expect(report.countries[TOP_LIST_LIMIT - 1]).toEqual({ country: "BX", pageViews: 1, visits: 0 });
    expect(report.countriesOther).toEqual({ pageViews: 0, visits: 4 });
    expect(report.pageViews).toBe(TOP_LIST_LIMIT);
    expect(report.visits).toBe(4);
  });

  it("marks a day partial at the retention boundary and drops a counter that has expired", () => {
    const boundary = new Date("2027-01-22T23:00:00.000Z");
    const expiresAt = retentionInstant("2026-10-25");
    expect(expiresAt).toBe(Math.floor(boundary.getTime() / 1000));
    const report = aggregateStatistics("2026-10-25", "2026-10-25", boundary, [
      row({ statDay: "2026-10-25", count: 5, expiresAt }),
      row({ statDay: "2026-10-25", metric: "visit", count: 2, expiresAt: expiresAt + 1 }),
    ]);
    expect(report.status).toBe("ok");
    if (report.status !== "ok") return;
    expect(report.partialDates).toEqual(["2026-10-25"]);
    expect(report.pageViews).toBe(0);
    expect(report.visits).toBe(2);
    expect(report.daily).toEqual([
      { date: "2026-10-25", pageViews: 0, visits: 2, partial: true },
    ]);
  });

  it("accepts the full 90-day London window and rejects a range outside it", () => {
    const full = aggregateStatistics("2026-08-27", "2026-11-24", NOW, [
      row({ statDay: "2026-08-27", count: 1, pagePath: "/" }),
      row({ statDay: "2026-11-24", count: 2 }),
    ]);
    expect(full.status).toBe("ok");
    if (full.status !== "ok") return;
    expect(full.dates).toHaveLength(90);
    expect(full.dates[0]).toBe("2026-08-27");
    expect(full.dates[89]).toBe("2026-11-24");
    expect(full.pageViews).toBe(3);
    expect(full.daily[0]).toEqual({ date: "2026-08-27", pageViews: 1, visits: 0, partial: false });
    expect(full.daily[89]).toEqual({ date: "2026-11-24", pageViews: 2, visits: 0, partial: false });

    expect(aggregateStatistics("2026-08-26", "2026-11-24", NOW, [])).toEqual({
      status: "invalid_range",
      reason: "outside_window",
    });
    expect(aggregateStatistics("2026-11-24", "2026-11-25", NOW, [])).toEqual({
      status: "invalid_range",
      reason: "outside_window",
    });
    expect(aggregateStatistics("2026-11-24", "2026-11-01", NOW, [])).toEqual({
      status: "invalid_range",
      reason: "inverted",
    });
    expect(aggregateStatistics("2026-02-31", "2026-11-24", NOW, [])).toEqual({
      status: "invalid_range",
      reason: "invalid_date",
    });
  });

  it("does not copy an identifier that was attached to a counter row", () => {
    const tagged = { ...row(), visitorId: "11111111-1111-4111-8111-111111111111", sessionId: "session" };
    const report = aggregateStatistics("2026-11-24", "2026-11-24", NOW, [tagged]);
    expect(report.status).toBe("ok");
    if (report.status !== "ok") return;
    expect(report.pageViews).toBe(1);
    expect(JSON.stringify(report)).not.toContain("11111111");
    expect(JSON.stringify(report)).not.toContain("session");
  });
});
