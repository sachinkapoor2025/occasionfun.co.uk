/**
 * Aggregate measurement. Disabled unless AGGREGATE_MEASUREMENT_ENABLED
 * is the string "true". The body is checked by the shared measurement
 * contract, which discards any analytics grant after checking it. A browser
 * country or address is rejected. Country comes only from a verified
 * CloudFront viewer-country header on the protected API id. A direct
 * call cannot change that id. The country is not returned or logged.
 */

import { acceptAggregateMeasurement } from "@/lib/analytics/aggregate";
import { trustedViewerCountry } from "./country";
import { documentTrafficUpdates, storeAggregateMeasurement, type TrafficUpdate } from "./traffic-stats";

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
  headers: { "content-type": string };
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
): MeasureResponse {
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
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
  if (!dependencies.enabled) return json(204, { code: "disabled", retry: false });
  if (event.requestContext?.http?.method !== "POST") {
    return json(405, { code: "rejected", retry: false });
  }
  if (!dependencies.tableName) return json(503, { code: "unavailable", retry: false });

  const raw = decodeBody(event);
  if (raw === null || Buffer.byteLength(raw) > MAX_MEASURE_BODY_BYTES) {
    dependencies.log({ code: "measure_rejected", requestId: requestId(event) });
    return json(400, { code: "rejected", retry: false, reason: "invalid_body" });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw) as unknown;
  } catch {
    dependencies.log({ code: "measure_rejected", requestId: requestId(event) });
    return json(400, { code: "rejected", retry: false, reason: "invalid_body" });
  }

  const accepted = acceptAggregateMeasurement(body, {
    country: trustedViewerCountry(event.headers, event.requestContext?.apiId, dependencies.trustedApiId),
    now: dependencies.now(),
  });
  if (!accepted.ok) {
    dependencies.log({ code: "measure_rejected", requestId: requestId(event) });
    return json(400, { code: "rejected", retry: false, reason: accepted.reason });
  }

  try {
    const stored = await storeAggregateMeasurement(dependencies.tableName, accepted.measurement, dependencies.dynamo);
    if (stored === "duplicate") return json(202, { code: "accepted", retry: false });
    if (stored !== "stored") {
      dependencies.log({ code: "measure_failed", requestId: requestId(event) });
      return json(503, { code: "unavailable", retry: false });
    }
    return json(202, { code: "accepted", retry: false });
  } catch {
    dependencies.log({ code: "measure_failed", requestId: requestId(event) });
    return json(503, { code: "unavailable", retry: false });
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
