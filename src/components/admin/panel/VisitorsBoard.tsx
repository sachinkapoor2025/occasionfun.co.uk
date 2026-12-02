"use client";

import { useEffect, useState, type KeyboardEvent } from "react";
import { currentAccessToken } from "@/lib/admin/auth";
import {
  fetchAggregateSummary,
  fetchPageViewActivity,
  fetchVisitorActivity,
  type ActivityFilter,
  type AggregateCountry,
  type AggregateRangeReason,
  type PageViewActivity,
  type VisitorActivity,
  type VisitorJourney,
} from "@/lib/admin/api";
import { addLondonDays, londonDate, reportingWindow, validateReportRange } from "@/lib/analytics/dates";
import { BROWSER_VALUES, DEVICE_VALUES, SOURCE_VALUES, allowedPagePaths } from "@/lib/analytics/event-core";
import { londonMonthRange, previousEquivalentRange } from "@/lib/analytics/visitor-dashboard";
import { CookieConsentPanel } from "./CookieConsentPanel";
import { ActivityDashboard, type VisitorSection } from "./VisitorCharts";

const RANGE_MESSAGE: Record<AggregateRangeReason, string> = {
  invalid_date: "Enter a real start and end date.",
  inverted: "The end date is before the start date.",
  outside_window: "Dates must fall inside the latest 90 London dates.",
  too_long: "The range cannot be longer than 90 London dates.",
};

const DEVICE_LABEL = { desktop: "Desktop", mobile: "Mobile", tablet: "Tablet", other: "Unknown" } as const;
const ACTION_LABEL = {
  contact_click: "Contact us",
  service_cta: "Service enquiry",
  contact_form_opened: "Contact form opened",
  contact_form_started: "Contact form started",
  contact_form_submitted: "Contact form submitted",
  contact_form_invalid: "Contact form needs correction",
  chatbot_opened: "Chat opened",
  chatbot_started: "Chat started",
  chatbot_message: "Chat message sent",
  chatbot_contact_requested: "Chat contact details requested",
  chatbot_completed: "Chat enquiry completed",
} as const;
const BROWSER_LABEL = { chrome: "Chrome", safari: "Safari", firefox: "Firefox", edge: "Edge", other: "Other" } as const;

const SOURCE_LABEL = {
  direct: "Direct",
  internal: "Internal",
  search: "Search",
  social: "Social",
  referral: "Referral",
  campaign: "Campaign",
} as const;

const PERIOD_OPTIONS = [
  { id: "7", label: "Last 7 days", days: 7 },
  { id: "15", label: "Last 15 days", days: 15 },
  { id: "30", label: "Last 30 days", days: 30 },
  { id: "90", label: "Last 90 days", days: 90 },
  { id: "custom", label: "Custom date range", days: null },
] as const;

type PeriodChoice = (typeof PERIOD_OPTIONS)[number]["id"];
type BoardStatus = "loading" | "error" | "forbidden" | "unconfigured" | "invalid" | "ready";
const DASHBOARD_TABS = [
  { id: "overview", label: "Overview" },
  { id: "sources", label: "Traffic Sources" },
  { id: "pages", label: "Pages" },
  { id: "geography", label: "Geography" },
  { id: "activity", label: "Activity" },
] as const;
type BoardTab = (typeof DASHBOARD_TABS)[number]["id"];

const londonTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  dateStyle: "medium",
  timeStyle: "short",
});

