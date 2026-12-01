"use client";

import { useState, type ReactNode } from "react";
import type { AggregateCountry, PageViewActivity, VisitorActivity } from "@/lib/admin/api";
import { londonDatesInclusive } from "@/lib/analytics/dates";
import {
  DEVICE_LABEL,
  TRAFFIC_BUCKET_LABEL,
  TRAFFIC_BUCKETS,
  alignTrend,
  countryPosition,
  deviceRows,
  filterCountries,
  mapPoint,
  otherSourceDetail,
  pagesPerVisitor,
  periodComparison,
  presentCountries,
  trafficBuckets,
  type CountrySlice,
} from "@/lib/analytics/visitor-dashboard";

const PALETTE = ["#0b1f33", "#0f766e", "#1a4060", "#0d9488", "#64748b", "#12304a"];

export function ActivityDashboard({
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
  const reached = countryReached(countryState, countryModel);

  return (
    <div className="space-y-6">
      {visitors.summary.truncated || pages.summary.truncated ? (
        <p className="text-sm leading-6 text-slate-600">
          This range has more records than the report can summarise. Narrow the dates before treating the totals as complete.
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Kpi
          label="Total unique visitors"
          value={figure(visitors.summary.recordedVisitors)}
          detail="Distinct visitors with an analytics consent record in this London period."
          comparison={visitorComparison}
          series={trend?.map((point) => point.visitors)}
        />
        <Kpi
          label="Total page views"
          value={figure(pages.summary.pageViews)}
          detail="Consent-based page views in this London period."
          comparison={viewComparison}
          series={trend?.map((point) => point.pageViews)}
        />
        <Kpi
          label="Visitors today"
          value={figure(todayVisitors)}
          detail={
            todayPageViews === null
              ? `Distinct visitors on ${today}, Europe/London. Page views for that date could not be calculated.`
              : `Distinct visitors on ${today}, Europe/London. ${todayPageViews} page views were stored that day.`
          }
        />
        <Kpi
          label="Visitors this month"
          value={figure(monthVisitors)}
          detail="Distinct visitors from the first London day of this month through today."
        />
        <Kpi label="Countries reached" value={reached.value} detail={reached.detail} />
        <Kpi
          label="Average pages per visitor"
          value={average === null ? "Could not be calculated" : String(average)}
          detail="Page views divided by distinct visitors. Shown only when both totals are complete and at least one visitor is stored."
        />
        {visitors.summary.returningVisitors !== null ? (
          <Kpi
            label="Returning visitors"
            value={String(visitors.summary.returningVisitors)}
            detail="Visitors whose first consented day is before this period."
          />
        ) : null}
      </div>
      <TrendChart trend={trend} />
      <div className="grid gap-4 xl:grid-cols-2">
        <SourceChart counts={pages.summary.sources} />
        <DeviceChart counts={pages.summary.devices} />
      </div>
      <PageChart pages={pages.summary.pages} otherPageViews={pages.summary.otherPageViews} />
      <CountryPanel
        state={countryState}
        model={countryModel}
        visible={visibleCountries}
        selected={selectedCountry}
        onSelect={onSelectCountry}
      />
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
  if (value === null) return "Could not be calculated";
  return String(value);
}

function countryReached(
  state: "ready" | "unavailable",
  model: ReturnType<typeof presentCountries> | null,
): { value: string; detail: string } {
  if (state === "unavailable" || !model) {
    return {
      value: "Could not be loaded",
      detail: "The country counters could not be read. Consent-based visits do not store a country.",
    };
  }
  if (model.identifiedVisitors === 0 && model.unknown.visits === 0 && model.unknown.pageViews === 0) {
    return {
      value: "Not collected",
      detail: "Consent-based visits do not store a country, and this period has no identifier-free country counters.",
    };
  }
  if (model.identified.length === 0) {
    return {
      value: "Not identified",
      detail: "Stored country counters are only the unknown bucket. No country is plotted.",
    };
  }
  if (model.others) {
    return {
      value: `At least ${model.identified.length}`,
      detail: "Named countries only. Smaller counters are grouped, so the exact number of countries is not known.",
    };
  }
  return {
    value: String(model.identified.length),
    detail: "Countries with an identifier-free visit or page-view counter. Unknown country is excluded.",
  };
}

function Kpi({
  label,
  value,
  detail,
  comparison,
  series,
}: {
  label: string;
  value: string;
  detail: string;
  comparison?: { difference: number; percent: number | null } | null;
  series?: number[];
}) {
  return (
    <article className="rounded-lg border border-slate-200 bg-surface p-4">
      <h3 className="text-sm font-semibold text-navy-900">{label}</h3>
      <p className="mt-2 font-display text-3xl text-navy-900">{value}</p>
      {series && series.length > 1 ? <Sparkline values={series} /> : null}
      {comparison ? <p className="mt-2 text-sm leading-6 text-slate-600">{comparisonText(comparison)}</p> : null}
      <p className="mt-2 text-sm leading-6 text-slate-600">{detail}</p>
    </article>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(...values, 1);
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * 100;
      const y = 24 - (value / max) * 20;
      return `${x},${y}`;
    })
    .join(" ");
  return (
    <svg viewBox="0 0 100 28" className="mt-3 h-8 w-full" role="img" aria-label="Trend across the selected dates">
      <polyline fill="none" stroke="#0f766e" strokeWidth="2" points={points} />
    </svg>
  );
}

function TrendChart({ trend }: { trend: ReturnType<typeof alignTrend> }) {
  const [active, setActive] = useState<number | null>(null);
  return (
    <section className="rounded-lg border border-slate-200 bg-surface p-4">
      <h3 className="text-sm font-semibold text-navy-900">Visitor trends</h3>
      <p className="mt-1 text-sm leading-6 text-slate-600">Each point is one Europe/London date in the selected range.</p>
      {!trend ? (
        <p className="mt-4 text-sm leading-6 text-slate-600">Daily visitors and page views were not included in this activity response.</p>
      ) : (
        <TrendDrawing trend={trend} active={active} onActive={setActive} />
      )}
    </section>
  );
}

function TrendDrawing({
  trend,
  active,
  onActive,
}: {
  trend: NonNullable<ReturnType<typeof alignTrend>>;
  active: number | null;
  onActive: (index: number | null) => void;
}) {
  const width = 640;
  const height = 220;
  const max = Math.max(...trend.flatMap((point) => [point.visitors, point.pageViews]), 1);
  const point = (value: number, index: number) => {
    const x = trend.length === 1 ? width / 2 : (index / (trend.length - 1)) * (width - 24) + 12;
    const y = height - 24 - (value / max) * (height - 40);
    return { x, y };
  };
  const line = (key: "visitors" | "pageViews") =>
    trend.map((item, index) => {
      const plotted = point(item[key], index);
      return `${plotted.x},${plotted.y}`;
    }).join(" ");
  const selected = trend[active ?? trend.length - 1] ?? null;
  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="mt-4 h-56 w-full" role="img" aria-label="Daily visitors and page views">
        <polyline fill="none" stroke="#0b1f33" strokeWidth="2" points={line("pageViews")} />
        <polyline fill="none" stroke="#0f766e" strokeWidth="2" points={line("visitors")} />
        {trend.map((item, index) => {
          const visitors = point(item.visitors, index);
          const views = point(item.pageViews, index);
          return (
            <g key={item.date} onMouseEnter={() => onActive(index)} onMouseLeave={() => onActive(null)}>
              <circle cx={views.x} cy={views.y} r="4" fill="#0b1f33" />
              <circle cx={visitors.x} cy={visitors.y} r="4" fill="#0f766e" />
            </g>
          );
        })}
      </svg>
      <p className="mt-2 text-sm text-slate-600">
        <span className="mr-4">Visitors</span>
        <span>Page views</span>
      </p>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        {selected
          ? `${selected.date}: ${selected.visitors} visitors, ${selected.pageViews} page views.`
          : "Hover a date to see that day’s visitors and page views."}
      </p>
    </div>
  );
}

function SourceChart({ counts }: { counts: PageViewActivity["summary"]["sources"] }) {
  if (!counts) {
    return (
      <ChartFrame title="Traffic sources" empty="Traffic sources were not included in this activity response." />
    );
  }
  const buckets = trafficBuckets(counts);
  const detail = otherSourceDetail(counts);
  const segments = TRAFFIC_BUCKETS.filter((bucket) => buckets[bucket] > 0).map((bucket) => ({
    id: bucket,
    label: TRAFFIC_BUCKET_LABEL[bucket],
    count: buckets[bucket],
  }));
  return (
    <ChartFrame title="Traffic sources">
      {segments.length === 0 ? (
        <p className="mt-4 text-sm leading-6 text-slate-600">No consent-based page views have a traffic source in this period.</p>
      ) : (
        <Donut segments={segments} />
      )}
      <p className="mt-3 text-sm leading-6 text-slate-600">
        Direct, organic search, referral, and social come from the stored source. Internal ({detail.internal}) and campaign (
        {detail.campaign}) are grouped as Other. Missing referrers are not guessed.
      </p>
    </ChartFrame>
  );
}

function DeviceChart({ counts }: { counts: PageViewActivity["summary"]["devices"] }) {
  if (!counts) {
    return <ChartFrame title="Device distribution" empty="Device categories were not included in this activity response." />;
  }
  const rows = deviceRows(counts).filter((row) => row.count > 0);
  return (
    <ChartFrame title="Device distribution">
      {rows.length === 0 ? (
        <p className="mt-4 text-sm leading-6 text-slate-600">No consent-based page views have a device category in this period.</p>
      ) : (
        <BarList
          rows={rows.map((row) => ({
            id: row.id,
            label: row.id === "other" ? DEVICE_LABEL.other : row.label,
            value: row.count,
            detail: `${row.count} page views`,
          }))}
        />
      )}
      <p className="mt-3 text-sm leading-6 text-slate-600">Unknown is the stored “other” category. Operating system is not collected.</p>
    </ChartFrame>
  );
}

function PageChart({
  pages,
  otherPageViews,
}: {
  pages: PageViewActivity["summary"]["pages"];
  otherPageViews: number | undefined;
}) {
  if (!pages) {
    return <ChartFrame title="Most visited pages" empty="Page totals were not included in this activity response." />;
  }
  return (
    <ChartFrame title="Most visited pages">
      {pages.length === 0 ? (
        <p className="mt-4 text-sm leading-6 text-slate-600">No consent-based page views were stored in this period.</p>
      ) : (
        <BarList
          rows={pages.map((page) => ({
            id: page.path,
            label: page.path,
            value: page.pageViews,
            detail: `${page.pageViews} page views, ${page.visitors} visitors`,
          }))}
        />
      )}
      {otherPageViews ? (
        <p className="mt-3 text-sm leading-6 text-slate-600">
          {otherPageViews} further page views are outside this chart. Their visitor count is omitted so visitors are not counted twice.
        </p>
      ) : null}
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
  const plotted = (visible?.identified ?? []).filter((item) => countryPosition(item.country));
  const unplotted = (visible?.identified ?? []).filter((item) => !countryPosition(item.country));
  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-surface p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold text-navy-900">World traffic</h3>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">
            Markers use identifier-free country counters. Consent-based visitor and page charts cannot be filtered by country
            because those records do not store one.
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
        <p className="text-sm leading-6 text-slate-600">Country counters could not be loaded. No countries are highlighted.</p>
      ) : model.identified.length === 0 ? (
        <CountryEmpty unknown={model.unknown} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(16rem,0.8fr)]">
          <CountryMap slices={plotted} selected={selected} onSelect={onSelect} />
          <div>
            <Donut
              segments={[
                ...visible.identified.map((item) => ({
                  id: item.country,
                  label: item.name,
                  count: item.visits,
                })),
                ...(visible.others && visible.others.visits > 0
                  ? [{ id: "others", label: "Others", count: visible.others.visits }]
                  : []),
              ]}
              onSelect={onSelect}
              selected={selected}
            />
            <CountryDetail slices={visible.identified} others={visible.others} selected={selected} onSelect={onSelect} />
          </div>
        </div>
      )}
      {unplotted.length > 0 ? (
        <p className="text-sm leading-6 text-slate-600">
          {unplotted.map((item) => item.name).join(", ")} {unplotted.length === 1 ? "has" : "have"} a stored country code but no map position in this dashboard.
        </p>
      ) : null}
    </section>
  );
}

