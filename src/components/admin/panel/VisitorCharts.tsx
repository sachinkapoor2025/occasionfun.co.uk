"use client";

import { useState, type ReactNode } from "react";
import { BarChart3, CalendarDays, CalendarRange, Eye, Globe, Info, Users } from "lucide-react";
import type { AggregateCountry, PageViewActivity, VisitorActivity } from "@/lib/admin/api";
import { londonDatesInclusive } from "@/lib/analytics/dates";
import { allowedPagePaths } from "@/lib/analytics/event-core";
import {
  alignTrend,
  countryPosition,
  deviceRows,
  filterCountries,
  mapPoint,
  pageVisitorLabel,
  pagesPerVisitor,
  periodComparison,
  presentCountries,
  trafficShares,
  type CountrySlice,
  type TrendPoint,
} from "@/lib/analytics/visitor-dashboard";

const PALETTE = ["#0b1f33", "#0f766e", "#1a4060", "#0d9488", "#64748b", "#12304a", "#94a3b8"];

export type VisitorSection = "overview" | "sources" | "pages" | "geography";

export function ActivityDashboard({
  section,
  onOpen,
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
}: {
  section: VisitorSection;
  onOpen: (section: VisitorSection) => void;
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
}) {
  const dates = londonDatesInclusive(visitors.period.start, visitors.period.end);
  const trend = alignTrend(dates, visitors.summary.daily, pages.summary.daily);
  const average = pagesPerVisitor(pages.summary.pageViews, visitors.summary.recordedVisitors);
  const visitorComparison = periodComparison(visitors.summary.recordedVisitors, previousVisitors);
  const viewComparison = periodComparison(pages.summary.pageViews, previousPageViews);
  const countryModel =
    countryState === "ready"
      ? presentCountries(
          (countries ?? []).map((item) => ({
            country: item.country,
            visits: item.visits,
            pageViews: item.pageViews,
          })),
          { visits: countriesOther?.visits ?? 0, pageViews: countriesOther?.pageViews ?? 0 },
        )
      : null;
  const visibleCountries = countryModel ? filterCountries(countryModel, selectedCountry) : null;
  const reached = countryReached(countryState, countries);
  const shares = pages.summary.sources ? trafficShares(pages.summary.sources) : null;

  return (
    <div className="space-y-4">
      {visitors.summary.truncated || pages.summary.truncated ? (
        <p className="text-sm leading-6 text-slate-600">
          This range has more records than the report can summarise. Narrow the dates before treating the totals as complete.
        </p>
      ) : null}
      {section === "overview" ? (
        <Overview
          visitors={visitors}
          pages={pages}
          today={today}
          todayVisitors={todayVisitors}
          todayPageViews={todayPageViews}
          monthVisitors={monthVisitors}
          average={average}
          reached={reached}
          visitorComparison={visitorComparison}
          viewComparison={viewComparison}
          trend={trend}
          shares={shares}
          countryModel={countryModel}
          countryState={countryState}
          onOpen={onOpen}
        />
      ) : null}
      {section === "sources" ? <Sources counts={pages.summary.sources} devices={pages.summary.devices} /> : null}
      {section === "pages" ? (
        <Pages pages={pages.summary.pages} otherPageViews={pages.summary.otherPageViews} total={pages.summary.pageViews} />
      ) : null}
      {section === "geography" ? (
        <CountryPanel
          state={countryState}
          model={countryModel}
          visible={visibleCountries}
          selected={selectedCountry}
          onSelect={onSelectCountry}
        />
      ) : null}
    </div>
  );
}

