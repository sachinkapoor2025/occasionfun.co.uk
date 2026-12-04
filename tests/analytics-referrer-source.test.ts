import { describe, expect, it } from "vitest";
import {
  browserCategoryFromUserAgent as collectorBrowser,
  deviceCategoryFromUserAgent as collectorDevice,
} from "@/lib/analytics/collector";
import { sourceFromReferrer } from "@/lib/analytics/referrer-source";
import {
  browserCategoryFromUserAgent,
  deviceCategoryFromUserAgent,
} from "@/lib/analytics/user-agent";

const USER_AGENTS = [
  "",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_2) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (iPad; CPU OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (Linux; Android 13; SM-T870) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
  "curl/8.0",
];

describe("aggregate referrer classification", () => {
  it("uses the collector host rules and never promotes a UTM query to campaign", () => {
    expect(sourceFromReferrer(undefined)).toBe("direct");
    expect(sourceFromReferrer("")).toBe("direct");
    expect(sourceFromReferrer("https://occasionfun.co.uk/about")).toBe("internal");
    expect(sourceFromReferrer("https://www.google.co.uk/search?q=fun&utm_source=google")).toBe("search");
    expect(sourceFromReferrer("https://www.facebook.com/sharer")).toBe("social");
    expect(sourceFromReferrer("https://t.co/abc")).toBe("social");
    expect(sourceFromReferrer("https://example.com/post?utm_source=newsletter&utm_medium=email")).toBe("referral");
    expect(sourceFromReferrer("https://twitter.com/occasionfun")).toBe("referral");
    expect(sourceFromReferrer("https://news.ycombinator.com/")).toBe("referral");
  });

  it("matches the exported collector device and browser helpers", () => {
    for (const agent of USER_AGENTS) {
      expect(deviceCategoryFromUserAgent(agent)).toBe(collectorDevice(agent));
      expect(browserCategoryFromUserAgent(agent)).toBe(collectorBrowser(agent));
    }
    expect(deviceCategoryFromUserAgent(USER_AGENTS[1])).toBe("desktop");
    expect(browserCategoryFromUserAgent(USER_AGENTS[1])).toBe("chrome");
    expect(deviceCategoryFromUserAgent(USER_AGENTS[5])).toBe("mobile");
    expect(browserCategoryFromUserAgent(USER_AGENTS[5])).toBe("safari");
    expect(deviceCategoryFromUserAgent(USER_AGENTS[6])).toBe("tablet");
  });
});
