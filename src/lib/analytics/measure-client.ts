/**
 * Identifier-free aggregate measurement for the public site.
 * The body is pagePath, landing, and the current analytics consent record.
 * Country, source, device, and browser stay on the server. The consent
 * record is not an identifier. This client does not send unless analytics
 * consent is currently granted, and it does not use the collector queue.
 *
 * Retries are intentionally absent. The same browser tab reuses one opaque
 * dedup key for the tab session. The server counts that key once per country
 * per London day. HTTP 204 means the function is disabled and nothing was
 * stored. It is not reported as a collected session, and it is not sent
 * again. A network error is also final, because the request may already
 * have been counted.
 */

import { CONSENT_STORAGE_KEY, isAnalyticsConsentGranted, parseConsent, type ConsentRecord } from "@/lib/consent";
import { normaliseIdentifier, normalisePagePath } from "./event-core";

/** Tab-level marker. The stored value is the constant "1", never an identifier. */
export const AGGREGATE_LANDING_FLAG_KEY = "occasionfun-aggregate-landing";

/**
 * Opaque mark for this tab. It is not the analytics visitor or session id.
 * The server hashes it and does not store this value.
 */
export const MEASURE_DEDUP_KEY = "occasionfun-measure-dedup";

const LANDING_FLAG_VALUE = "1";

export type MeasureResult = "inactive" | "blocked" | "skipped" | "sent" | "disabled" | "failed";

export type MeasureResponse = {
  status: number;
  code?: string;
};

export type MeasureClientOptions = {
  endpoint: string | undefined;
  fetchMeasure: (url: string, raw: string) => Promise<MeasureResponse>;
  getPathname: () => string;
  getStorage?: () => Storage;
};

export type MeasureClient = {
  record: () => Promise<MeasureResult>;
};

export function measureBody(
  pagePath: string,
  landing: boolean,
  consent: ConsentRecord,
  dedupKey: string,
): string {
  return JSON.stringify({
    pagePath,
    landing,
    dedupKey,
    consent: {
      version: consent.version,
      value: consent.value,
      categories: { essential: true, analytics: true },
      updatedAt: consent.updatedAt,
    },
  });
}

/**
 * One POST. No second attempt is made from here.
 * referrerPolicy no-referrer keeps the document referrer off this request.
 * User-Agent and the connection address are not copied into the body.
 * text/plain is CORS-safelisted. The measurement API accepts POST only, so
 * application/json would be preflighted and refused before the count is made.
 * The body is still the JSON measurement.
 */
export function postMeasure(url: string, raw: string): Promise<MeasureResponse> {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: raw,
    keepalive: true,
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  }).then(async (response) => {
    if (response.status === 204) return { status: 204, code: "disabled" };
    let code: string | undefined;
    try {
      const body = (await response.json()) as { code?: unknown };
      if (typeof body.code === "string") code = body.code;
    } catch {
      code = undefined;
    }
    return { status: response.status, code };
  });
}

export function createMeasureClient(options: MeasureClientOptions): MeasureClient {
  let lastPath: string | null = null;
  let chain: Promise<void> = Promise.resolve();

  async function step(): Promise<MeasureResult> {
    const endpoint = options.endpoint?.trim() ?? "";
    if (!endpoint) return "inactive";

    let pathname = "";
    try {
      pathname = options.getPathname();
    } catch {
      return "skipped";
    }

    if (!isAnalyticsConsentGranted()) {
      lastPath = null;
      clearLanding(options.getStorage ?? defaultStorage);
      return "blocked";
    }
    const consent = readMeasureConsent();
    if (!consent) {
      lastPath = null;
      clearLanding(options.getStorage ?? defaultStorage);
      return "blocked";
    }

    const pagePath = normalisePagePath(pathname);
    if (!pagePath || lastPath === pagePath) return "skipped";

    const readStorage = options.getStorage ?? defaultStorage;
    const dedupKey = claimDedupKey(readStorage);
    if (!dedupKey) return "skipped";
    const landing = claimLanding(readStorage);
    if (landing === null) return "skipped";

    // Claim this path before the request so another render of the same
    // navigation cannot send a second body.
    lastPath = pagePath;
    if (!isAnalyticsConsentGranted()) {
      lastPath = null;
      clearLanding(options.getStorage ?? defaultStorage);
      return "blocked";
    }
    try {
      const response = await options.fetchMeasure(endpoint, measureBody(pagePath, landing, consent, dedupKey));
      if (response.status === 204 || response.code === "disabled") return "disabled";
      if (response.status >= 200 && response.status < 300) return "sent";
      return "failed";
    } catch {
      return "failed";
    }
  }

  return {
    record() {
      const run = chain.then(step, step);
      chain = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
  };
}

function defaultStorage(): Storage {
  return window.sessionStorage;
}

function clearLanding(readStorage: () => Storage): void {
  try {
    const storage = readStorage();
    storage.removeItem(AGGREGATE_LANDING_FLAG_KEY);
    storage.removeItem(MEASURE_DEDUP_KEY);
  } catch {
    // Withdrawal already blocks the next request.
  }
}

function claimDedupKey(readStorage: () => Storage): string | null {
  try {
    const storage = readStorage();
    const existing = normaliseIdentifier(storage.getItem(MEASURE_DEDUP_KEY));
    if (existing) return existing;
    const created = normaliseIdentifier(crypto.randomUUID());
    if (!created) return null;
    storage.setItem(MEASURE_DEDUP_KEY, created);
    return storage.getItem(MEASURE_DEDUP_KEY) === created ? created : null;
  } catch {
    return null;
  }
}

function readMeasureConsent(): ConsentRecord | null {
  try {
    const parsed = parseConsent(window.localStorage.getItem(CONSENT_STORAGE_KEY));
    if (!parsed.ok || parsed.record.value !== "all" || parsed.record.categories.analytics !== true) return null;
    return parsed.record;
  } catch {
    return null;
  }
}

/**
 * The flag is written before the request. A failed send is not repeated,
 * and a later page in this tab must not become another landing if the
 * first request was already counted.
 * Returns null when the flag cannot be stored. Nothing is sent in that case.
 */
function claimLanding(readStorage: () => Storage): boolean | null {
  try {
    const storage = readStorage();
    const existing = storage.getItem(AGGREGATE_LANDING_FLAG_KEY);
    if (existing !== null && existing !== "") {
      if (existing !== LANDING_FLAG_VALUE) {
        storage.setItem(AGGREGATE_LANDING_FLAG_KEY, LANDING_FLAG_VALUE);
      }
      return false;
    }
    storage.setItem(AGGREGATE_LANDING_FLAG_KEY, LANDING_FLAG_VALUE);
    if (storage.getItem(AGGREGATE_LANDING_FLAG_KEY) !== LANDING_FLAG_VALUE) return null;
    return true;
  } catch {
    return null;
  }
}
