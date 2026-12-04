/**
 * Identifier-free aggregate measurement.
 * The request body carries a page path, a landing flag, and a consent
 * record. The page path is checked and then discarded. The landing flag
 * is checked and then discarded. The consent record is checked and then
 * discarded. The stored counter is the London date and country only.
 * No AWS calls and no browser storage.
 */

import { analyticsConsentGranted, normalisePagePath } from "./event-core";
import { londonDate, retentionInstant } from "./dates";

export const UNKNOWN_COUNTRY = "ZZ";
export const AGGREGATE_METRICS = ["page_view"] as const;
export const COUNTRY_COUNTER_PREFIX = "cc";

const COUNTRY_PATTERN = /^[A-Za-z]{2}$/;

const ALLOWED_BODY_KEYS = new Set(["pagePath", "landing", "consent"]);

const FORBIDDEN_KEYS = new Set([
  "visitorid",
  "sessionid",
  "eventid",
  "ip",
  "ipaddress",
  "clientip",
  "country",
  "email",
  "emailaddress",
  "fingerprint",
  "devicefingerprint",
  "useragent",
  "ua",
  "referrer",
  "referrerhost",
  "latitude",
  "longitude",
  "lat",
  "lng",
  "location",
  "geo",
  "city",
  "phone",
  "address",
  "postalcode",
  "postcode",
]);

export type AggregateMetric = (typeof AGGREGATE_METRICS)[number];

export type AggregateRejectReason =
  | "invalid_body"
  | "forbidden_field"
  | "unsupported_field"
  | "invalid_path"
  | "invalid_landing"
  | "invalid_country"
  | "invalid_consent";

export type AggregateServerContext = {
  country: unknown;
  now: Date;
};

export type AggregateMeasurement = {
  country: string;
  statDay: string;
  expiresAt: number;
  counterKey: string;
};

export type AggregateAcceptance =
  | { ok: true; measurement: AggregateMeasurement }
  | { ok: false; reason: AggregateRejectReason };

export type CountryCodeResult =
  | { ok: true; country: string }
  | { ok: false; reason: "invalid_country" };

/**
 * Absent country becomes ZZ. Any other value must be two letters.
 * Two letters are stored in uppercase. ZZ is the unknown bucket.
 */
export function normaliseCountryCode(value: unknown): CountryCodeResult {
  if (value === undefined || value === null || value === "") {
    return { ok: true, country: UNKNOWN_COUNTRY };
  }
  if (typeof value !== "string" || !COUNTRY_PATTERN.test(value)) {
    return { ok: false, reason: "invalid_country" };
  }
  return { ok: true, country: value.toUpperCase() };
}

export function countryCounterKey(country: string): string {
  if (!/^[A-Z]{2}$/.test(country)) {
    throw new Error("aggregate counter key part is not safe");
  }
  return `${COUNTRY_COUNTER_PREFIX}#${country}`;
}

export function acceptAggregateMeasurement(
  body: unknown,
  context: AggregateServerContext,
): AggregateAcceptance {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, reason: "invalid_body" };
  }
  const record = body as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const normalised = key.toLowerCase();
    if (FORBIDDEN_KEYS.has(normalised)) return { ok: false, reason: "forbidden_field" };
    if (!ALLOWED_BODY_KEYS.has(key)) return { ok: false, reason: "unsupported_field" };
  }

  const pagePath = normalisePagePath(record.pagePath);
  if (!pagePath || pagePath.includes("#")) return { ok: false, reason: "invalid_path" };
  if (typeof record.landing !== "boolean") return { ok: false, reason: "invalid_landing" };
  if (!analyticsConsentGranted(record.consent, context.now)) return { ok: false, reason: "invalid_consent" };

  const country = normaliseCountryCode(context.country);
  if (!country.ok) return country;

  const statDay = londonDate(context.now);
  return {
    ok: true,
    measurement: {
      country: country.country,
      statDay,
      expiresAt: retentionInstant(statDay),
      counterKey: countryCounterKey(country.country),
    },
  };
}
