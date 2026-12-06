/**
 * Trusted country for aggregate measurement.
 * A viewer can send CloudFront-Viewer-Country to API Gateway. That header
 * is accepted only when API Gateway itself recorded the protected REST API
 * id. Direct calls keep the public HTTP API id and cannot set requestContext.
 * No IP address is read and no GeoIP database is opened.
 */

import { isAssignedCountryCode } from "@/lib/analytics/country-names";

export const VIEWER_COUNTRY_HEADER = "cloudfront-viewer-country";

export function headerValue(
  headers: Record<string, string | undefined> | undefined,
  name: string,
): string {
  if (!headers) return "";
  const found = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  return typeof found?.[1] === "string" ? found[1].trim() : "";
}

/**
 * Assigned ISO country, or undefined when the call did not arrive on the
 * protected API or the code is missing, invalid, or ZZ.
 * Undefined becomes the unknown bucket in the aggregate domain.
 */
export function trustedViewerCountry(
  headers: Record<string, string | undefined> | undefined,
  apiId: string | undefined,
  trustedApiId: string | undefined,
): string | undefined {
  const trusted = trustedApiId?.trim() ?? "";
  if (!trusted || apiId !== trusted) return undefined;
  const code = headerValue(headers, VIEWER_COUNTRY_HEADER).toUpperCase();
  if (!isAssignedCountryCode(code)) return undefined;
  return code;
}