function Overview({
  visitors,
  pages,
  today,
  todayVisitors,
  todayPageViews,
  monthVisitors,
  average,
  reached,
  visitorComparison,
  viewComparison,
  trend,
  shares,
  countryModel,
  countryState,
  onOpen,
}: {
  visitors: VisitorActivity;
  pages: PageViewActivity;
  today: string;
  todayVisitors: number | null;
  todayPageViews: number | null;
  monthVisitors: number | null;
  average: number | null;
  reached: { value: string; detail: string };
  visitorComparison: { difference: number; percent: number | null } | null;
  viewComparison: { difference: number; percent: number | null } | null;
  trend: TrendPoint[] | null;
  shares: ReturnType<typeof trafficShares> | null;
  countryModel: ReturnType<typeof presentCountries> | null;
  countryState: "ready" | "unavailable";
  onOpen: (section: VisitorSection) => void;
}) {
  const topSources = (shares?.rows.filter((row) => row.count > 0) ?? [])
    .slice()
    .sort((left, right) => right.count - left.count)
    .slice(0, 3);
  const topPages = (pages.summary.pages ?? []).slice(0, 3);
  const topCountry = countryModel?.identified[0] ?? null;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi
          icon={<Users className="h-4 w-4" aria-hidden="true" />}
          label="Unique visitors"
          value={figure(visitors.summary.recordedVisitors)}
          detail="Consent-based visitors for the selected dates, page, and source. This is not total website visitors. Device and browser filters do not change this count."
          comparison={visitorComparison}
          extra={
            visitors.summary.returningVisitors === null
              ? undefined
              : `Returning visitors: ${visitors.summary.returningVisitors}. Their first consented day is before this period.`
          }
        />
        <Kpi
          icon={<Eye className="h-4 w-4" aria-hidden="true" />}
          label="Page views"
          value={figure(pages.summary.pageViews)}
          detail="Consent-based page views for the selected dates, page, source, device, and browser. Engagement events are not included."
          extra={
            pages.summary.activeMs === undefined
              ? "Active engagement is not available from this response."
              : pages.summary.activeMs === null
                ? "Active engagement could not be calculated."
                : `Active engagement: ${Math.round(pages.summary.activeMs / 1000)} seconds while pages were visible.`
          }
          comparison={viewComparison}
        />
        <Kpi
          icon={<CalendarDays className="h-4 w-4" aria-hidden="true" />}
          label="Visitors today"
          value={figure(todayVisitors)}
          detail={
            todayPageViews === null
              ? `Distinct visitors on ${today}, Europe/London. Page views for that date could not be calculated.`
              : `Distinct visitors on ${today}, Europe/London. ${todayPageViews} page views were stored that day.`
          }
        />
        <Kpi
          icon={<CalendarRange className="h-4 w-4" aria-hidden="true" />}
          label="Visitors this month"
          value={figure(monthVisitors)}
          detail="Distinct visitors from the first London day of this month through today."
        />
        <Kpi
          icon={<BarChart3 className="h-4 w-4" aria-hidden="true" />}
          label="Average pages per visitor"
          value={average === null ? "Unavailable" : String(average)}
          detail="Page views divided by distinct visitors. Unavailable when either total is incomplete or no visitor is stored."
        />
        <Kpi icon={<Globe className="h-4 w-4" aria-hidden="true" />} label="Countries reached" value={reached.value} detail={reached.detail} />
      </div>
      <TrendChart trend={trend} />
      <div className="grid gap-3 lg:grid-cols-3">
        <Summary
          title="Top traffic sources"
          action="View traffic sources"
          onOpen={() => onOpen("sources")}
          empty={shares ? undefined : "Traffic source totals were not included in this activity response."}
        >
          {topSources.length === 0 ? (
            <p className="text-sm text-slate-600">No source counts were stored for this period.</p>
          ) : (
            <ul className="space-y-1 text-sm text-slate-700">
              {topSources.map((row) => (
                <li key={row.id}>
                  {row.label}: {row.count}
                  {row.share === null ? "" : ` (${row.share}%)`}
                </li>
              ))}
            </ul>
          )}
        </Summary>
        <Summary
          title="Top visited pages"
          action="View pages"
          onOpen={() => onOpen("pages")}
          empty={pages.summary.pages ? undefined : "Page totals were not included in this activity response."}
        >
          {topPages.length === 0 ? (
            <p className="text-sm text-slate-600">No page totals were stored for this period.</p>
          ) : (
            <ul className="space-y-1 text-sm text-slate-700">
              {topPages.map((page) => (
                <li key={page.path}>
                  <PageLink path={page.path} /> · {page.pageViews} page views
                </li>
              ))}
            </ul>
          )}
        </Summary>
        <Summary title="Geography preview" action="View geography" onOpen={() => onOpen("geography")}>
          {countryState === "unavailable" ? (
            <p className="text-sm text-slate-600">Unavailable. Country counters could not be loaded.</p>
          ) : topCountry ? (
            <p className="text-sm text-slate-700">
              {topCountry.name}: {topCountry.visits} visitors
              {topCountry.share === null ? "" : ` (${topCountry.share}%)`}
            </p>
          ) : (
            <p className="text-sm text-slate-600">Not collected. These visits do not store a country.</p>
          )}
        </Summary>
      </div>
    </div>
  );
}

