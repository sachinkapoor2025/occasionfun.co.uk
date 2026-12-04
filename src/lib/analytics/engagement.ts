/**
 * Visible-time measurement for consented analytics.
 * A gap longer than two heartbeats is treated as sleep or a stalled timer
 * and counts as one heartbeat, not the whole gap.
 */

import type { OsCategory } from "./event-core";

export const ENGAGEMENT_HEARTBEAT_MS = 15_000;

export function visibleElapsed(elapsedMs: number, heartbeatMs = ENGAGEMENT_HEARTBEAT_MS): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0;
  if (elapsedMs > heartbeatMs * 2) return heartbeatMs;
  return Math.floor(elapsedMs);
}

export function osCategoryFromUserAgent(userAgent: string): OsCategory {
  const ua = userAgent.toLowerCase();
  if (ua.includes("cros")) return "chromeos";
  if (ua.includes("iphone") || ua.includes("ipad") || ua.includes("ipod")) return "ios";
  if (ua.includes("android")) return "android";
  if (ua.includes("windows")) return "windows";
  if (ua.includes("mac os") || ua.includes("macintosh")) return "macos";
  if (ua.includes("linux")) return "linux";
  return "other";
}
