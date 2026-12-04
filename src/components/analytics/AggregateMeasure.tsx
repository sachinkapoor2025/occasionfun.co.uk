"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import {
  createMeasureClient,
  postMeasure,
  type MeasureClient,
} from "@/lib/analytics/measure-client";
import { subscribeConsent } from "@/lib/consent";

/**
 * Aggregate measurement stays inactive until a future approved build sets
 * NEXT_PUBLIC_ANALYTICS_MEASURE_URL. This module does not contain a live URL.
 * A measurement is requested only while analytics consent is granted.
 */
const defaultMeasure = createMeasureClient({
  endpoint: process.env.NEXT_PUBLIC_ANALYTICS_MEASURE_URL,
  fetchMeasure: postMeasure,
  getPathname: () => window.location.pathname,
});

export function AggregateMeasure({ client = defaultMeasure }: { client?: MeasureClient }) {
  const pathname = usePathname();

  useEffect(() => {
    // The request is not aborted on cleanup. Aborting and sending again
    // could count the same navigation twice. record() itself sends nothing
    // unless analytics consent is currently granted.
    void client.record();
  }, [pathname, client]);

  useEffect(() => {
    return subscribeConsent(() => {
      void client.record();
    });
  }, [client]);

  return null;
}
