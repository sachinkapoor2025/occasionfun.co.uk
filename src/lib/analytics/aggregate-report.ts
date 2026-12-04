/**
 * Country page-view totals for a London date range.
 * Callers supply counter rows. This module does not call AWS.
 * Each row is one date and one country. There are no visitor identifiers.
 */

import { UNKNOWN_COUNTRY, normaliseCountryCode } from "./aggregate";
import { countryDisplayName } from "./country-names";
import { isRetentionPartial, validateReportRange } from "./dates";

export type AggregateCounterRow = {
  statDay: string;
  country: string;
  count: number;
  expiresAt: number;
};

export type CountryTotal = {
  country: string;
  name: string;
  pageViews: number;
  visits: number;
  percentage: number;
  unknown: boolean;
};

export type AggregateStatistics = {
  status: "ok";
  dates: string[];
  partialDates: string[];
  daily: Array<{ date: string; pageViews: number; partial: boolean }>;
  pageViews: number;
  countries: CountryTotal[];
  countriesOther: { pageViews: number; visits: number };
};

export type AggregateReportResult =
  | AggregateStatistics
  | { status: "invalid_range"; reason: "invalid_date" | "inverted" | "outside_window" | "too_long" };

export function shareOfTotal(count: number, total: number): number {
  if (total <= 0 || count <= 0) return 0;
  return Math.round((count / total) * 1000) / 10;
}

export function aggregateStatistics(
  start: string,
  end: string,
  now: Date,
  rows: readonly AggregateCounterRow[],
): AggregateReportResult {
  const range = validateReportRange(start, end, now);
  if (!range.ok) return { status: "invalid_range", reason: range.reason };

  const nowSeconds = Math.floor(now.getTime() / 1000);
  const selected = new Set(range.dates);
  const partial = new Set<string>();
  const dailyPageViews = new Map<string, number>();
  const countries = new Map<string, number>();
  let pageViews = 0;

  for (const day of range.dates) {
    if (isRetentionPartial(day, now)) partial.add(day);
  }

  for (const row of rows) {
    if (!selected.has(row.statDay)) continue;
    if (!Number.isSafeInteger(row.count) || row.count <= 0) continue;
    if (!Number.isSafeInteger(row.expiresAt)) continue;
    const country = normaliseCountryCode(row.country);
    if (!country.ok || country.country !== row.country) continue;
    if (row.expiresAt <= nowSeconds) {
      partial.add(row.statDay);
      continue;
    }
    pageViews += row.count;
    dailyPageViews.set(row.statDay, (dailyPageViews.get(row.statDay) ?? 0) + row.count);
    countries.set(country.country, (countries.get(country.country) ?? 0) + row.count);
  }

  const partialDates = range.dates.filter((day) => partial.has(day));
  return {
    status: "ok",
    dates: range.dates,
    partialDates,
    daily: range.dates.map((date) => ({
      date,
      pageViews: dailyPageViews.get(date) ?? 0,
      partial: partial.has(date),
    })),
    pageViews,
    countries: rankCountries(countries, pageViews),
    countriesOther: { pageViews: 0, visits: 0 },
  };
}

function rankCountries(counts: Map<string, number>, total: number): CountryTotal[] {
  return [...counts.entries()]
    .sort((left, right) => {
      if (right[1] !== left[1]) return right[1] - left[1];
      if (left[0] < right[0]) return -1;
      if (left[0] > right[0]) return 1;
      return 0;
    })
    .map(([country, pageViews]) => ({
      country,
      name: countryDisplayName(country),
      pageViews,
      visits: 0,
      percentage: shareOfTotal(pageViews, total),
      unknown: country === UNKNOWN_COUNTRY,
    }));
}
