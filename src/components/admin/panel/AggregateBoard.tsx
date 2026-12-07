"use client";

import { useEffect, useState } from "react";
import { currentAccessToken } from "@/lib/admin/auth";
import {
  fetchAggregateSummary,
  type AggregateRangeReason,
  type AggregateReport,
} from "@/lib/admin/api";
import { addLondonDays, londonDate, reportingWindow, validateReportRange } from "@/lib/analytics/dates";

const RANGE_MESSAGE: Record<AggregateRangeReason, string> = {
  invalid_date: "Enter a real start and end date.",
  inverted: "The end date is before the start date.",
  outside_window: "Dates must fall inside the latest 90 London dates.",
  too_long: "The range cannot be longer than 90 London dates.",
};

const PERIOD_OPTIONS = [
  { id: "7", label: "Last 7 days", days: 7 },
  { id: "15", label: "Last 15 days", days: 15 },
  { id: "30", label: "Last 30 days", days: 30 },
  { id: "90", label: "Last 90 days", days: 90 },
  { id: "custom", label: "Custom date range", days: null },
] as const;

type PeriodChoice = (typeof PERIOD_OPTIONS)[number]["id"];
type PageSize = 10 | 20 | 30;

const PAGE_SIZES: readonly PageSize[] = [10, 20, 30];

type BoardState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "forbidden" }
  | { status: "unconfigured" }
  | { status: "ready"; report: AggregateReport };

type TableRow = Array<string | number>;

