"use client";

/**
 * Compact explanation of the implemented cookie choice.
 * The choice stays in the visitor's browser. It is not a DynamoDB record.
 */

import { useState } from "react";

export function CookieConsentPanel({
  analyticsVisitors,
}: {
  analyticsVisitors: number | null | "loading" | "unavailable";
}) {
  const [open, setOpen] = useState(false);
  const analyticsLabel =
    analyticsVisitors === "loading"
      ? "Loading"
      : analyticsVisitors === "unavailable"
        ? "Could not be loaded"
        : analyticsVisitors === null
          ? "Incomplete for this range"
          : String(analyticsVisitors);

  return (
    <section className="rounded-lg border border-slate-200 bg-surface">
      <button
        type="button"
        className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-navy-900"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        How visitor data is collected
        <span className="text-xs font-medium text-slate-500">{open ? "Hide" : "Show"}</span>
      </button>
      {open ? (
      <div className="space-y-3 border-t border-slate-200 px-4 py-3 text-sm leading-6 text-slate-600">
        <p>
          Essential only keeps the website available and leaves analytics off. No analytics page view or visitor-day
          record is created for that visit.
        </p>
        <p>
          Analytics allowed stores a random visitor and session identifier, the page path, the time, the traffic source,
          the referrer host, and the device and browser categories. Country, city, region, language, screen size,
          operating system, page title, and IP address are not collected.
        </p>
        <p>
          The choice itself is saved only in the visitor&apos;s browser, under occasionfun-cookie-consent. It is not
          written to the visitor tables. Essential-only choices are not retained, so a consent percentage cannot be
          calculated. Analytics-consented visitors in this period: {analyticsLabel}.
        </p>
        <p>
          Country is not stored on these individual visits. Consented unique tab sessions are counted separately by
          the country the content network reports. That count does not include a tab id, an IP address, a name, or an
          email address.
        </p>
      </div>
      ) : null}
    </section>
  );
}
