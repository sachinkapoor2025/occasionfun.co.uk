/**
 * Identifier-free aggregate measurement.
 * The request body carries a page path, a landing flag, and a consent
 * record. The page path is checked and then discarded. The landing flag
 * is checked and then discarded. The consent record is checked and then
 * discarded. The stored counter is the London date and country only.
 * A browser tab sends an opaque dedup key. Only its hash is kept, and only
 * long enough to ignore another count for that country on that London day.
 * No AWS calls and no browser storage.
 */

import { createHash } from "node:crypto";
import { analyticsConsentGranted, normaliseIdentifier, normalisePagePath } from "./event-core";
import { addLondonDays, londonDate, londonMidnightUtc, retentionInstant } from "./dates";

export const UNKNOWN_COUNTRY = "ZZ";
export const AGGREGATE_METRICS = ["page_view"] as const;
export const COUNTRY_COUNTER_PREFIX = "cc";
export const SESSION_GUARD_PREFIX = "sg";
export const SESSION_GUARD_METRIC = "session_guard";

const COUNTRY_PATTERN = /^[A-Za-z]{2}$/;

const ALLOWED_BODY_KEYS = new Set(["pagePath", "landing", "consent", "dedupKey"]);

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
  | "invalid_consent"
  | "invalid_dedup";

export type AggregateServerContext = {
  country: unknown;
  now: Date;
};

export type AggregateMeasurement = {
  country: string;
  statDay: string;
  expiresAt: number;
  counterKey: string;
  guardKey: string;
  guardExpiresAt: number;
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

/**
 * One-way mark for a consenting browser tab. The raw value is not returned.
 * SHA-256 cannot be reversed to a visitor, name, or address.
 */
export function hashDedupKey(dedupKey: string): string {
  return createHash("sha256").update(dedupKey).digest("hex");
}

export function sessionGuardKey(country: string, dedupHash: string): string {
  if (!/^[A-Z]{2}$/.test(country) || !/^[a-f0-9]{64}$/.test(dedupHash)) {
    throw new Error("aggregate guard key part is not safe");
  }
  return `${SESSION_GUARD_PREFIX}#${country}#${dedupHash}`;
}

/**
 * The guard is only needed for the London day named in the table key.
 * It expires at the next London midnight. DynamoDB deletes it after that
 * time; a later London day is a different table key.
 */
export function sessionGuardExpiry(statDay: string): number {
  return Math.floor(londonMidnightUtc(addLondonDays(statDay, 1)).getTime() / 1000);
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
  const dedupKey = normaliseIdentifier(record.dedupKey);
  if (!dedupKey) return { ok: false, reason: "invalid_dedup" };

  const country = normaliseCountryCode(context.country);
  if (!country.ok) return country;

  const statDay = londonDate(context.now);
  const dedupHash = hashDedupKey(dedupKey);
  return {
    ok: true,
    measurement: {
      country: country.country,
      statDay,
      expiresAt: retentionInstant(statDay),
      counterKey: countryCounterKey(country.country),
      guardKey: sessionGuardKey(country.country, dedupHash),
      guardExpiresAt: sessionGuardExpiry(statDay),
    },
  };
}
