"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { bindAnalyticsActions } from "@/lib/analytics/actions";
import { createPageCollector } from "@/lib/analytics/collector";
import { isAnalyticsConsentGranted, subscribeConsent } from "@/lib/consent";

const collector = createPageCollector({
  endpoint: process.env.NEXT_PUBLIC_ANALYTICS_COLLECT_URL,
  now: () => new Date(),
  randomId: () => crypto.randomUUID(),
  fetchPage: async (url, raw, signal) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: raw,
      signal,
      keepalive: true,
      credentials: "omit",
      cache: "no-store",
    });
    return { status: response.status, body: await response.text() };
  },
  getPage: () => ({
    pathname: window.location.pathname,
    search: window.location.search,
    referrer: document.referrer,
    userAgent: navigator.userAgent,
  }),
});

export function AnalyticsCollector() {
  const pathname = usePathname();

  useEffect(() => {
    bindAnalyticsActions((action) => {
      void collector.track(action);
    });
    let stopEngagement = () => undefined as void;
    const start = () => {
      stopEngagement();
      if (!isAnalyticsConsentGranted()) {
        collector.abandon();
        stopEngagement = () => undefined;
        return;
      }
      stopEngagement = collector.watchEngagement();
      void collector.sync();
    };
    start();
    const unsubscribe = subscribeConsent(start);
    return () => {
      stopEngagement();
      unsubscribe();
      bindAnalyticsActions(null);
    };
  }, [pathname]);

  return null;
}
