/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VisitorsBoard } from "../src/components/admin/panel/VisitorsBoard";
import type { PageViewActivity, VisitorActivity } from "../src/lib/admin/api";

const fetchVisitorActivity = vi.hoisted(() => vi.fn());
const fetchPageViewActivity = vi.hoisted(() => vi.fn());
const fetchAggregateSummary = vi.hoisted(() => vi.fn(async () => ({ status: "unavailable" as const })));
const NOW = new Date("2026-11-24T12:00:00.000Z");

vi.mock("../src/lib/admin/auth", () => ({
  currentAccessToken: async () => ({ status: "token" as const, token: "access-token" }),
}));

vi.mock("../src/lib/admin/api", () => ({
  fetchVisitorActivity,
  fetchPageViewActivity,
  fetchAggregateSummary,
}));

function visitors(overrides: Partial<VisitorActivity["summary"]> = {}): VisitorActivity {
  return {
    period: { start: "2026-11-18", end: "2026-11-24", timeZone: "Europe/London" },
    summary: { recordedVisitors: 0, returningVisitors: 0, visitorDays: 0, truncated: false, ...overrides },
    items: [],
    nextOffset: null,
  };
}

function pages(overrides: Partial<PageViewActivity["summary"]> = {}): PageViewActivity {
  return {
    period: { start: "2026-11-18", end: "2026-11-24", timeZone: "Europe/London" },
    summary: { pageViews: 0, mostViewedPage: null, truncated: false, ...overrides },
    items: [],
    nextOffset: null,
  };
}

function renderBoard() {
  return render(<VisitorsBoard onUnauthorised={vi.fn()} now={() => NOW} />);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("visitors and activity board", () => {
  it("shows loading before either response arrives", () => {
    fetchVisitorActivity.mockReturnValue(new Promise(() => undefined));
    fetchPageViewActivity.mockReturnValue(new Promise(() => undefined));
    renderBoard();
    expect(screen.getByText("Loading visitor records…")).toBeVisible();
    expect(screen.queryByText(/No consent-authorised analytics records/)).toBeNull();
  });

  it("requests the last 7 London dates and shows an empty consent state", async () => {
    fetchVisitorActivity.mockResolvedValue({ status: "ok", activity: visitors() });
    fetchPageViewActivity.mockResolvedValue({ status: "ok", activity: pages() });
    renderBoard();
    expect(await screen.findByText(/No consent-authorised analytics records are currently available/)).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Total unique visitors" })).toBeNull();
    expect(fetchVisitorActivity).toHaveBeenCalledWith("access-token", {
      start: "2026-11-18",
      end: "2026-11-24",
      limit: 25,
    });
  });

  it("shows a store failure instead of an empty list", async () => {
    fetchVisitorActivity.mockResolvedValue({ status: "unavailable" });
    fetchPageViewActivity.mockResolvedValue({ status: "ok", activity: pages() });
    renderBoard();
    expect(await screen.findByText("Visitor records could not be loaded.")).toBeVisible();
    expect(screen.queryByText(/No consent-authorised analytics records/)).toBeNull();
  });

  it("shows a forbidden state separately from an empty period", async () => {
    fetchVisitorActivity.mockResolvedValue({ status: "forbidden" });
    fetchPageViewActivity.mockResolvedValue({ status: "forbidden" });
    renderBoard();
    expect(await screen.findByText("This account cannot read visitor records.")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Page views" })).toBeNull();
  });

  it("renders genuine rows, a returning count, and no visitor identifier", async () => {
    fetchVisitorActivity.mockResolvedValue({
      status: "ok",
      activity: {
        ...visitors({ recordedVisitors: 1, returningVisitors: 1, visitorDays: 1 }),
        items: [
          {
            day: "2026-11-24",
            firstSeenAt: "2026-11-24T10:00:00.000Z",
            lastSeenAt: "2026-11-24T10:05:00.000Z",
            source: "search",
            landingPath: "/contact",
          },
        ],
      },
    });
    fetchPageViewActivity.mockResolvedValue({
      status: "ok",
      activity: {
        ...pages({ pageViews: 2, mostViewedPage: { path: "/contact", count: 2 } }),
        items: [
          {
            pagePath: "/contact",
            occurredAt: "2026-11-24T10:00:00.000Z",
            source: "search",
            referrerHost: "www.google.com",
            deviceCategory: "desktop",
            browserCategory: "chrome",
          },
        ],
        nextOffset: 25,
      },
    });
    renderBoard();
    expect(await screen.findByRole("heading", { name: "Total unique visitors" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Returning visitors" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Most visited pages" })).toBeVisible();
    expect(screen.getAllByText("/contact").length).toBeGreaterThan(0);
    expect(screen.getByText("www.google.com")).toBeVisible();
    expect(screen.getByRole("button", { name: "Next page views" })).toBeVisible();
    expect(document.body.textContent).not.toContain("visitorId");
    fireEvent.click(screen.getByRole("radio", { name: "Last 15 days" }));
    expect(await screen.findByRole("heading", { name: "Visitors today" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Total page views" })).toBeVisible();
    await waitFor(() => {
      expect(fetchPageViewActivity).toHaveBeenCalledWith("access-token", {
        start: "2026-11-10",
        end: "2026-11-24",
        limit: 25,
      });
    });
    expect(fetchVisitorActivity).toHaveBeenCalledWith("access-token", {
      start: "2026-11-24",
      end: "2026-11-24",
      limit: 1,
    });
  });

  it("keeps the activity table in a horizontal scroller", async () => {
    fetchVisitorActivity.mockResolvedValue({ status: "ok", activity: visitors({ recordedVisitors: 1, visitorDays: 1 }) });
    fetchPageViewActivity.mockResolvedValue({
      status: "ok",
      activity: {
        ...pages({ pageViews: 1, mostViewedPage: { path: "/", count: 1 } }),
        items: [
          {
            pagePath: "/",
            occurredAt: "2026-11-24T10:00:00.000Z",
            source: "direct",
            referrerHost: "direct",
            deviceCategory: "mobile",
            browserCategory: "safari",
          },
        ],
      },
    });
    renderBoard();
    expect(await screen.findByRole("table")).toBeVisible();
    expect(screen.getByRole("table").parentElement).toHaveClass("overflow-x-auto");
  });
});
