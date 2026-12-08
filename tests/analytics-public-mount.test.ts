import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function source(relative: string): string {
  return readFileSync(path.join(root, relative), "utf8");
}

describe("public analytics collection mount", () => {
  it("mounts the consent-gated collector and does not hardcode an API URL", () => {
    const layout = source("src/app/layout.tsx");
    const collector = source("src/components/analytics/AnalyticsCollector.tsx");
    const measure = source("src/components/analytics/AggregateMeasure.tsx");
    expect(layout).toContain("<AnalyticsCollector />");
    expect(collector).toContain("NEXT_PUBLIC_ANALYTICS_COLLECT_URL");
    expect(collector).not.toContain("execute-api");
    expect(collector).not.toContain("NEXT_PUBLIC_ANALYTICS_MEASURE_URL");
    expect(measure).toContain("NEXT_PUBLIC_ANALYTICS_MEASURE_URL");
    expect(measure).not.toContain("aemswyltyc");
    expect(layout).not.toContain("https://");
  });

  it("sets the demo collect and CloudFront measurement URLs from the deployment target", () => {
    const amplify = source("scripts/amplify-public-env.mjs");
    const targets = source("scripts/deployment-targets.mjs");
    expect(amplify).toContain("DEMO.analyticsCollectUrl");
    expect(amplify).toContain("DEMO.analyticsMeasureUrl");
    expect(amplify).toContain("NEXT_PUBLIC_ANALYTICS_MEASURE_URL must remain unset");
    expect(targets).toContain("aemswyltyc.execute-api.eu-west-2.amazonaws.com/analytics/collect");
    expect(targets).toContain("https://dvisntbgfyx21.cloudfront.net/analytics/measure");
  });
});