function Sources({
  counts,
  devices,
}: {
  counts: PageViewActivity["summary"]["sources"];
  devices: PageViewActivity["summary"]["devices"];
}) {
  const model = counts ? trafficShares(counts) : null;
  const plotted = model?.rows.filter((row) => row.count > 0) ?? [];
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <ChartFrame
        title="Traffic sources"
        subtitle="Stored source on each page view. Internal navigation is separate from external acquisition."
        empty={model && model.total > 0 ? undefined : counts ? "No traffic source counts were stored for this period." : "Traffic source totals were not included in this activity response."}
      >
        {model && model.total > 0 ? (
          <>
            <Donut
              segments={plotted.map((row) => ({ id: row.id, label: row.label, count: row.count }))}
              caption="Hover a segment to read its category, count, and share of all stored page views."
            />
            <ul className="mt-3 space-y-1 text-sm text-slate-700">
              {model.rows.map((row) => (
                <li key={row.id}>
                  {row.label}: {row.count}
                  {row.share === null ? "" : ` (${row.share}%)`}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs leading-5 text-slate-500">
              Percentages use all {model.total} stored page views. Other / unknown is only a source outside this list.
            </p>
            <div className="mt-4 border-t border-slate-200 pt-3">
              <h4 className="text-sm font-semibold text-navy-900">External acquisition</h4>
              <p className="mt-1 text-xs leading-5 text-slate-500">
                Internal navigation is excluded. Denominator: {model.externalTotal} external page views.
              </p>
              {model.externalTotal === 0 ? (
                <p className="mt-2 text-sm text-slate-600">Every stored page view in this period is internal navigation.</p>
              ) : (
                <ul className="mt-2 space-y-1 text-sm text-slate-700">
                  {model.rows
                    .filter((row) => row.id !== "internal")
                    .map((row) => (
                      <li key={row.id}>
                        {row.label}: {row.count}
                        {row.externalShare === null ? "" : ` (${row.externalShare}% of external)`}
                      </li>
                    ))}
                </ul>
              )}
            </div>
          </>
        ) : null}
      </ChartFrame>
      <ChartFrame
        title="Devices"
        subtitle="Stored device category."
        empty={devices ? undefined : "Device categories were not included in this activity response."}
      >
        {devices ? (
          <BarList
            rows={deviceRows(devices).map((row) => ({
              id: row.id,
              label: row.label,
              value: row.count,
              detail: `${row.count} page views`,
            }))}
          />
        ) : null}
      </ChartFrame>
    </div>
  );
}

function Pages({
  pages,
  otherPageViews,
  total,
}: {
  pages: PageViewActivity["summary"]["pages"];
  otherPageViews: number | null | undefined;
  total: number | null;
}) {
  const unavailable = (pages ?? []).some((page) => page.pageViews > 0 && page.visitors <= 0);
  return (
    <ChartFrame
      title="Most visited pages"
      subtitle="Share is of the page views in this report."
      empty={pages ? (pages.length === 0 ? "No page totals were stored for this period." : undefined) : "Page totals were not included in this activity response."}
    >
      {pages && pages.length > 0 ? (
        <>
          <BarList
            rows={pages.map((page, index) => {
              const share = total && total > 0 ? Math.round((page.pageViews / total) * 1000) / 10 : null;
              const visitors = pageVisitorLabel(page.pageViews, page.visitors);
              return {
                id: page.path,
                label: `${index + 1}. ${page.path}`,
                value: page.pageViews,
                detail: `${page.pageViews} page views${share === null ? "" : `, ${share}%`}. Visitors: ${visitors}`,
              };
            })}
          />
          {unavailable ? (
            <p className="mt-3 text-sm leading-6 text-slate-600">
              Page-level unique visitors are not available. The page-view summary does not include a visitor identifier, so a zero would not be a real count.
            </p>
          ) : null}
          {otherPageViews ? (
            <p className="mt-2 text-sm text-slate-600">{otherPageViews} page views are outside this ranked list.</p>
          ) : null}
        </>
      ) : null}
    </ChartFrame>
  );
}

function TrendChart({ trend }: { trend: TrendPoint[] | null }) {
  const [active, setActive] = useState<number | null>(null);
  if (!trend || trend.length === 0) {
    return (
      <ChartFrame
        title="Visitor trend"
        subtitle="Unique visitors and page views by London date."
        empty="Daily visitors and page views were not included in this activity response."
      />
    );
  }
  const width = 640;
  const height = 220;
  const pad = { left: 44, right: 12, top: 12, bottom: 36 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = Math.max(1, ...trend.flatMap((point) => [point.visitors, point.pageViews]));
  const xAt = (index: number) => pad.left + (trend.length === 1 ? innerW / 2 : (index / (trend.length - 1)) * innerW);
  const yAt = (value: number) => pad.top + innerH - (value / max) * innerH;
  const pathFor = (key: "visitors" | "pageViews") =>
    trend.map((point, index) => `${index === 0 ? "M" : "L"} ${xAt(index)} ${yAt(point[key])}`).join(" ");
  const ticks = [0, Math.round(max / 2), max].filter((tick, index, all) => all.indexOf(tick) === index);
  const labels = [0, Math.floor((trend.length - 1) / 2), trend.length - 1].filter(
    (index, position, all) => all.indexOf(index) === position,
  );
  const shown = trend[active ?? trend.length - 1] ?? trend[0];
  const band = Math.max(innerW / trend.length, 8);
  return (
    <ChartFrame title="Visitor trend" subtitle="Unique visitors and page views. The date axis is Europe/London.">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-56 w-full" role="img" aria-label="Unique visitors and page views by date">
        <text x="12" y="14" fontSize="11" fill="#475569">
          Count
        </text>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={width - pad.right} y1={yAt(tick)} y2={yAt(tick)} stroke="#e2e8f0" />
            <text x={pad.left - 6} y={yAt(tick) + 4} textAnchor="end" fontSize="11" fill="#475569">
              {tick}
            </text>
          </g>
        ))}
        <path d={pathFor("pageViews")} fill="none" stroke="#0f766e" strokeWidth="2" />
        <path d={pathFor("visitors")} fill="none" stroke="#0b1f33" strokeWidth="2" />
        {trend.map((point, index) => (
          <rect
            key={point.date}
            x={xAt(index) - band / 2}
            y={pad.top}
            width={band}
            height={innerH}
            fill="transparent"
            role="img"
            aria-label={`${point.date}: ${point.visitors} visitors, ${point.pageViews} page views.`}
            onMouseEnter={() => setActive(index)}
            onMouseLeave={() => setActive(null)}
            onFocus={() => setActive(index)}
            onBlur={() => setActive(null)}
          />
        ))}
        {labels.map((index) => (
          <text key={trend[index]?.date} x={xAt(index)} y={height - 16} textAnchor="middle" fontSize="11" fill="#475569">
            {formatLondonDay(trend[index]?.date ?? "")}
          </text>
        ))}
        <text x={pad.left + innerW / 2} y={height - 2} textAnchor="middle" fontSize="11" fill="#475569">
          Date, Europe/London
        </text>
      </svg>
      <div className="mt-2 flex flex-wrap gap-4 text-sm text-slate-700">
        <span className="inline-flex items-center gap-2">
          <span className="h-2 w-4 rounded-sm bg-navy-900" /> Unique visitors
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="h-2 w-4 rounded-sm bg-accent" /> Page views
        </span>
      </div>
      <p className="mt-2 text-sm text-slate-700">
        {shown?.date}: {shown?.visitors} visitors, {shown?.pageViews} page views.
      </p>
    </ChartFrame>
  );
}

