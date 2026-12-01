/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CookieConsentPanel } from "../src/components/admin/panel/CookieConsentPanel";
import { ActivityDashboard } from "../src/components/admin/panel/VisitorCharts";
import type { PageViewActivity, VisitorActivity } from "../src/lib/admin/api";

const period = { start: "2026-11-23", end: "2026-11-24", timeZone: "Europe/London" as const };

function visitors(daily = true): VisitorActivity {
  return {
    period,
    summary: {
      recordedVisitors: 3,
      returningVisitors: 1,
      visitorDays: 4,
      truncated: false,
      ...(daily
        ? {
            daily: [
              { date: "2026-11-23", visitors: 1 },
              { date: "2026-11-24", visitors: 3 },
            ],
          }
        : {}),
    },
    items: [],
    nextOffset: null,
  };
}

function pages(breakdown = true): PageViewActivity {
  return {
    period,
    summary: {
      pageViews: 6,
      mostViewedPage: { path: "/contact", count: 4 },
      truncated: false,
      ...(breakdown
        ? {
            daily: [
              { date: "2026-11-23", pageViews: 2 },
              { date: "2026-11-24", pageViews: 4 },
            ],
            sources: { direct: 1, internal: 2, search: 3, social: 0, referral: 0, campaign: 0 },
            devices: { desktop: 4, mobile: 1, tablet: 0, other: 1 },
            pages: [{ path: "/contact", pageViews: 4, visitors: 2 }],
            otherPageViews: 0,
          }
        : {}),
    },
    items: [],
    nextOffset: null,
  };
}

function renderDashboard(
  overrides: Partial<{
    visitors: VisitorActivity;
    pages: PageViewActivity;
    countries: Array<{ country: string; pageViews: number; visits: number }>;
  }> = {},
) {
  const onSelectCountry = vi.fn();
  render(
    <ActivityDashboard
      visitors={overrides.visitors ?? visitors()}
      pages={overrides.pages ?? pages()}
      today="2026-11-24"
      todayVisitors={2}
      todayPageViews={3}
      monthVisitors={3}
      previousVisitors={1}
      previousPageViews={2}
      countries={overrides.countries ?? [
        { country: "GB", pageViews: 4, visits: 3 },
        { country: "US", pageViews: 1, visits: 1 },
        { country: "ZZ", pageViews: 2, visits: 1 },
      ]}
      countriesOther={{ pageViews: 0, visits: 0 }}
      countryState="ready"
      selectedCountry={null}
      onSelectCountry={onSelectCountry}
    />,
  );
  return { onSelectCountry };
}

afterEach(cleanup);

describe("visitor dashboard charts", () => {
  it("renders stored counts and leaves the address out of the view", () => {
    renderDashboard();
    expect(screen.getByRole("heading", { name: "Total unique visitors" })).toBeVisible();
    expect(screen.getByText(/2 more than the previous period of the same length/)).toBeVisible();
    expect(screen.getByText("Organic search: 3 (50%)")).toBeVisible();
    expect(screen.getByText("Unknown")).toBeVisible();
    expect(screen.getByText("/contact")).toBeVisible();
    expect(screen.getByText("2026-11-24: 3 visitors, 4 page views.")).toBeVisible();
    expect(screen.getAllByRole("button", { name: /United Kingdom/ }).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain("203.0.113");
    expect(document.body.textContent).not.toContain("visitorId");
  });

  it("shows an empty country state when no country code was stored", () => {
    renderDashboard({
      visitors: visitors(false),
      pages: {
        ...pages(false),
        summary: { pageViews: 0, mostViewedPage: null, truncated: false },
      },
      countries: [],
    });
    expect(screen.getByRole("heading", { name: "No country traffic to plot" })).toBeVisible();
    expect(screen.getByText("Daily visitors and page views were not included in this activity response.")).toBeVisible();
    expect(screen.getByText("Not collected")).toBeVisible();
  });

  it("filters the country detail when a stored country is selected", () => {
    const { onSelectCountry } = renderDashboard();
    fireEvent.click(screen.getAllByRole("button", { name: /United Kingdom/ })[0]);
    expect(onSelectCountry).toHaveBeenCalledWith("GB");
  });
});

describe("cookie consent comparison", () => {
  it("states that essential-only consent is not counted", () => {
    render(<CookieConsentPanel analyticsVisitors={4} />);
    expect(screen.getByRole("heading", { name: "Essential only" })).toBeVisible();
    expect(screen.getByText(/No analytics page view is sent/)).toBeVisible();
    expect(screen.getByText(/No analytics visitor-day record is created/)).toBeVisible();
    expect(screen.getByText("Not retained. There is no stored count to calculate.")).toBeVisible();
    expect(screen.getByText(/4\./)).toBeVisible();
    expect(screen.getByText(/a percentage would be invented/)).toBeVisible();
  });
});
