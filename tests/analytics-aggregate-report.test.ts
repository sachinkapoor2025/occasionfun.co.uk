import { describe, expect, it } from "vitest";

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
    country: "GB",
    count: 1,
    expiresAt: LIVE,
    ...overrides,
  };
}

describe("aggregate statistics", () => {
  it("sums page views by country and date", () => {
    const report = aggregateStatistics("2026-11-23", "2026-11-24", NOW, [
      row({ count: 2 }),
      row({ country: "FR", count: 1 }),
      row({ country: "DE", count: 2 }),
      row({ statDay: "2026-11-23", country: "US", count: 4 }),
      row({ country: "ZZ", count: 1 }),
      row({ count: 9, expiresAt: 1 }),
      row({ statDay: "2026-11-22", count: 8 }),
      row({ country: "England", count: 6 }),
      row({ count: 0 }),
    ]);
    expect(report.status).toBe("ok");
    if (report.status !== "ok") return;
    expect(report.pageViews).toBe(10);
    expect(report.dates).toEqual(["2026-11-23", "2026-11-24"]);
    expect(report.partialDates).toEqual(["2026-11-24"]);
    expect(report.daily).toEqual([
      { date: "2026-11-23", pageViews: 4, partial: false },
      { date: "2026-11-24", pageViews: 6, partial: true },
    ]);
    expect(report.countries).toEqual([
      { country: "US", name: "United States", pageViews: 4, visits: 0, percentage: 40, unknown: false },
      { country: "DE", name: "Germany", pageViews: 2, visits: 0, percentage: 20, unknown: false },
      { country: "GB", name: "United Kingdom", pageViews: 2, visits: 0, percentage: 20, unknown: false },
      { country: "FR", name: "France", pageViews: 1, visits: 0, percentage: 10, unknown: false },
      { country: "ZZ", name: "Unknown", pageViews: 1, visits: 0, percentage: 10, unknown: true },
    ]);
    expect(JSON.stringify(report)).not.toContain("visitor");
    expect(JSON.stringify(report)).not.toContain("203.0.113");
  });

  it("sorts equal country totals by country code", () => {
    const report = aggregateStatistics("2026-11-24", "2026-11-24", NOW, [
      row({ country: "FR", count: 2 }),
      row({ country: "DE", count: 2 }),
      row({ country: "GB", count: 2 }),
    ]);
    expect(report.status).toBe("ok");
    if (report.status !== "ok") return;
    expect(report.countries.map((country) => country.country)).toEqual(["DE", "FR", "GB"]);
    expect(report.pageViews).toBe(6);
  });

  it("marks a day partial at the retention boundary and drops a counter that has expired", () => {
    const boundary = new Date("2027-01-22T23:00:00.000Z");
    const expiresAt = retentionInstant("2026-10-25");
    expect(expiresAt).toBe(Math.floor(boundary.getTime() / 1000));
    const report = aggregateStatistics("2026-10-25", "2026-10-25", boundary, [
      row({ statDay: "2026-10-25", count: 5, expiresAt }),
      row({ statDay: "2026-10-25", country: "FR", count: 2, expiresAt: expiresAt + 1 }),
    ]);
    expect(report.status).toBe("ok");
    if (report.status !== "ok") return;
    expect(report.partialDates).toEqual(["2026-10-25"]);
    expect(report.pageViews).toBe(2);
    expect(report.daily).toEqual([{ date: "2026-10-25", pageViews: 2, partial: true }]);
  });

  it("accepts the full 90-day London window and rejects a range outside it", () => {
    const full = aggregateStatistics("2026-08-27", "2026-11-24", NOW, [
      row({ statDay: "2026-08-27", count: 1 }),
      row({ statDay: "2026-11-24", count: 2 }),
    ]);
    expect(full.status).toBe("ok");
    if (full.status !== "ok") return;
    expect(full.dates).toHaveLength(90);
    expect(full.dates[0]).toBe("2026-08-27");
    expect(full.dates[89]).toBe("2026-11-24");
    expect(full.pageViews).toBe(3);
    expect(full.daily[0]).toEqual({ date: "2026-08-27", pageViews: 1, partial: false });
    expect(full.daily[89]).toEqual({ date: "2026-11-24", pageViews: 2, partial: false });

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
