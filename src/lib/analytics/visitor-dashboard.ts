/**
 * Presentation model for the Visitors & Activity dashboard.
 * Inputs are already aggregated counts. This module does not read storage,
 * does not invent missing countries, and does not calculate a percentage
 * from an incomplete earlier period.
 */

import { addLondonDays, londonDate, validateReportRange } from "./dates";
import { DEVICE_VALUES, SOURCE_VALUES, type DeviceCategory, type TrafficSource } from "./event-core";

export const TRAFFIC_BUCKETS = ["direct", "search", "social", "referral", "campaign", "internal", "other"] as const;
export type TrafficBucket = (typeof TRAFFIC_BUCKETS)[number];

export const TRAFFIC_BUCKET_LABEL: Record<TrafficBucket, string> = {
  direct: "Direct",
  search: "Organic search",
  social: "Social",
  referral: "Referral",
  campaign: "Campaign",
  internal: "Internal",
  other: "Other / unknown",
};

export const DEVICE_LABEL: Record<DeviceCategory, string> = {
  desktop: "Desktop",
  mobile: "Mobile",
  tablet: "Tablet",
  other: "Unknown",
};

const COUNTRY_CODE = /^[A-Z]{2}$/;
export const UNKNOWN_COUNTRY = "ZZ";

export type SourceCounts = Record<TrafficSource, number>;
export type DeviceCounts = Record<DeviceCategory, number>;

export type DailyVisitors = { date: string; visitors: number };
export type DailyPageViews = { date: string; pageViews: number };
export type TrendPoint = { date: string; visitors: number; pageViews: number };

export type Comparison = {
  difference: number;
  percent: number | null;
};

export type CountryInput = {
  country: string;
  visits: number;
  pageViews: number;
};

export type CountrySlice = {
  country: string;
  name: string;
  visits: number;
  pageViews: number;
  share: number | null;
};

export type CountryPresentation = {
  identified: CountrySlice[];
  others: { visits: number; pageViews: number; share: number | null } | null;
  unknown: { visits: number; pageViews: number };
  identifiedVisitors: number;
};

const POSITIONS: Record<string, { latitude: number; longitude: number }> = {
  AE: { latitude: 24, longitude: 54 },
  AR: { latitude: -34, longitude: -64 },
  AT: { latitude: 47.5, longitude: 14.5 },
  AU: { latitude: -25, longitude: 134 },
  BD: { latitude: 24, longitude: 90 },
  BE: { latitude: 50.5, longitude: 4.5 },
  BR: { latitude: -10, longitude: -55 },
  CA: { latitude: 56, longitude: -96 },
  CH: { latitude: 47, longitude: 8 },
  CN: { latitude: 35, longitude: 103 },
  DE: { latitude: 51, longitude: 10 },
  DK: { latitude: 56, longitude: 10 },
  EG: { latitude: 27, longitude: 30 },
  ES: { latitude: 40, longitude: -4 },
  FI: { latitude: 64, longitude: 26 },
  FR: { latitude: 47, longitude: 2 },
  GB: { latitude: 54, longitude: -2 },
  GH: { latitude: 8, longitude: -1 },
  GR: { latitude: 39, longitude: 22 },
  HK: { latitude: 22.3, longitude: 114.2 },
  ID: { latitude: -2, longitude: 118 },
  IE: { latitude: 53, longitude: -8 },
  IN: { latitude: 22, longitude: 79 },
  IT: { latitude: 43, longitude: 12 },
  JP: { latitude: 36, longitude: 138 },
  KE: { latitude: 0, longitude: 38 },
  KR: { latitude: 36, longitude: 128 },
  LK: { latitude: 7, longitude: 81 },
  MX: { latitude: 23, longitude: -102 },
  MY: { latitude: 4, longitude: 102 },
  NG: { latitude: 9, longitude: 8 },
  NL: { latitude: 52.2, longitude: 5.3 },
  NO: { latitude: 64, longitude: 10 },
  NZ: { latitude: -41, longitude: 174 },
  PH: { latitude: 13, longitude: 122 },
  PK: { latitude: 30, longitude: 70 },
  PL: { latitude: 52, longitude: 19 },
  PT: { latitude: 39.5, longitude: -8 },
  SA: { latitude: 24, longitude: 45 },
  SE: { latitude: 62, longitude: 15 },
  SG: { latitude: 1.3, longitude: 103.8 },
  TH: { latitude: 15, longitude: 101 },
  TR: { latitude: 39, longitude: 35 },
  US: { latitude: 39, longitude: -98 },
  VN: { latitude: 16, longitude: 108 },
  ZA: { latitude: -29, longitude: 25 },
};

export function bucketSource(source: TrafficSource): TrafficBucket {
  if (
    source === "direct" ||
    source === "search" ||
    source === "social" ||
    source === "referral" ||
    source === "campaign" ||
    source === "internal"
  ) {
    return source;
  }
  return "other";
}

export function trafficBuckets(counts: SourceCounts): Record<TrafficBucket, number> {
  const buckets: Record<TrafficBucket, number> = {
    direct: 0,
    search: 0,
    social: 0,
    referral: 0,
    campaign: 0,
    internal: 0,
    other: 0,
  };
  for (const source of SOURCE_VALUES) buckets[bucketSource(source)] += counts[source];
  return buckets;
}

export type TrafficShare = {
  id: TrafficBucket;
  label: string;
  count: number;
  share: number | null;
  externalShare: number | null;
};