function CountryEmpty({ unknown }: { unknown: { visits: number; pageViews: number } }) {
  return (
    <div className="rounded-md border border-dashed border-slate-200 px-4 py-6">
      <h4 className="text-sm font-semibold text-navy-900">No country traffic to plot</h4>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        Consent-based visits do not store a country. The identifier-free counters for this period did not include a country code.
      </p>
      {unknown.visits > 0 || unknown.pageViews > 0 ? (
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Unknown country: {unknown.visits} visits and {unknown.pageViews} page views. Those counters are not placed on the map.
        </p>
      ) : null}
    </div>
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
  const height = 320;
  const max = Math.max(...slices.map((item) => item.visits), 1);
  const hovered = slices.find((item) => item.country === active) ?? null;
  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-72 w-full rounded-md bg-[#e7eef6]" role="img" aria-label="Countries with stored traffic">
        {[0, 1, 2, 3].map((row) => (
          <line key={`row-${row}`} x1="0" x2={width} y1={(height / 4) * row} y2={(height / 4) * row} stroke="#d5e0ea" />
        ))}
        {slices.map((item) => {
          const position = countryPosition(item.country);
          if (!position) return null;
          const plotted = mapPoint(position.longitude, position.latitude, width, height);
          const strength = 0.35 + (item.visits / max) * 0.65;
          return (
            <circle
              key={item.country}
              cx={plotted.x}
              cy={plotted.y}
              r={selected === item.country ? 9 : 6}
              fill="#0f766e"
              fillOpacity={strength}
              stroke="#0b1f33"
              role="button"
              aria-label={`${item.name}, ${item.visits} visitors, ${item.pageViews} page views`}
              onMouseEnter={() => setActive(item.country)}
              onMouseLeave={() => setActive(null)}
              onClick={() => onSelect(selected === item.country ? null : item.country)}
            />
          );
        })}
      </svg>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        {hovered
          ? `${hovered.name}: ${hovered.visits} visitors, ${hovered.pageViews} page views${hovered.share === null ? "" : `, ${hovered.share}% of identified visitors`}.`
          : "Hover a country to see its visitors, page views, and share."}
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
    <ul className="mt-4 space-y-2">
      {slices.map((item) => (
        <li key={item.country}>
          <button
            type="button"
            className="flex w-full items-center justify-between gap-3 rounded-md border border-slate-200 px-3 py-2 text-left text-sm"
            aria-pressed={selected === item.country}
            onClick={() => onSelect(selected === item.country ? null : item.country)}
          >
            <span className="font-semibold text-navy-900">{item.name}</span>
            <span className="text-slate-600">
              {item.visits} visitors, {item.pageViews} page views{item.share === null ? "" : `, ${item.share}%`}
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
              {others.visits} visitors, {others.pageViews} page views{others.share === null ? "" : `, ${others.share}%`}
            </span>
          </button>
        </li>
      ) : null}
    </ul>
  );
}

function Donut({
  segments,
  onSelect,
  selected,
}: {
  segments: Array<{ id: string; label: string; count: number }>;
  onSelect?: (id: string | null) => void;
  selected?: string | null;
}) {
  const [active, setActive] = useState<string | null>(null);
  const total = segments.reduce((sum, item) => sum + item.count, 0);
  if (total <= 0) return <p className="mt-4 text-sm leading-6 text-slate-600">There is no count to chart.</p>;
  const hovered = segments.find((item) => item.id === active) ?? null;
  const paths = segments.map((item, index) => {
    const start =
      -Math.PI / 2 +
      segments.slice(0, index).reduce((sum, segment) => sum + (segment.count / total) * Math.PI * 2, 0);
    const sweep = (item.count / total) * Math.PI * 2;
    return {
      ...item,
      path: sweep >= Math.PI * 2 - 0.0001 ? "" : arcPath(120, 90, 58, start, start + sweep),
      color: PALETTE[index % PALETTE.length] ?? "#0b1f33",
    };
  });
  return (
    <div>
      <svg viewBox="0 0 240 180" className="mx-auto mt-2 h-48 w-full max-w-sm" role="img" aria-label="Share of the selected counts">
        {paths.map((item) =>
          item.path ? (
            <path
              key={item.id}
              d={item.path}
              fill={item.color}
              opacity={selected && selected !== item.id ? 0.35 : 1}
              onMouseEnter={() => setActive(item.id)}
              onMouseLeave={() => setActive(null)}
              onClick={() => onSelect?.(selected === item.id ? null : item.id)}
            />
          ) : (
            <circle
              key={item.id}
              cx="120"
              cy="90"
              r="58"
              fill={item.color}
              onMouseEnter={() => setActive(item.id)}
              onMouseLeave={() => setActive(null)}
              onClick={() => onSelect?.(selected === item.id ? null : item.id)}
            />
          ),
        )}
        <circle cx="120" cy="90" r="34" fill="#ffffff" />
      </svg>
      <ul className="mt-2 space-y-1 text-sm text-slate-600">
        {segments.map((item) => (
          <li key={item.id}>
            {item.label}: {item.count} ({Math.round((item.count / total) * 1000) / 10}%)
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        {hovered ? `${hovered.label}: ${hovered.count}, ${Math.round((hovered.count / total) * 1000) / 10}%` : "Hover a segment to read its count and share."}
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

function BarList({
  rows,
}: {
  rows: Array<{ id: string; label: string; value: number; detail: string }>;
}) {
  const [active, setActive] = useState<string | null>(null);
  const max = Math.max(...rows.map((row) => row.value), 1);
  const hovered = rows.find((row) => row.id === active) ?? null;
  return (
    <div className="mt-4 space-y-3">
      {rows.map((row) => (
        <div key={row.id} onMouseEnter={() => setActive(row.id)} onMouseLeave={() => setActive(null)}>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="font-semibold text-navy-900">{row.label}</span>
            <span className="text-slate-600">{row.detail}</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-slate-100">
            <div className="h-2 rounded-full bg-accent" style={{ width: `${(row.value / max) * 100}%` }} />
          </div>
        </div>
      ))}
      <p className="text-sm leading-6 text-slate-600">{hovered ? hovered.detail : "Hover a bar to read its values."}</p>
    </div>
  );
}

function ChartFrame({ title, empty, children }: { title: string; empty?: string; children?: ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 bg-surface p-4">
      <h3 className="text-sm font-semibold text-navy-900">{title}</h3>
      {empty ? <p className="mt-4 text-sm leading-6 text-slate-600">{empty}</p> : children}
    </section>
  );
}
