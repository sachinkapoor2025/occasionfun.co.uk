/**
 * Named business actions. The collector receives the action name only.
 * Callers must not pass field values, message text, or contact details.
 */

import { isAnalyticsConsentGranted } from "@/lib/consent";
import type { AnalyticsAction } from "./event-core";

type Sender = (action: AnalyticsAction) => void;

let sender: Sender | null = null;

export function bindAnalyticsActions(next: Sender | null): void {
  sender = next;
}

export function trackAnalyticsAction(action: AnalyticsAction): void {
  if (!isAnalyticsConsentGranted()) return;
  sender?.(action);
}