function CountryPanel({
  state,
  model,
  visible,
  selected,
  onSelect,
}: {
  state: "ready" | "unavailable";
  model: ReturnType<typeof presentCountries> | null;
  visible: ReturnType<typeof presentCountries> | null;
  selected: string | null;
  onSelect: (code: string | null) => void;
}) {
  const plotted = model?.identified.filter((item) => countryPosition(item.country)) ?? [];
  const unplotted = model?.identified.filter((item) => !countryPosition(item.country)) ?? [];
  return (
    <section className="rounded-lg border border-slate-200 bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-navy-900">World traffic</h3>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Local schematic map. Only stored country codes are shown. Missing codes are not plotted and are not treated as zero.
          </p>
        </div>
        {selected ? (
          <button
            type="button"
            className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold text-navy-900"
            onClick={() => onSelect(null)}
          >
            Reset country filter
          </button>
        ) : null}
      </div>
      {state === "unavailable" || !model || !visible ? (
        <p className="mt-4 text-sm leading-6 text-slate-600">Country counters could not be loaded. No countries are highlighted.</p>
      ) : model.identified.length === 0 ? (
        <CountryEmpty unknown={model.unknown} />
      ) : (
        <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(16rem,0.8fr)]">
          <CountryMap slices={plotted} selected={selected} onSelect={onSelect} />
          <CountryDetail slices={visible.identified} others={visible.others} selected={selected} onSelect={onSelect} />
        </div>
      )}
      {model && model.identified.length > 0 && (model.unknown.visits > 0 || model.unknown.pageViews > 0) ? (
        <p className="mt-3 text-sm leading-6 text-slate-600">
          Unknown country traffic is separate: {model.unknown.pageViews} unique tab{" "}
          {model.unknown.pageViews === 1 ? "session" : "sessions"}
          {model.unknown.visits > 0 ? ` and ${model.unknown.visits} visits` : ""}. It is not shown as a country.
        </p>
      ) : null}
      {unplotted.length > 0 ? (
        <p className="mt-3 text-sm leading-6 text-slate-600">
          {unplotted.map((item) => item.name).join(", ")} {unplotted.length === 1 ? "has" : "have"} a stored country code but no map position in this dashboard.
        </p>
      ) : null}
    </section>
  );
}