export function AggregateBoard({
  onUnauthorised,
  now = () => new Date(),
  measurementEnabled = false,
}: {
  onUnauthorised: () => void;
  now?: () => Date;
  measurementEnabled?: boolean;
}) {
  const [clock] = useState(() => now());
  const allowed = reportingWindow(clock);
  const initial = inclusiveLondonRange(7, clock);
  const [choice, setChoice] = useState<PeriodChoice>("7");
  const [draftStart, setDraftStart] = useState(initial.start);
  const [draftEnd, setDraftEnd] = useState(initial.end);
  const [applied, setApplied] = useState(initial);
  const [rangeError, setRangeError] = useState<AggregateRangeReason | null>(null);
  const [pageSize, setPageSize] = useState<PageSize>(10);
  const [reload, setReload] = useState(0);
  const [fetched, setFetched] = useState<{ key: string; state: Exclude<BoardState, { status: "loading" }> } | null>(
    null,
  );
  const requestKey = `${applied.start}\u0000${applied.end}\u0000${reload}`;
  const state: BoardState = fetched?.key === requestKey ? fetched.state : { status: "loading" };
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
      const result = await fetchAggregateSummary(access.token, applied);
      if (cancelled) return;
      if (result.status === "unauthorized") {
        onUnauthorised();
        return;
      }
      if (result.status === "forbidden") {
        setFetched({ key, state: { status: "forbidden" } });
        return;
      }
      if (result.status === "unconfigured") {
        setFetched({ key, state: { status: "unconfigured" } });
        return;
      }
      if (result.status === "invalid_range") {
        setRangeError(result.reason);
        setFetched({ key, state: { status: "error" } });
        return;
      }
      if (result.status !== "ok") {
        setFetched({ key, state: { status: "error" } });
        return;
      }
      setFetched({ key, state: { status: "ready", report: result.report } });
    })();
    return () => {
      cancelled = true;
    };
  }, [applied, onUnauthorised, requestKey]);

  function selectChoice(next: PeriodChoice) {
    setChoice(next);
    if (next === "custom") return;
    const option = PERIOD_OPTIONS.find((item) => item.id === next);
    if (!option?.days) return;
    const range = inclusiveLondonRange(option.days, clock);
    const valid = validateReportRange(range.start, range.end, clock);
    if (!valid.ok) {
      setRangeError(valid.reason);
      return;
    }
    setRangeError(null);
    setDraftStart(valid.start);
    setDraftEnd(valid.end);
    setApplied({ start: valid.start, end: valid.end });
  }

  function changeCustomDate(field: "start" | "end", value: string) {
    const start = field === "start" ? value : draftStart;
    const end = field === "end" ? value : draftEnd;
    if (field === "start") setDraftStart(value);
    else setDraftEnd(value);
    const range = validateReportRange(start, end, clock);
    if (!range.ok) {
      setRangeError(range.reason);
      return;
    }
    setRangeError(null);
    setApplied({ start: range.start, end: range.end });
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
        <div>
          <h2 className="font-display text-2xl text-navy-900">Aggregate Analytics</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">
            Unique tab sessions by country for each Europe/London day. Each tab counts once for a country on that day.
          </p>
        </div>
        <div className="w-full space-y-3 xl:max-w-xl">
          <div className="flex justify-end">
            <button
              type="button"
              className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold text-navy-900"
              onClick={() => setReload((value) => value + 1)}
            >
              Refresh
            </button>
          </div>
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-navy-900 xl:text-right">Reporting period</legend>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap xl:justify-end">
          {PERIOD_OPTIONS.map((option) => (
            <label
              key={option.id}
              className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm ${
                choice === option.id ? "border-navy-900 font-semibold text-navy-900" : "border-slate-200 text-slate-700"
              }`}
            >
              <input
                type="radio"
                name="reporting-period"
                value={option.id}
                checked={choice === option.id}
                onChange={() => selectChoice(option.id)}
              />
              {option.label}
            </label>
          ))}
            </div>
            {choice === "custom" ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end xl:justify-end">
                <DateField
                  label="Start date, London"
                  value={draftStart}
                  min={allowed.start}
                  max={allowed.end}
                  onChange={(value) => changeCustomDate("start", value)}
                />
                <DateField
                  label="End date, London"
                  value={draftEnd}
                  min={allowed.start}
                  max={allowed.end}
                  onChange={(value) => changeCustomDate("end", value)}
                />
              </div>
            ) : null}
          </fieldset>
        </div>
      </header>
      <p className="text-sm leading-6 text-slate-600">
        {choiceLabel}, {applied.start} to {applied.end}, Europe/London.
      </p>
      {rangeError ? <p className="text-sm font-semibold text-navy-900">{RANGE_MESSAGE[rangeError]}</p> : null}
      {state.status === "loading" ? <p className="text-sm text-slate-600">Loading aggregate counts…</p> : null}
      {state.status === "error" ? (
        <p className="text-sm leading-6 text-slate-600">The aggregate report could not be loaded.</p>
      ) : null}
      {state.status === "forbidden" ? (
        <p className="text-sm leading-6 text-slate-600">This account cannot read aggregate reports.</p>
      ) : null}
      {state.status === "unconfigured" ? (
        <p className="text-sm leading-6 text-slate-600">
          The administration API is not configured, so no aggregate report was requested.
        </p>
      ) : null}
      {state.status === "ready" ? (
        <ReportView
          report={state.report}
          pageSize={pageSize}
          onPageSize={setPageSize}
          measurementEnabled={measurementEnabled}
        />
      ) : null}
      {state.status === "error" ? (
        <button type="button" className="text-sm font-semibold text-accent" onClick={() => setReload((value) => value + 1)}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

function inclusiveLondonRange(days: number, clock: Date): { start: string; end: string } {
  const end = londonDate(clock);
  return { start: addLondonDays(end, -(days - 1)), end };
}

function reportHasStoredCounts(report: AggregateReport): boolean {
  if (report.pageViews > 0) return true;
  if (report.daily.some((day) => day.pageViews > 0)) return true;
  return report.countries.some((country) => country.pageViews > 0);
}

function ReportView({
  report,
  pageSize,
  onPageSize,
  measurementEnabled,
}: {
  report: AggregateReport;
  pageSize: PageSize;
  onPageSize: (size: PageSize) => void;
  measurementEnabled: boolean;
}) {
  const stored = reportHasStoredCounts(report);
  const verifiedCountries = report.countries.filter(
    (country) => country.country !== "ZZ" && country.unknown !== true && country.pageViews > 0,
  );
  const verifiedTotal = verifiedCountries.reduce((sum, country) => sum + country.pageViews, 0);
  const countryRows = verifiedCountries.map((country) => [
    country.name ?? country.country,
    country.country,
    country.pageViews,
    formatShare(verifiedTotal > 0 ? Math.round((country.pageViews / verifiedTotal) * 1000) / 10 : 0),
  ]);
  const dailyRows = stored
    ? report.daily
        .filter((day) => day.pageViews > 0 || day.partial)
        .map((day) => [day.date, day.pageViews, day.partial ? "Partial" : "Complete"])
    : [];
  const tableCount = [dailyRows, countryRows].filter((rows) => rows.length > 0).length;
  const disabled = !measurementEnabled && !stored;
  const unknown = report.countries.find((country) => country.unknown === true && country.pageViews > 0);

  return (
    <div className="space-y-6">
      {disabled ? (
        <section className="rounded-lg border border-slate-200 bg-surface px-4 py-5">
          <h3 className="text-sm font-semibold text-navy-900">Aggregate measurement is currently disabled.</h3>
          <ul className="mt-3 space-y-1 text-sm leading-6 text-slate-600">
            <li>Reporting infrastructure is installed.</li>
            <li>No aggregate measurements have been collected.</li>
            <li>Country counts appear after measurement is approved and CloudFront can supply a verified country.</li>
          </ul>
        </section>
      ) : null}
      {stored || measurementEnabled ? (
        <Metric
          label="Unique tab sessions"
          value={report.pageViews}
          detail="Unique tab sessions in this London date range. Each tab counts once for a country on a London day."
        />
      ) : null}
      {!stored && measurementEnabled ? (
        <p className="rounded-lg border border-dashed border-slate-200 bg-surface px-4 py-5 text-sm leading-6 text-slate-600">
          No analytics data available for this period.
        </p>
      ) : null}
      {stored && report.partialDates.length > 0 ? (
        <p className="text-sm leading-6 text-slate-600">
          Some dates are partial because a counter had reached its retention time: {report.partialDates.join(", ")}.
        </p>
      ) : null}
      {unknown ? (
        <p className="text-sm leading-6 text-slate-600">
          Unknown is kept apart from verified country totals. It counts {unknown.pageViews} unique tab{" "}
          {unknown.pageViews === 1 ? "session" : "sessions"} whose country could not be verified.
        </p>
      ) : null}
      {tableCount > 0 ? (
        <label className="block text-sm font-semibold text-navy-900">
          Rows per page
          <select
            className="mt-1 block w-full rounded-md border border-slate-200 bg-surface px-3 py-2 text-sm sm:w-auto"
            value={pageSize}
            onChange={(event) => onPageSize(Number(event.target.value) as PageSize)}
          >
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <DataTable
        title="Countries"
        columns={["Country", "Country code", "Unique tab sessions", "Percentage"]}
        rows={countryRows}
        pageSize={pageSize}
        resetKey={`${report.period.start}:${report.period.end}:${pageSize}`}
      />
      <DataTable
        title="Daily traffic"
        columns={["London date", "Unique tab sessions", "Retention"]}
        rows={dailyRows}
        pageSize={pageSize}
        resetKey={`${report.period.start}:${report.period.end}:${pageSize}:daily`}
      />
    </div>
  );
}

function formatShare(value: number): string {
  return Number.isInteger(value) ? `${value}%` : `${value.toFixed(1)}%`;
}

function Metric({ label, value, detail }: { label: string; value: number; detail: string }) {
  return (
    <article className="rounded-lg border border-slate-200 bg-surface p-4">
      <h2 className="text-sm font-semibold text-navy-900">{label}</h2>
      <p className="mt-2 text-sm font-semibold text-slate-700">{value}</p>
      <p className="mt-2 text-sm leading-6 text-slate-600">{detail}</p>
    </article>
  );
}

function DataTable({
  title,
  columns,
  rows,
  pageSize,
  resetKey,
}: {
  title: string;
  columns: string[];
  rows: TableRow[];
  pageSize: PageSize;
  resetKey: string;
}) {
  if (rows.length === 0) return null;
  return <PagedTable key={resetKey} title={title} columns={columns} rows={rows} pageSize={pageSize} />;
}

function PagedTable({
  title,
  columns,
  rows,
  pageSize,
}: {
  title: string;
  columns: string[];
  rows: TableRow[];
  pageSize: PageSize;
}) {
  const [page, setPage] = useState(1);
  const totalPages = Math.ceil(rows.length / pageSize);
  const currentPage = Math.min(page, totalPages);
  const start = (currentPage - 1) * pageSize;
  const visible = rows.slice(start, start + pageSize);

  return (
    <section className="space-y-3">
      <h2 className="font-display text-2xl text-navy-900">{title}</h2>
      <div className="overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-navy-900">
              {columns.map((column) => (
                <th key={column} className="py-2 pr-4 font-semibold">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={String(row[0])} className="border-b border-slate-100">
                {row.map((cell, index) => (
                  <td key={`${row[0]}-${index}`} className="py-2 pr-4">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <button
          type="button"
          className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold text-navy-900 disabled:opacity-50"
          aria-label={`${title} previous page`}
          disabled={currentPage <= 1}
          onClick={() => setPage(currentPage - 1)}
        >
          Previous
        </button>
        <p className="text-sm leading-6 text-slate-600">
          {title} page {currentPage} of {totalPages}
        </p>
        <button
          type="button"
          className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold text-navy-900 disabled:opacity-50"
          aria-label={`${title} next page`}
          disabled={currentPage >= totalPages}
          onClick={() => setPage(currentPage + 1)}
        >
          Next
        </button>
      </div>
    </section>
  );
}

function DateField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: string;
  min: string;
  max: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="text-sm font-semibold text-navy-900">
      {label}
      <input
        type="date"
        className="mt-1 block w-full rounded-md border border-slate-200 bg-surface px-3 py-2 text-sm"
        value={value}
        min={min}
        max={max}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