/** Shares use stored source counts. Internal stays out of the external denominator. */
export function trafficShares(counts: SourceCounts): { rows: TrafficShare[]; total: number; externalTotal: number } {
  const buckets = trafficBuckets(counts);
  const total = TRAFFIC_BUCKETS.reduce((sum, id) => sum + buckets[id], 0);
  const externalTotal = total - buckets.internal;
  return {
    total,
    externalTotal,
    rows: TRAFFIC_BUCKETS.map((id) => ({
      id,
      label: TRAFFIC_BUCKET_LABEL[id],
      count: buckets[id],
      share: shareOf(buckets[id], total),
      externalShare: id === "internal" ? null : shareOf(buckets[id], externalTotal),
    })),
  };
}

export function pageVisitorLabel(pageViews: number, visitors: number): "Not available" | string {
  if (pageViews > 0 && visitors <= 0) return "Not available";
  return String(visitors);
}

function shareOf(part: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.round((part / total) * 1000) / 10;
}

export function pagesPerVisitor(pageViews: number | null, visitors: number | null): number | null {
  if (pageViews === null || visitors === null || visitors <= 0) return null;
  return Math.round((pageViews / visitors) * 10) / 10;
}

export function periodComparison(current: number | null, previous: number | null): Comparison | null {
  if (current === null || previous === null) return null;
  const difference = current - previous;
  if (previous <= 0) return { difference, percent: null };
  return { difference, percent: Math.round((difference / previous) * 1000) / 10 };
}

export function previousEquivalentRange(
  start: string,
  end: string,
  now: Date,
): { start: string; end: string } | null {
  const current = validateReportRange(start, end, now);
  if (!current.ok) return null;
  const previousEnd = addLondonDays(current.start, -1);
  const previousStart = addLondonDays(previousEnd, -(current.dates.length - 1));
  const previous = validateReportRange(previousStart, previousEnd, now);
  return previous.ok ? { start: previous.start, end: previous.end } : null;
}

export function londonMonthRange(now: Date): { start: string; end: string } | null {
  const end = londonDate(now);
  const start = `${end.slice(0, 8)}01`;
  const range = validateReportRange(start, end, now);
  return range.ok ? { start: range.start, end: range.end } : null;
}

export function alignTrend(
  dates: readonly string[],
  visitors: readonly DailyVisitors[] | undefined,
  pageViews: readonly DailyPageViews[] | undefined,
): TrendPoint[] | null {
  if (!visitors || !pageViews) return null;
  const visitorCounts = new Map(visitors.map((item) => [item.date, item.visitors]));
  const viewCounts = new Map(pageViews.map((item) => [item.date, item.pageViews]));
  if (dates.some((date) => !visitorCounts.has(date) || !viewCounts.has(date))) return null;
  return dates.map((date) => ({
    date,
    visitors: visitorCounts.get(date) ?? 0,
    pageViews: viewCounts.get(date) ?? 0,
  }));
}

export function countryName(code: string): string {
  if (code === UNKNOWN_COUNTRY) return "Unknown country";
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function countryPosition(code: string): { latitude: number; longitude: number } | null {
  return POSITIONS[code] ?? null;
}

export function presentCountries(
  countries: readonly CountryInput[],
  overflow: { visits: number; pageViews: number },
  limit = 5,
): CountryPresentation {
  const unknown = { visits: 0, pageViews: 0 };
  const identified: CountryInput[] = [];
  for (const item of countries) {
    if (!COUNTRY_CODE.test(item.country) || item.country === UNKNOWN_COUNTRY) {
      unknown.visits += item.visits;
      unknown.pageViews += item.pageViews;
      continue;
    }
    identified.push(item);
  }
  identified.sort((left, right) => {
    if (right.visits !== left.visits) return right.visits - left.visits;
    if (right.pageViews !== left.pageViews) return right.pageViews - left.pageViews;
    return left.country < right.country ? -1 : 1;
  });
  const head = identified.slice(0, limit);
  const tail = identified.slice(limit);
  const othersVisits = tail.reduce((sum, item) => sum + item.visits, 0) + overflow.visits;
  const othersPageViews = tail.reduce((sum, item) => sum + item.pageViews, 0) + overflow.pageViews;
  const identifiedVisitors = identified.reduce((sum, item) => sum + item.visits, 0) + overflow.visits;
  const shareOf = (visits: number) =>
    identifiedVisitors > 0 ? Math.round((visits / identifiedVisitors) * 1000) / 10 : null;
  return {
    identified: head.map((item) => ({
      country: item.country,
      name: countryName(item.country),
      visits: item.visits,
      pageViews: item.pageViews,
      share: shareOf(item.visits),
    })),
    others:
      othersVisits > 0 || othersPageViews > 0
        ? { visits: othersVisits, pageViews: othersPageViews, share: shareOf(othersVisits) }
        : null,
    unknown,
    identifiedVisitors,
  };
}

export function filterCountries(presentation: CountryPresentation, selected: string | null): CountryPresentation {
  if (!selected) return presentation;
  return {
    ...presentation,
    identified: presentation.identified.filter((item) => item.country === selected),
    others: selected === "others" ? presentation.others : null,
  };
}

export function mapPoint(longitude: number, latitude: number, width: number, height: number): { x: number; y: number } {
  return {
    x: ((longitude + 180) / 360) * width,
    y: ((90 - latitude) / 180) * height,
  };
}

export function deviceRows(counts: DeviceCounts): Array<{ id: DeviceCategory; label: string; count: number }> {
  return DEVICE_VALUES.map((id) => ({ id, label: DEVICE_LABEL[id], count: counts[id] }));
}

export function containsHiddenAnalyticsField(value: unknown): boolean {
  const hidden = ["visitorid", "sessionid", "eventid", "ip", "sourceip", "useragent", "payloadhash"];
  if (!value || typeof value !== "object") return false;
  return Object.keys(value as object).some((key) => hidden.includes(key.toLowerCase()));
}