function CountryEmpty({ unknown }: { unknown: { visits: number; pageViews: number } }) {
  return (
    <div className="mt-4 rounded-md border border-dashed border-slate-200 px-4 py-5">
      <h4 className="text-sm font-semibold text-navy-900">No country traffic to plot</h4>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        Consent-based visits do not store a country. The identifier-free counters for this period did not include a country code.
      </p>
      {unknown.visits > 0 || unknown.pageViews > 0 ? (
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Unknown country: {unknown.visits} visits and {unknown.pageViews} unique tab sessions. Those counters are not placed on the map.
        </p>
      ) : null}
    </div>
  );
}

/**
 * Original schematic continents on an equirectangular chart.
 * This is not traced from a third-party map and does not call a map service.
 */
function LocalWorldChart({ width, height }: { width: number; height: number }) {
  return (
    <g aria-hidden="true">
      <rect width={width} height={height} fill="#e7eef6" />
      {[0, 1, 2, 3].map((row) => (
        <line key={`row-${row}`} x1="0" x2={width} y1={(height / 4) * row} y2={(height / 4) * row} stroke="#d5e0ea" />
      ))}
      <ellipse cx="150" cy="95" rx="78" ry="48" fill="#d5e2d8" />
      <ellipse cx="200" cy="185" rx="36" ry="52" fill="#d5e2d8" />
      <ellipse cx="330" cy="85" rx="36" ry="30" fill="#d5e2d8" />
      <ellipse cx="345" cy="155" rx="42" ry="52" fill="#d5e2d8" />
      <ellipse cx="455" cy="105" rx="85" ry="48" fill="#d5e2d8" />
      <ellipse cx="530" cy="195" rx="42" ry="24" fill="#d5e2d8" />
    </g>
  );
}

