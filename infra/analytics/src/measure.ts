/**
 * Aggregate measurement. Disabled unless AGGREGATE_MEASUREMENT_ENABLED
 * is the string "true". The body is checked by the shared measurement
 * contract, which discards any analytics grant after checking it. A browser
 * country or address is rejected. Country comes only from a verified
 * CloudFront viewer-country header on the protected API id. A direct
 * call cannot change that id. The country is not returned or logged.
 */

import { acceptAggregateMeasurement } from "@/lib/analytics/aggregate";
import { headerValue, trustedViewerCountry } from "./country";
import { documentTrafficUpdates, storeAggregateMeasurement, type TrafficUpdate } from "./traffic-stats";

/**
 * The demo site origin. The browser sends this on the CloudFront request.
 * A different Origin is refused so another site cannot use a simple POST
 * to add a count. The value is not stored.
 */
export const DEMO_MEASURE_ORIGIN = "https://demo.d2oib89bmco9su.amplifyapp.com";

export const MAX_MEASURE_BODY_BYTES = 8192;

const REQUEST_ID = /^[A-Za-z0-9_=-]{1,128}$/;

export type MeasureEvent = {
  body?: string | null;
  isBase64Encoded?: boolean;
  headers?: Record<string, string | undefined>;
  requestContext?: {
    apiId?: string;
    requestId?: string;
    http?: { method?: string };
  };
};

type MeasureResponse = {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
};

export type MeasureLog = {
  code: "measure_rejected" | "measure_failed";
  requestId: string;
};

export type MeasureDependencies = {
  tableName: string;
  enabled: boolean;
  trustedApiId: string;
  now: () => Date;
  dynamo: TrafficUpdate;
  log: (entry: MeasureLog) => void;
};

function json(
  statusCode: number,
  body: { code: string; retry: false; reason?: string },
  extraHeaders: Record<string, string> = {},
): MeasureResponse {
  return {
    statusCode,
    headers: { "content-type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  };
}

/**
 * Lets the demo page read the POST response. The measurement API has no
 * OPTIONS method, so the browser sends a safelisted content type and this
 * header is what makes the response visible. Other origins receive neither
 * the header nor a stored count.
 */
function browserHeaders(event: MeasureEvent, trustedApiId: string): Record<string, string> {
  const trusted = trustedApiId.trim();
  if (!trusted || event.requestContext?.apiId !== trusted) return {};
  if (headerValue(event.headers, "origin") !== DEMO_MEASURE_ORIGIN) return {};
  return {
    "access-control-allow-origin": DEMO_MEASURE_ORIGIN,
    vary: "Origin",
  };
}

function requestId(event: MeasureEvent): string {
  const id = event.requestContext?.requestId;
  return typeof id === "string" && REQUEST_ID.test(id) ? id : "";
}

function decodeBody(event: MeasureEvent): string | null {
  if (typeof event.body !== "string") return null;
  if (!event.isBase64Encoded) return event.body;
  try {
    return Buffer.from(event.body, "base64").toString("utf8");
  } catch {
    return null;
  }
}

export async function handleMeasure(event: MeasureEvent, dependencies: MeasureDependencies): Promise<MeasureResponse> {
  const browser = browserHeaders(event, dependencies.trustedApiId);
  if (!dependencies.enabled) return json(204, { code: "disabled", retry: false }, browser);
  if (event.requestContext?.http?.method !== "POST") {
    return json(405, { code: "rejected", retry: false }, browser);
  }
  const trusted = dependencies.trustedApiId.trim();
  const origin = headerValue(event.headers, "origin");
  if (trusted && event.requestContext?.apiId === trusted && origin && origin !== DEMO_MEASURE_ORIGIN) {
    dependencies.log({ code: "measure_rejected", requestId: requestId(event) });
    return json(403, { code: "rejected", retry: false, reason: "forbidden_origin" });
  }
  if (!dependencies.tableName) return json(503, { code: "unavailable", retry: false }, browser);

  const raw = decodeBody(event);
  if (raw === null || Buffer.byteLength(raw) > MAX_MEASURE_BODY_BYTES) {
    dependencies.log({ code: "measure_rejected", requestId: requestId(event) });
    return json(400, { code: "rejected", retry: false, reason: "invalid_body" }, browser);
  }
  let body: unknown;
  try {
    body = JSON.parse(raw) as unknown;
  } catch {
    dependencies.log({ code: "measure_rejected", requestId: requestId(event) });
    return json(400, { code: "rejected", retry: false, reason: "invalid_body" }, browser);
  }

  const accepted = acceptAggregateMeasurement(body, {
    country: trustedViewerCountry(event.headers, event.requestContext?.apiId, dependencies.trustedApiId),
    now: dependencies.now(),
  });
  if (!accepted.ok) {
    dependencies.log({ code: "measure_rejected", requestId: requestId(event) });
    return json(400, { code: "rejected", retry: false, reason: accepted.reason }, browser);
  }

  try {
    const stored = await storeAggregateMeasurement(dependencies.tableName, accepted.measurement, dependencies.dynamo);
    if (stored === "duplicate") return json(202, { code: "accepted", retry: false }, browser);
    if (stored !== "stored") {
      dependencies.log({ code: "measure_failed", requestId: requestId(event) });
      return json(503, { code: "unavailable", retry: false }, browser);
    }
    return json(202, { code: "accepted", retry: false }, browser);
  } catch {
    dependencies.log({ code: "measure_failed", requestId: requestId(event) });
    return json(503, { code: "unavailable", retry: false }, browser);
  }
}

export async function handler(event: MeasureEvent): Promise<MeasureResponse> {
  const enabled = process.env.AGGREGATE_MEASUREMENT_ENABLED === "true";
  return handleMeasure(event, {
    tableName: process.env.TRAFFIC_STATS_TABLE_NAME ?? "",
    enabled,
    trustedApiId: process.env.MEASURE_TRUSTED_API_ID ?? "",
    now: () => new Date(),
    dynamo: documentTrafficUpdates(),
    log: (entry) => {
      console.log(JSON.stringify(entry));
    },
  });
}
