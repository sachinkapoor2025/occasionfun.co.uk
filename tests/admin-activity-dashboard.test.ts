import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPageViewActivity, fetchVisitorActivity } from "../src/lib/admin/api";

const BASE = "https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com";

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.NEXT_PUBLIC_ADMIN_API_BASE;
});

describe("activity dashboard response parsing", () => {
  it("reads the aggregated series and rejects a raw address", async () => {
    process.env.NEXT_PUBLIC_ADMIN_API_BASE = BASE;
    const fetchMock = vi.fn(async (url: URL) => {
      if (String(url).includes("page-views")) {
        return Response.json({
          ok: true,
          period: { start: "2026-11-24", end: "2026-11-24", timeZone: "Europe/London" },
          summary: {
            pageViews: 1,
            mostViewedPage: { path: "/contact", count: 1 },
            truncated: false,
            daily: [{ date: "2026-11-24", pageViews: 1 }],
            sources: { direct: 0, internal: 0, search: 1, social: 0, referral: 0, campaign: 0 },
            devices: { desktop: 0, mobile: 0, tablet: 0, other: 1 },
            pages: [{ path: "/contact", pageViews: 1, visitors: 1 }],
            otherPageViews: 0,
          },
          items: [],
          nextOffset: null,
        });
      }
      return Response.json({
        ok: true,
        period: { start: "2026-11-24", end: "2026-11-24", timeZone: "Europe/London" },
        summary: {
          recordedVisitors: 1,
          returningVisitors: 0,
          visitorDays: 1,
          truncated: false,
          daily: [{ date: "2026-11-24", visitors: 1, ip: "203.0.113.10" }],
        },
        items: [],
        nextOffset: null,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const pages = await fetchPageViewActivity("access-token", { start: "2026-11-24", end: "2026-11-24" });
    const visitors = await fetchVisitorActivity("access-token", { start: "2026-11-24", end: "2026-11-24" });
    expect(pages.status).toBe("ok");
    if (pages.status === "ok") {
      expect(pages.activity.summary.devices?.other).toBe(1);
      expect(pages.activity.summary.pages).toEqual([{ path: "/contact", pageViews: 1, visitors: 1 }]);
    }
    expect(visitors.status).toBe("unavailable");
  });
});