function CountryMap({
  slices,
  selected,
  onSelect,
}: {
  slices: CountrySlice[];
  selected: string | null;
  onSelect: (code: string | null) => void;
}) {
  const [active, setActive] = useState<string | null>(null);
  const width = 640;
  const height = 280;
  const max = Math.max(...slices.map((item) => item.visits), 1);
  const hovered = slices.find((item) => item.country === active) ?? null;
  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-64 w-full rounded-md bg-[#e7eef6]" role="img" aria-label="Countries with stored traffic">
        <LocalWorldChart width={width} height={height} />
        {slices.map((item) => {
          const position = countryPosition(item.country);
          if (!position) return null;
          const plotted = mapPoint(position.longitude, position.latitude, width, height);
          return (
            <circle
              key={item.country}
              cx={plotted.x}
              cy={plotted.y}
              r={selected === item.country ? 9 : 6}
              fill="#0f766e"
              fillOpacity={0.35 + (item.visits / max) * 0.65}
              stroke="#0b1f33"
              role="button"
              aria-label={`${item.name}, ${item.visits} visitors, ${item.share === null ? "share unavailable" : `${item.share}%`}`}
              onMouseEnter={() => setActive(item.country)}
              onMouseLeave={() => setActive(null)}
              onClick={() => onSelect(selected === item.country ? null : item.country)}
            />
          );
        })}
      </svg>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        {hovered
          ? `${hovered.name}: ${hovered.visits} visitors, ${hovered.pageViews} unique tab sessions${hovered.share === null ? "" : `, ${hovered.share}%`}.`
          : "Hover a country to see its name, visitors, and share."}
      </p>
    </div>
  );
}

function CountryDetail({
  slices,
  others,
  selected,
  onSelect,
}: {
  slices: CountrySlice[];
  others: { visits: number; pageViews: number; share: number | null } | null;
  selected: string | null;
  onSelect: (code: string | null) => void;
}) {
  return (
    <ol className="space-y-2">
      {slices.map((item, index) => (
        <li key={item.country}>
          <button
            type="button"
            className="flex w-full items-center justify-between gap-3 rounded-md border border-slate-200 px-3 py-2 text-left text-sm hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            aria-pressed={selected === item.country}
            onClick={() => onSelect(selected === item.country ? null : item.country)}
          >
            <span className="font-semibold text-navy-900">
              {index + 1}. {item.name}
            </span>
            <span className="text-slate-600">
              {item.visits} visitors{item.share === null ? "" : `, ${item.share}%`}
            </span>
          </button>
        </li>
      ))}
      {others ? (
        <li>
          <button
            type="button"
            className="flex w-full items-center justify-between gap-3 rounded-md border border-slate-200 px-3 py-2 text-left text-sm"
            aria-pressed={selected === "others"}
            onClick={() => onSelect(selected === "others" ? null : "others")}
          >
            <span className="font-semibold text-navy-900">Others</span>
            <span className="text-slate-600">
              {others.visits} visitors{others.share === null ? "" : `, ${others.share}%`}
            </span>
          </button>
        </li>
      ) : null}
    </ol>
  );
}

