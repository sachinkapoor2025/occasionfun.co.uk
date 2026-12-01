/**
 * Explains the two cookie choices from the implemented collector.
 * Essential-only choices are kept in the visitor's browser and are not counted here.
 */

export function CookieConsentPanel({
  analyticsVisitors,
}: {
  analyticsVisitors: number | null | "loading" | "unavailable";
}) {
  const analyticsLabel =
    analyticsVisitors === "loading"
      ? "Loading"
      : analyticsVisitors === "unavailable"
        ? "Could not be loaded"
        : analyticsVisitors === null
          ? "Incomplete for this range"
          : String(analyticsVisitors);

  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-surface p-4">
      <div>
        <h3 className="text-sm font-semibold text-navy-900">Cookie and data collection</h3>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          The choice is saved in this browser under occasionfun-cookie-consent. It is not written to the visitor tables,
          so this dashboard cannot reconstruct choices that were never stored.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <article className="rounded-md border border-slate-200 p-4">
          <h4 className="text-sm font-semibold text-navy-900">Essential only</h4>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-slate-600">
            <li>The website, contact form, and other essential functions stay available.</li>
            <li>Analytics collection stays off.</li>
            <li>No analytics page view is sent for that visit.</li>
            <li>No analytics visitor-day record is created for that visit.</li>
          </ul>
        </article>
        <article className="rounded-md border border-slate-200 p-4">
          <h4 className="text-sm font-semibold text-navy-900">Analytics allowed</h4>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-slate-600">
            <li>Analytics collection is on for this browser until the choice is withdrawn.</li>
            <li>A random visitor and session identifier, the page path, the time, and the consent record are sent.</li>
            <li>The collector also sends a traffic source, referrer host, device category, and browser category.</li>
            <li>Country, city, region, language, screen size, operating system, page title, and IP address are not sent.</li>
          </ul>
        </article>
      </div>
      <dl className="grid gap-4 sm:grid-cols-3">
        <div>
          <dt className="text-sm font-semibold text-navy-900">Essential-only consents</dt>
          <dd className="mt-1 text-sm leading-6 text-slate-600">Not retained. There is no stored count to calculate.</dd>
        </div>
        <div>
          <dt className="text-sm font-semibold text-navy-900">Analytics-consented visitors</dt>
          <dd className="mt-1 text-sm leading-6 text-slate-600">
            {analyticsLabel}. This is the distinct visitors stored after an analytics choice in the selected period.
          </dd>
        </div>
        <div>
          <dt className="text-sm font-semibold text-navy-900">Consent distribution</dt>
          <dd className="mt-1 text-sm leading-6 text-slate-600">
            Not available. Essential-only choices are not stored, so a percentage would be invented.
          </dd>
        </div>
      </dl>
    </section>
  );
}