export function VisitorsBoard({
  onUnauthorised,
  now = () => new Date(),
}: {
  onUnauthorised: () => void;
  now?: () => Date;
}) {
  const [clock] = useState(() => now());
  const allowed = reportingWindow(clock);
  const initial = inclusiveLondonRange(7, clock);
  const [choice, setChoice] = useState<PeriodChoice>("7");
  const [draftStart, setDraftStart] = useState(initial.start);
  const [draftEnd, setDraftEnd] = useState(initial.end);
  const [applied, setApplied] = useState(initial);
  const [path, setPath] = useState("");
  const [source, setSource] = useState("");
  const [device, setDevice] = useState("");
  const [browser, setBrowser] = useState("");
  const [viewOffset, setViewOffset] = useState(0);
  const [visitorOffset, setVisitorOffset] = useState(0);
  const [rangeError, setRangeError] = useState<AggregateRangeReason | null>(null);
  const [reload, setReload] = useState(0);
  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [tab, setTab] = useState<BoardTab>("overview");
  const [activityView, setActivityView] = useState<"views" | "days" | "journeys">("views");
  const [fetched, setFetched] = useState<{
    key: string;
    status: Exclude<BoardStatus, "loading">;
    visitors: VisitorActivity | null;
    pages: PageViewActivity | null;
    todayVisitors: number | null;
    todayPageViews: number | null;
    monthVisitors: number | null;
    previousVisitors: number | null;
    previousPageViews: number | null;
    countries: AggregateCountry[] | null;
    countriesOther: { pageViews: number; visits: number } | null;
    countryState: "ready" | "unavailable";
    refreshedAt: string | null;
  } | null>(null);
  const requestKey = [applied.start, applied.end, path, source, device, browser, viewOffset, visitorOffset, reload].join("\u0000");
  const status: BoardStatus = fetched?.key === requestKey ? fetched.status : "loading";
  const visitors = fetched?.key === requestKey ? fetched.visitors : null;
  const pages = fetched?.key === requestKey ? fetched.pages : null;
  const todayVisitors = fetched?.key === requestKey ? fetched.todayVisitors : null;
  const todayPageViews = fetched?.key === requestKey ? fetched.todayPageViews : null;
  const monthVisitors = fetched?.key === requestKey ? fetched.monthVisitors : null;
  const previousVisitors = fetched?.key === requestKey ? fetched.previousVisitors : null;
  const previousPageViews = fetched?.key === requestKey ? fetched.previousPageViews : null;
  const countries = fetched?.key === requestKey ? fetched.countries : null;
  const countriesOther = fetched?.key === requestKey ? fetched.countriesOther : null;
  const countryState = fetched?.key === requestKey ? fetched.countryState : "unavailable";
  const today = londonDate(clock);
  const choiceLabel = PERIOD_OPTIONS.find((option) => option.id === choice)?.label ?? "Last 7 days";

  useEffect(() => {
    let cancelled = false;
    const key = requestKey;
    void (async () => {
      const access = await currentAccessToken();
      if (cancelled) return;
      if (access.status !== "token") {
        onUnauthorised();
        return;
      }
      const shared: ActivityFilter = {
        start: applied.start,
        end: applied.end,
        limit: 25,
        ...(path ? { path } : {}),
        ...(source ? { source } : {}),
      };
      const pageFilter: ActivityFilter = {
        ...shared,
        ...(device ? { device } : {}),
        ...(browser ? { browser } : {}),
      };
      const todayFilter: ActivityFilter = {
        start: londonDate(clock),
        end: londonDate(clock),
        limit: 1,
        ...(path ? { path } : {}),
        ...(source ? { source } : {}),
      };
      const pageTodayFilter: ActivityFilter = {
        ...todayFilter,
        ...(device ? { device } : {}),
        ...(browser ? { browser } : {}),
      };
      const month = londonMonthRange(clock);
      const previous = previousEquivalentRange(applied.start, applied.end, clock);
      const monthFilter: ActivityFilter | null = month
        ? { start: month.start, end: month.end, limit: 1, ...(path ? { path } : {}), ...(source ? { source } : {}) }
        : null;
      const previousFilter: ActivityFilter | null = previous
        ? { start: previous.start, end: previous.end, limit: 1, ...(path ? { path } : {}), ...(source ? { source } : {}) }
        : null;
      const pagePreviousFilter: ActivityFilter | null = previousFilter
        ? { ...previousFilter, ...(device ? { device } : {}), ...(browser ? { browser } : {}) }
        : null;
      const [visitorResult, pageResult, todayVisitorResult, todayPageResult, monthResult, previousVisitorResult, previousPageResult, countryResult] =
        await Promise.all([
          fetchVisitorActivity(access.token, {
            ...shared,
            ...(visitorOffset > 0 ? { offset: visitorOffset } : {}),
          }),
          fetchPageViewActivity(access.token, {
            ...pageFilter,
            ...(viewOffset > 0 ? { offset: viewOffset } : {}),
          }),
          fetchVisitorActivity(access.token, todayFilter),
          fetchPageViewActivity(access.token, pageTodayFilter),
          monthFilter ? fetchVisitorActivity(access.token, monthFilter) : Promise.resolve(null),
          previousFilter ? fetchVisitorActivity(access.token, previousFilter) : Promise.resolve(null),
          pagePreviousFilter ? fetchPageViewActivity(access.token, pagePreviousFilter) : Promise.resolve(null),
          fetchAggregateSummary(access.token, { start: applied.start, end: applied.end }),
        ]);
      if (cancelled) return;
      const outcome = combine(visitorResult.status, pageResult.status);
      if (outcome === "unauthorized") {
        onUnauthorised();
        return;
      }
      setFetched((current) => ({
        key,
        status: outcome,
        visitors: visitorResult.status === "ok" ? visitorResult.activity : null,
        pages: pageResult.status === "ok" ? pageResult.activity : null,
        todayVisitors: todayVisitorResult.status === "ok" ? todayVisitorResult.activity.summary.recordedVisitors : null,
        todayPageViews: todayPageResult.status === "ok" ? todayPageResult.activity.summary.pageViews : null,
        monthVisitors: monthResult?.status === "ok" ? monthResult.activity.summary.recordedVisitors : null,
        previousVisitors: previousVisitorResult?.status === "ok" ? previousVisitorResult.activity.summary.recordedVisitors : null,
        previousPageViews: previousPageResult?.status === "ok" ? previousPageResult.activity.summary.pageViews : null,
        countries: countryResult.status === "ok" ? countryResult.report.countries : null,
        countriesOther: countryResult.status === "ok" ? countryResult.report.countriesOther : null,
        countryState: countryResult.status === "ok" ? "ready" : "unavailable",
        refreshedAt: outcome === "ready" ? new Date().toISOString() : current?.refreshedAt ?? null,
      }));
    })();
    return () => {
      cancelled = true;
    };
  }, [applied.end, applied.start, browser, clock, device, onUnauthorised, path, requestKey, source, viewOffset, visitorOffset]);

  function applyPreset(next: PeriodChoice) {
    setChoice(next);
    setRangeError(null);
    setViewOffset(0);
    setVisitorOffset(0);
    const option = PERIOD_OPTIONS.find((item) => item.id === next);
    if (!option?.days) return;
    const range = inclusiveLondonRange(option.days, clock);
    setDraftStart(range.start);
    setDraftEnd(range.end);
    setApplied(range);
  }

  function applyCustom() {
    const range = validateReportRange(draftStart, draftEnd, clock);
    if (!range.ok) {
      setRangeError(range.reason);
      return;
    }
    setRangeError(null);
    setViewOffset(0);
    setVisitorOffset(0);
    setApplied({ start: range.start, end: range.end });
  }

  const empty =
    status === "ready" &&
    visitors !== null &&
    pages !== null &&
    !visitors.summary.truncated &&
    !pages.summary.truncated &&
    (visitors.summary.recordedVisitors ?? 0) === 0 &&
    (pages.summary.pageViews ?? 0) === 0 &&
    visitors.items.length === 0 &&
    pages.items.length === 0;

  const refreshedLabel = fetched?.refreshedAt ? londonTime.format(new Date(fetched.refreshedAt)) : null;

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    const index = DASHBOARD_TABS.findIndex((item) => item.id === tab);
    const nextIndex =
      event.key === "ArrowRight"
        ? (index + 1) % DASHBOARD_TABS.length
        : event.key === "ArrowLeft"
          ? (index - 1 + DASHBOARD_TABS.length) % DASHBOARD_TABS.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? DASHBOARD_TABS.length - 1
              : null;
    if (nextIndex === null) return;
    event.preventDefault();
    const next = DASHBOARD_TABS[nextIndex]?.id;
    if (!next) return;
    setTab(next);
    document.getElementById(`visitor-tab-${next}`)?.focus();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
        <p className="text-sm text-slate-600">
          Consent-based visitors for {choiceLabel.toLowerCase()}, {applied.start} to {applied.end}, Europe/London.
          These are not total website visitors.
          {refreshedLabel ? ` Last refreshed ${refreshedLabel}.` : ""}
        </p>
        <div className="w-full space-y-3 xl:max-w-xl">
          <div className="flex justify-end">
            <button
              type="button"
              className="rounded-md border border-slate-200 px-3 py-1.5 text-sm font-semibold text-navy-900 hover:border-accent"
              onClick={() => setReload((value) => value + 1)}
            >
              Refresh
            </button>
          </div>
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-navy-900">Reporting period</legend>
            <div className="flex flex-wrap gap-2 xl:justify-end">
              {PERIOD_OPTIONS.map((option) => (
                <label key={option.id} className="inline-flex items-center gap-2 rounded-md border border-slate-200 px-3 py-2 text-sm">
                  <input
                    type="radio"
                    name="visitor-period"
                    checked={choice === option.id}
                    onChange={() => applyPreset(option.id)}
                  />
                  {option.label}
                </label>
              ))}
            </div>
            {choice === "custom" ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end xl:justify-end">
                <label className="text-sm font-semibold text-navy-900">
                  Start date, London
                  <input
                    type="date"
                    className="mt-1 block rounded-md border border-slate-200 bg-surface px-3 py-2 text-sm"
                    value={draftStart}
                    min={allowed.start}
                    max={allowed.end}
                    onChange={(event) => setDraftStart(event.target.value)}
                  />
                </label>
                <label className="text-sm font-semibold text-navy-900">
                  End date, London
                  <input
                    type="date"
                    className="mt-1 block rounded-md border border-slate-200 bg-surface px-3 py-2 text-sm"
                    value={draftEnd}
                    min={allowed.start}
                    max={allowed.end}
                    onChange={(event) => setDraftEnd(event.target.value)}
                  />
                </label>
                <button type="button" className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold" onClick={applyCustom}>
                  Apply dates
                </button>
              </div>
            ) : null}
          </fieldset>
        </div>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="text-sm font-semibold text-navy-900">
          Page
          <select
            className="mt-1 block w-full rounded-md border border-slate-200 bg-surface px-3 py-2 text-sm"
            value={path}
            onChange={(event) => {
              setPath(event.target.value);
              setViewOffset(0);
              setVisitorOffset(0);
            }}
          >
            <option value="">All pages</option>
            {allowedPagePaths().map((page) => (
              <option key={page} value={page}>
                {page}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-semibold text-navy-900">
          Traffic source
          <select
            className="mt-1 block w-full rounded-md border border-slate-200 bg-surface px-3 py-2 text-sm"
            value={source}
            onChange={(event) => {
              setSource(event.target.value);
              setViewOffset(0);
              setVisitorOffset(0);
            }}
          >
            <option value="">All sources</option>
            {SOURCE_VALUES.map((item) => (
              <option key={item} value={item}>
                {SOURCE_LABEL[item]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-semibold text-navy-900">
          Device
          <select
            className="mt-1 block w-full rounded-md border border-slate-200 bg-surface px-3 py-2 text-sm"
            value={device}
            onChange={(event) => {
              setDevice(event.target.value);
              setViewOffset(0);
            }}
          >
            <option value="">All devices</option>
            {DEVICE_VALUES.map((item) => (
              <option key={item} value={item}>
                {DEVICE_LABEL[item]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-semibold text-navy-900">
          Browser
          <select
            className="mt-1 block w-full rounded-md border border-slate-200 bg-surface px-3 py-2 text-sm"
            value={browser}
            onChange={(event) => {
              setBrowser(event.target.value);
              setViewOffset(0);
            }}
          >
            <option value="">All browsers</option>
            {BROWSER_VALUES.map((item) => (
              <option key={item} value={item}>
                {BROWSER_LABEL[item]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-sm leading-6 text-slate-600">
        Unique visitors, returning visitors, and visitors today follow the date, page, and source filters. Device and
        browser filters apply to page views, active engagement, and journeys. Country is not collected for an individual
        visitor. Lead association is not available.
      </p>
      {rangeError ? <p className="text-sm font-semibold text-navy-900">{RANGE_MESSAGE[rangeError]}</p> : null}
      <div role="tablist" aria-label="Visitor analytics" className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {DASHBOARD_TABS.map((item) => (
          <button
            key={item.id}
            id={`visitor-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            aria-controls={`visitor-panel-${item.id}`}
            tabIndex={tab === item.id ? 0 : -1}
            className={`shrink-0 border-b-2 px-3 py-2 text-sm font-semibold ${
              tab === item.id ? "border-accent text-navy-900" : "border-transparent text-slate-600 hover:text-navy-900"
            }`}
            onClick={() => setTab(item.id)}
            onKeyDown={onTabKey}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`visitor-panel-${tab}`} aria-labelledby={`visitor-tab-${tab}`} className="min-h-40">
      {status === "loading" ? <p className="text-sm text-slate-600">Loading visitor records…</p> : null}
      {status === "error" ? (
        <p className="text-sm leading-6 text-slate-600">Visitor records could not be loaded.</p>
      ) : null}
      {status === "forbidden" ? (
        <p className="text-sm leading-6 text-slate-600">This account cannot read visitor records.</p>
      ) : null}
      {status === "unconfigured" ? (
        <p className="text-sm leading-6 text-slate-600">The administration API is not configured, so no visitor records were requested.</p>
      ) : null}
      {status === "invalid" ? (
        <p className="text-sm leading-6 text-slate-600">That page or traffic source is not available for this report.</p>
      ) : null}
      {status === "error" ? (
        <button type="button" className="text-sm font-semibold text-accent" onClick={() => setReload((value) => value + 1)}>
          Try again
        </button>
      ) : null}
      {empty ? (
        <section className="rounded-lg border border-slate-200 bg-surface px-4 py-5">
          <h3 className="text-sm font-semibold text-navy-900">No consent-authorised analytics records are currently available.</h3>
          <p className="mt-3 text-sm leading-6 text-slate-600">
            The collector and visitor tables are installed. A record appears here after a visitor allows analytics cookies and a page view is stored.
          </p>
        </section>
      ) : null}
      {status === "ready" && empty && todayVisitors !== null && todayPageViews !== null && (todayVisitors > 0 || todayPageViews > 0) ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Metric label="Today's visitors" value={String(todayVisitors)} detail={`Distinct visitors on ${today}, Europe/London.`} />
          <Metric label="Today's page views" value={String(todayPageViews)} detail="Consent-based page views for that London date." />
        </div>
      ) : null}
      {status === "ready" && empty && (todayVisitors === null || todayPageViews === null) ? (
        <p className="text-sm leading-6 text-slate-600">Today&apos;s totals could not be loaded.</p>
      ) : null}
      {status === "ready" && visitors && pages && !empty ? (
        <ActivityView
          visitors={visitors}
          pages={pages}
          today={today}
          todayVisitors={todayVisitors}
          todayPageViews={todayPageViews}
          monthVisitors={monthVisitors}
          previousVisitors={previousVisitors}
          previousPageViews={previousPageViews}
          countries={countries}
          countriesOther={countriesOther}
          countryState={countryState}
          selectedCountry={selectedCountry}
          onSelectCountry={setSelectedCountry}
          onNextViews={() => {
            if (pages.nextOffset !== null) setViewOffset(pages.nextOffset);
          }}
          onNextVisitors={() => {
            if (visitors.nextOffset !== null) setVisitorOffset(visitors.nextOffset);
          }}
          tab={tab}
          onOpen={setTab}
          activityView={activityView}
          onActivityView={setActivityView}
        />
      ) : null}
      </div>
      <CookieConsentPanel
        analyticsVisitors={
          status === "loading" ? "loading" : status === "ready" && visitors ? visitors.summary.recordedVisitors : "unavailable"
        }
      />
    </div>
  );
}

function ActivityView({
  visitors,
  pages,
  today,
  todayVisitors,
  todayPageViews,
  monthVisitors,
  previousVisitors,
  previousPageViews,
  countries,
  countriesOther,
  countryState,
  selectedCountry,
  onSelectCountry,
  onNextViews,
  onNextVisitors,
  tab,
  onOpen,
  activityView,
  onActivityView,
}: {
  visitors: VisitorActivity;
  pages: PageViewActivity;
  today: string;
  todayVisitors: number | null;
  todayPageViews: number | null;
  monthVisitors: number | null;
  previousVisitors: number | null;
  previousPageViews: number | null;
  countries: AggregateCountry[] | null;
  countriesOther: { pageViews: number; visits: number } | null;
  countryState: "ready" | "unavailable";
  selectedCountry: string | null;
  onSelectCountry: (code: string | null) => void;
  onNextViews: () => void;
  onNextVisitors: () => void;
  tab: BoardTab;
  onOpen: (section: VisitorSection) => void;
  activityView: "views" | "days" | "journeys";
  onActivityView: (view: "views" | "days" | "journeys") => void;
}) {
  if (tab === "activity") {
    return (
      <div className="space-y-4">
        <div role="tablist" aria-label="Activity records" className="flex gap-2">
          <button
            type="button"
            role="tab"
            aria-selected={activityView === "views"}
            className={`rounded-md border px-3 py-1.5 text-sm font-semibold ${activityView === "views" ? "border-accent text-navy-900" : "border-slate-200 text-slate-600"}`}
            onClick={() => onActivityView("views")}
          >
            Page views
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activityView === "days"}
            className={`rounded-md border px-3 py-1.5 text-sm font-semibold ${activityView === "days" ? "border-accent text-navy-900" : "border-slate-200 text-slate-600"}`}
            onClick={() => onActivityView("days")}
          >
            Visitor days
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activityView === "journeys"}
            className={`rounded-md border px-3 py-1.5 text-sm font-semibold ${activityView === "journeys" ? "border-accent text-navy-900" : "border-slate-200 text-slate-600"}`}
            onClick={() => onActivityView("journeys")}
          >
            Journeys
          </button>
        </div>
        {activityView === "views" ? (
          pages.items.length > 0 ? (
            <ActivityTable
              title="Page views"
              columns={["Page", "London time", "Source", "Referrer", "Device", "Browser"]}
              rows={pages.items.map((item) => ({
                cells: [
                  item.pagePath,
                  londonTime.format(new Date(item.occurredAt)),
                  SOURCE_LABEL[item.source],
                  item.referrerHost,
                  item.deviceCategory,
                  item.browserCategory,
                ],
                sortValues: [item.pagePath, item.occurredAt, item.source, item.referrerHost, item.deviceCategory, item.browserCategory],
              }))}
              nextOffset={pages.nextOffset}
              onNext={onNextViews}
            />
          ) : (
            <p className="text-sm leading-6 text-slate-600">No page views were stored for this page of the report.</p>
          )
        ) : activityView === "journeys" ? (
          <JourneyList journeys={pages.journeys} activeMs={pages.summary.activeMs} />
        ) : visitors.items.length > 0 ? (
          <ActivityTable
            title="Visitor days"
            columns={["Day", "First seen", "Last seen", "Source", "Landing page"]}
            rows={visitors.items.map((item) => ({
              cells: [
                item.day,
                londonTime.format(new Date(item.firstSeenAt)),
                londonTime.format(new Date(item.lastSeenAt)),
                SOURCE_LABEL[item.source],
                item.landingPath,
              ],
              sortValues: [item.day, item.firstSeenAt, item.lastSeenAt, item.source, item.landingPath],
            }))}
            nextOffset={visitors.nextOffset}
            onNext={onNextVisitors}
          />
        ) : (
          <p className="text-sm leading-6 text-slate-600">No visitor days were stored for this page of the report.</p>
        )}
      </div>
    );
  }
  return (
    <ActivityDashboard
      section={tab}
      onOpen={onOpen}
      visitors={visitors}
      pages={pages}
      today={today}
      todayVisitors={todayVisitors}
      todayPageViews={todayPageViews}
      monthVisitors={monthVisitors}
      previousVisitors={previousVisitors}
      previousPageViews={previousPageViews}
      countries={countries}
      countriesOther={countriesOther}
      countryState={countryState}
      selectedCountry={selectedCountry}
      onSelectCountry={onSelectCountry}
    />
  );
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <article className="rounded-lg border border-slate-200 bg-surface p-4">
      <h2 className="text-sm font-semibold text-navy-900">{label}</h2>
      <p className="mt-2 text-sm font-semibold text-slate-700">{value}</p>
      <p className="mt-2 text-sm leading-6 text-slate-600">{detail}</p>
    </article>
  );
}

function JourneyList({
  journeys,
  activeMs,
}: {
  journeys: VisitorJourney[] | undefined;
  activeMs: number | null | undefined;
}) {
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold text-navy-900">Consented journeys</h3>
      <p className="text-sm leading-6 text-slate-600">
        Active engagement in this report: {activeMs === undefined || activeMs === null ? "Not available" : `${Math.round(activeMs / 1000)} seconds`}.
        Country and lead association are not shown here.
      </p>
      {journeys === undefined ? (
        <p className="text-sm leading-6 text-slate-600">Individual journeys are not available from this response.</p>
      ) : journeys.length === 0 ? (
        <p className="text-sm leading-6 text-slate-600">No consented journeys were stored for this filter.</p>
      ) : (
        <div className="space-y-3">
          {journeys.map((journey) => (
            <details key={journey.reference} className="rounded-lg border border-slate-200 bg-surface px-4 py-3">
              <summary className="cursor-pointer text-sm font-semibold text-navy-900">
                {journey.reference}: {journey.pageViews} page views, {Math.round(journey.activeMs / 1000)} seconds active
              </summary>
              <dl className="mt-3 grid gap-2 text-sm text-slate-700 sm:grid-cols-2">
                <div>First seen {londonTime.format(new Date(journey.firstSeenAt))}</div>
                <div>Last seen {londonTime.format(new Date(journey.lastSeenAt))}</div>
                <div>Source {SOURCE_LABEL[journey.source]}</div>
                <div>Device {DEVICE_LABEL[journey.deviceCategory] ?? journey.deviceCategory}</div>
                <div>Browser {BROWSER_LABEL[journey.browserCategory] ?? journey.browserCategory}</div>
                <div>Operating system {journey.osCategory === "Not collected" ? "Not collected" : journey.osCategory}</div>
                <div>Country {journey.country}</div>
                <div>Lead {journey.lead}</div>
              </dl>
              <ol className="mt-3 space-y-1 text-sm text-slate-700">
                {journey.events.map((event, index) => (
                  <li key={`${event.occurredAt}-${event.pagePath}-${index}`}>
                    {londonTime.format(new Date(event.occurredAt))} {event.pagePath} {event.kind === "page_view" ? "page view" : event.kind === "engagement" ? "active time" : "action"}
                    {event.action ? ` ${ACTION_LABEL[event.action as keyof typeof ACTION_LABEL] ?? event.action}` : ""}
                    {event.activeMs !== undefined ? ` ${Math.round(event.activeMs / 1000)}s` : ""}
                  </li>
                ))}
              </ol>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

function ActivityTable({
  title,
  columns,
  rows,
  nextOffset,
  onNext,
}: {
  title: string;
  columns: string[];
  rows: Array<{ cells: string[]; sortValues: string[] }>;
  nextOffset: number | null;
  onNext: () => void;
}) {
  const [sort, setSort] = useState<{ index: number; direction: "asc" | "desc" } | null>(null);
  const ordered = sort
    ? [...rows].sort((left, right) => {
        const result = (left.sortValues[sort.index] ?? "").localeCompare(right.sortValues[sort.index] ?? "", "en", { numeric: true });
        return sort.direction === "asc" ? result : -result;
      })
    : rows;
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold text-navy-900">{title}</h3>
      <p className="text-xs text-slate-500">Column sorting applies to this page of results. Times are Europe/London.</p>
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200">
              {columns.map((column, index) => (
                <th key={column} scope="col" aria-sort={sort?.index === index ? (sort.direction === "asc" ? "ascending" : "descending") : "none"} className="px-3 py-3 font-semibold text-navy-900">
                  <button
                    type="button"
                    className="whitespace-nowrap font-semibold hover:text-accent"
                    onClick={() =>
                      setSort((current) =>
                        current?.index === index
                          ? { index, direction: current.direction === "asc" ? "desc" : "asc" }
                          : { index, direction: "asc" },
                      )
                    }
                  >
                    {column}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ordered.map((row, index) => (
              <tr key={`${title}-${index}`} className="border-b border-slate-100">
                {row.cells.map((cell, cellIndex) => (
                  <td key={`${title}-${index}-${cellIndex}`} className="whitespace-nowrap px-3 py-3 align-top text-slate-700">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {nextOffset !== null ? (
        <button type="button" className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold" onClick={onNext}>
          Next {title.toLowerCase()}
        </button>
      ) : null}
    </section>
  );
}

function inclusiveLondonRange(days: number, clock: Date): { start: string; end: string } {
  const end = londonDate(clock);
  return { start: addLondonDays(end, -(days - 1)), end };
}

function combine(left: string, right: string): Exclude<BoardStatus, "loading"> | "unauthorized" {
  if (left === "unauthorized" || right === "unauthorized") return "unauthorized";
  if (left === "forbidden" || right === "forbidden") return "forbidden";
  if (left === "unconfigured" || right === "unconfigured") return "unconfigured";
  if (left === "invalid_query" || right === "invalid_query" || left === "invalid_range" || right === "invalid_range") {
    return "invalid";
  }
  if (left === "ok" && right === "ok") return "ready";
  return "error";
}