function Kpi({
  icon,
  label,
  value,
  detail,
  comparison,
  extra,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  detail: string;
  comparison?: { difference: number; percent: number | null } | null;
  extra?: string;
}) {
  return (
    <article className="rounded-lg border border-slate-200 bg-surface p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 text-slate-500">
          {icon}
          <h3 className="text-xs font-semibold text-navy-900">{label}</h3>
        </div>
        <MetricTip label={label} text={detail} />
      </div>
      <p className="mt-2 font-display text-2xl text-navy-900">{value}</p>
      {comparison ? <p className="mt-1 text-xs leading-5 text-slate-600">{comparisonText(comparison)}</p> : null}
      {extra ? <p className="mt-1 text-xs leading-5 text-slate-600">{extra}</p> : null}
    </article>
  );
}

function MetricTip({ label, text }: { label: string; text: string }) {
  return (
    <span className="relative">
      <button type="button" className="peer rounded-full p-1 text-slate-500 hover:text-navy-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent" aria-label={`About ${label}`}>
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      <span role="tooltip" className="invisible absolute right-0 z-10 mt-1 w-56 rounded-md border border-slate-200 bg-surface p-2 text-xs leading-5 text-slate-700 shadow-sm peer-hover:visible peer-focus:visible">
        {text}
      </span>
    </span>
  );
}

function Summary({
  title,
  action,
  onOpen,
  empty,
  children,
}: {
  title: string;
  action: string;
  onOpen: () => void;
  empty?: string;
  children?: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-slate-200 bg-surface p-3">
      <h3 className="text-sm font-semibold text-navy-900">{title}</h3>
      <div className="mt-2 min-h-12">{empty ? <p className="text-sm text-slate-600">{empty}</p> : children}</div>
      <button type="button" className="mt-3 text-sm font-semibold text-accent" onClick={onOpen}>
        {action}
      </button>
    </section>
  );
}

function PageLink({ path }: { path: string }) {
  if (!allowedPagePaths().includes(path)) return <span>{path}</span>;
  return (
    <a className="font-semibold text-navy-900 underline-offset-2 hover:underline" href={path}>
      {path}
    </a>
  );
}

function ChartFrame({ title, subtitle, empty, children }: { title: string; subtitle?: string; empty?: string; children?: ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 bg-surface p-4">
      <h3 className="text-sm font-semibold text-navy-900">{title}</h3>
      {subtitle ? <p className="mt-1 text-xs leading-5 text-slate-500">{subtitle}</p> : null}
      {empty ? <p className="mt-3 text-sm leading-6 text-slate-600">{empty}</p> : children}
    </section>
  );
}

function Donut({
  segments,
  caption,
}: {
  segments: Array<{ id: string; label: string; count: number }>;
  caption: string;
}) {
  const [active, setActive] = useState<string | null>(null);
  const total = segments.reduce((sum, item) => sum + item.count, 0);
  if (total <= 0) return null;
  const hovered = segments.find((item) => item.id === active) ?? null;
  const paths = segments.map((item, index) => {
    const start =
      -Math.PI / 2 + segments.slice(0, index).reduce((sum, segment) => sum + (segment.count / total) * Math.PI * 2, 0);
    const sweep = (item.count / total) * Math.PI * 2;
    return { ...item, path: sweep >= Math.PI * 2 - 0.0001 ? "" : arcPath(120, 90, 58, start, start + sweep), color: PALETTE[index % PALETTE.length] ?? "#0b1f33" };
  });
  return (
    <div>
      <svg viewBox="0 0 240 180" className="mx-auto h-44 w-full max-w-xs" role="img" aria-label="Traffic source shares">
        {paths.map((item) =>
          item.path ? (
            <path
              key={item.id}
              d={item.path}
              fill={item.color}
              onMouseEnter={() => setActive(item.id)}
              onMouseLeave={() => setActive(null)}
            >
              <title>
                {item.label}: {item.count} ({Math.round((item.count / total) * 1000) / 10}%)
              </title>
            </path>
          ) : (
            <circle
              key={item.id}
              cx="120"
              cy="90"
              r="58"
              fill={item.color}
              onMouseEnter={() => setActive(item.id)}
              onMouseLeave={() => setActive(null)}
            >
              <title>
                {item.label}: {item.count} ({Math.round((item.count / total) * 1000) / 10}%)
              </title>
            </circle>
          ),
        )}
        <circle cx="120" cy="90" r="34" fill="#ffffff" />
      </svg>
      <p className="text-sm leading-6 text-slate-600">
        {hovered ? `${hovered.label}: ${hovered.count} (${Math.round((hovered.count / total) * 1000) / 10}%)` : caption}
      </p>
    </div>
  );
}

