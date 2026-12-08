/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CookieConsentPanel } from "../src/components/admin/panel/CookieConsentPanel";
import { ActivityDashboard, type VisitorSection } from "../src/components/admin/panel/VisitorCharts";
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
    section: VisitorSection;
    countryState: "ready" | "unavailable";
  }> = {},
) {
  const onSelectCountry = vi.fn();
  const onOpen = vi.fn();
  render(
    <ActivityDashboard
      section={overrides.section ?? "overview"}
      onOpen={onOpen}
      visitors={overrides.visitors ?? visitors()}
      pages={overrides.pages ?? pages()}
      today="2026-11-24"
      todayVisitors={2}
      todayPageViews={3}
      monthVisitors={3}
      previousVisitors={1}
      previousPageViews={2}
      countries={
        overrides.countries ?? [
          { country: "GB", pageViews: 4, visits: 3 },
          { country: "US", pageViews: 1, visits: 1 },
          { country: "ZZ", pageViews: 2, visits: 1 },
        ]
      }
      countriesOther={{ pageViews: 0, visits: 0 }}
      countryState={overrides.countryState ?? "ready"}
      selectedCountry={null}
      onSelectCountry={onSelectCountry}
    />,
  );
  return { onSelectCountry, onOpen };
}

afterEach(cleanup);

describe("visitor dashboard charts", () => {
  it("renders stored counts and leaves the address out of the view", () => {
    const { onOpen } = renderDashboard();
    expect(screen.getByRole("heading", { name: "Unique visitors" })).toBeVisible();
    expect(screen.getByText(/2 more than the previous period of the same length/)).toBeVisible();
    expect(screen.getByText("Organic search: 3 (50%)")).toBeVisible();
    expect(screen.getByText("/contact")).toBeVisible();
    expect(screen.getByText("2026-11-24: 3 visitors, 4 page views.")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Countries reached" }).closest("article")).toHaveTextContent("2");
    fireEvent.mouseEnter(screen.getByLabelText("2026-11-23: 1 visitors, 2 page views."));
    expect(screen.getByText("2026-11-23: 1 visitors, 2 page views.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "View traffic sources" }));
    expect(onOpen).toHaveBeenCalledWith("sources");
    expect(document.body.textContent).not.toContain("203.0.113");
    expect(document.body.textContent).not.toContain("visitorId");
  });

  it("keeps internal traffic out of other and shows both shares", () => {
    renderDashboard({ section: "sources" });
    const rows = screen.getAllByRole("listitem").map((item) => item.textContent);
    expect(rows).toContain("Internal: 2 (33.3%)");
    expect(rows).toContain("Other / unknown: 0 (0%)");
    expect(rows).toContain("Organic search: 3 (75% of external)");
    expect(screen.getByText("Unknown")).toBeVisible();
    const caption = screen.getByText(/Hover a segment/);
    const segment = document.querySelector("svg path");
    expect(segment).not.toBeNull();
    if (segment) fireEvent.mouseEnter(segment);
    expect(caption.textContent).toBe("Direct: 1 (16.7%)");
  });

  it("shows a stored page visitor count and refuses a misleading zero", () => {
    renderDashboard({ section: "pages" });
    expect(screen.getByText(/Visitors: 2/)).toBeVisible();
    cleanup();
    renderDashboard({
      section: "pages",
      pages: {
        ...pages(),
        summary: {
          ...pages().summary,
          pages: [{ path: "/contact", pageViews: 4, visitors: 0 }],
        },
      },
    });
    expect(screen.getByText(/Visitors: Not available/)).toBeVisible();
    expect(screen.getByText(/does not include a visitor identifier/)).toBeVisible();
    expect(screen.queryByText(/Visitors: 0/)).toBeNull();
  });

  it("shows an empty country state when no country code was stored", () => {
    renderDashboard({
      section: "overview",
      visitors: visitors(false),
      pages: {
        ...pages(false),
        summary: { pageViews: 0, mostViewedPage: null, truncated: false },
      },
      countries: [],
    });
    expect(screen.getByText("Daily visitors and page views were not included in this activity response.")).toBeVisible();
    expect(screen.getAllByText("Not collected").length).toBeGreaterThan(0);
    cleanup();
    renderDashboard({ section: "geography", countries: [] });
    expect(screen.getByRole("heading", { name: "No country traffic to plot" })).toBeVisible();
  });

  it("renders a stored country aggregate and reports its share", () => {
    const { onSelectCountry } = renderDashboard({ section: "geography" });
    expect(screen.getAllByRole("button", { name: /United Kingdom/ }).length).toBeGreaterThan(0);
    expect(screen.getByText(/3 visitors, 75%/)).toBeVisible();
    fireEvent.click(screen.getAllByRole("button", { name: /United Kingdom/ })[0]);
    expect(onSelectCountry).toHaveBeenCalledWith("GB");
    expect(document.body.textContent).not.toContain("ZZ");
  });

  it("states that country counters are unavailable when the summary cannot be read", () => {
    renderDashboard({ section: "geography", countryState: "unavailable", countries: null as never });
    expect(screen.getByText("Country counters could not be loaded. No countries are highlighted.")).toBeVisible();
  });
});

describe("cookie consent comparison", () => {
  it("keeps the collection explanation collapsed until it is opened", () => {
    render(<CookieConsentPanel analyticsVisitors={4} />);
    const toggle = screen.getByRole("button", { name: /How visitor data is collected/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/No analytics page view or visitor-day/)).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/leaves analytics off/)).toBeVisible();
    expect(screen.getByText(/No analytics page view or visitor-day/)).toBeVisible();
    expect(screen.getByText(/Essential-only choices are not retained/)).toBeVisible();
    expect(screen.getByText(/Analytics-consented visitors in this period: 4/)).toBeVisible();
    expect(screen.getByText(/not written to the visitor tables/)).toBeVisible();
    expect(screen.getByText(/Country is not stored on these individual visits/)).toBeVisible();
  });
});