function arcPath(cx: number, cy: number, radius: number, start: number, end: number): string {
  const startPoint = { x: cx + radius * Math.cos(start), y: cy + radius * Math.sin(start) };
  const endPoint = { x: cx + radius * Math.cos(end), y: cy + radius * Math.sin(end) };
  const large = end - start > Math.PI ? 1 : 0;
  return `M ${cx} ${cy} L ${startPoint.x} ${startPoint.y} A ${radius} ${radius} 0 ${large} 1 ${endPoint.x} ${endPoint.y} Z`;
}

function BarList({ rows }: { rows: Array<{ id: string; label: string; value: number; detail: string }> }) {
  const [active, setActive] = useState<string | null>(null);
  const max = Math.max(...rows.map((row) => row.value), 1);
  const hovered = rows.find((row) => row.id === active) ?? null;
  return (
    <div className="mt-3 space-y-3">
      {rows.map((row) => (
        <div key={row.id} onMouseEnter={() => setActive(row.id)} onMouseLeave={() => setActive(null)}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="font-semibold text-navy-900">{row.label}</span>
            <span className="text-right text-slate-600">{row.detail}</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-slate-100">
            <div className="h-2 rounded-full bg-accent" style={{ width: `${Math.max((row.value / max) * 100, row.value > 0 ? 2 : 0)}%` }} />
          </div>
        </div>
      ))}
      <p className="text-sm leading-6 text-slate-600">{hovered ? hovered.detail : "Hover a bar to read its values."}</p>
    </div>
  );
}

function comparisonText(comparison: { difference: number; percent: number | null }): string {
  const change =
    comparison.difference === 0
      ? "No change from the previous period of the same length."
      : `${Math.abs(comparison.difference)} ${comparison.difference > 0 ? "more" : "fewer"} than the previous period of the same length.`;
  return comparison.percent === null ? change : `${change} ${comparison.percent}% compared with that earlier total.`;
}

function figure(value: number | null): string {
  if (value === null) return "Unavailable";
  return String(value);
}

function countryReached(
  state: "ready" | "unavailable",
  countries: AggregateCountry[] | null,
): { value: string; detail: string } {
  if (state === "unavailable") {
    return {
      value: "Unavailable",
      detail: "The country counters could not be read. Consent-based visits do not store a country.",
    };
  }
  const codes = new Set(
    (countries ?? [])
      .filter((item) => /^[A-Z]{2}$/.test(item.country) && item.country !== "ZZ" && (item.visits > 0 || item.pageViews > 0))
      .map((item) => item.country),
  );
  if (codes.size === 0) {
    return {
      value: "Not collected",
      detail: "Consent-based visits do not store a country, and this period has no identified country code. Unknown-country counters are not shown as zero countries.",
    };
  }
  return {
    value: String(codes.size),
    detail: "Distinct stored country codes for unique tab sessions. Unknown country is kept apart from those codes.",
  };
}

function formatLondonDay(date: string): string {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const [, month, day] = date.split("-");
  const monthIndex = Number(month) - 1;
  if (!day || monthIndex < 0 || monthIndex > 11) return date;
  return `${Number(day)} ${months[monthIndex]}`;
}
