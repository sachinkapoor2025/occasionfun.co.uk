import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderContactTemplate } from "./render-contact-template.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath = path.join(root, "infra/contact-api/template.yaml");
const outputPath = path.join(root, "infra/contact-api/template.demo-marketing.yaml");

const ACTIVITY_IDS = [
  "AnalyticsActivityLogGroup",
  "AnalyticsActivityRole",
  "AnalyticsActivityFunction",
  "AnalyticsActivityFunctionGetVisitorsPermission",
  "AnalyticsActivityFunctionGetPageViewsPermission",
];

const MARKETING_IDS = [
  "MarketingSettingsTable",
  "MarketingSettingsGetPermission",
  "MarketingSettingsPostPermission",
  "MarketingConnectionTestPermission",
  "MarketingTestEmailPermission",
  "MarketingSendersPostPermission",
  "MarketingSenderPostPermission",
  "MarketingAllowlistPostPermission",
  "MarketingCredentialTable",
  "MarketingRateLimitTable",
  "MarketingMailLogGroup",
  "MarketingMailRole",
  "MarketingMailFunction",
  "MarketingMailInvokePermission",
  "MarketingWorkspaceGetPermission",
  "MarketingWorkspacePostPermission",
  "MarketingDirectoryTable",
  "MarketingCampaignTable",
  "MarketingSendDeadLetterQueue",
  "MarketingSendQueue",
  "MarketingSendLogGroup",
  "MarketingSendRole",
  "MarketingSendFunction",
  "MarketingSendEventSource",
  "MarketingScheduleLogGroup",
  "MarketingScheduleRole",
  "MarketingScheduleFunction",
  "MarketingScheduleRule",
  "MarketingSchedulePermission",
  "MarketingUnsubscribeLogGroup",
  "MarketingUnsubscribeRole",
  "MarketingUnsubscribeFunction",
  "MarketingPublicHttpApi",
  "MarketingPublicUnsubscribePermission",
];

const KEPT_ANALYTICS = [
  "VisitorsTable",
  "PageViewsTable",
  "TrafficStatsTable",
  "AnalyticsIngestFunction",
  "AnalyticsMeasureFunction",
  "AnalyticsReportFunction",
  "AnalyticsHttpApi",
];

function lineEnding(template) {
  return template.includes("\r\n") ? "\r\n" : "\n";
}

function cut(template, startMarker, endMarker, label) {
  const start = template.indexOf(startMarker);
  const end = start === -1 ? -1 : template.indexOf(endMarker, start + startMarker.length);
  if (start === -1 || end === -1) {
    throw new Error(`Could not isolate ${label}.`);
  }
  return template.slice(0, start) + template.slice(end);
}

function resourceIds(template) {
  const start = template.search(/^Resources:\r?$/m);
  const outputs = template.search(/^Outputs:\r?$/m);
  if (start === -1 || outputs === -1 || outputs < start) {
    throw new Error("Resources section was not found.");
  }
  return [...template.slice(start, outputs).matchAll(/^  ([A-Z][A-Za-z0-9]+):\r?$/gm)].map((match) => match[1]);
}

export function isolateMarketingTemplate(template) {
  const ending = lineEnding(template);
  let isolated = cut(
    template,
    `          /analytics/visitors:${ending}`,
    `          /marketing/settings:${ending}`,
    "the new analytics activity routes",
  );
  isolated = cut(
    isolated,
    `  AnalyticsActivityLogGroup:${ending}`,
    `  # END DEMO ANALYTICS RESOURCES${ending}`,
    "the analytics activity resources",
  );
  if (ACTIVITY_IDS.some((id) => isolated.includes(id)) || isolated.includes("analytics-activity-dist/")) {
    throw new Error("Analytics activity resources remain after isolation.");
  }
  if (isolated.includes("/analytics/visitors") || isolated.includes("/analytics/page-views")) {
    throw new Error("Analytics activity routes remain after isolation.");
  }
  for (const id of [...KEPT_ANALYTICS, ...MARKETING_IDS]) {
    if (!isolated.includes(`  ${id}:`)) throw new Error(`Isolation removed ${id}.`);
  }
  for (const route of ["/analytics/summary", "/analytics/collect", "/analytics/measure", "/marketing/settings"]) {
    if (!isolated.includes(route)) throw new Error(`Isolation removed ${route}.`);
  }
  return isolated;
}

function headTemplate() {
  return execFileSync("git", ["show", "HEAD:infra/contact-api/template.yaml"], {
    cwd: root,
    encoding: "utf8",
  });
}

const invokedDirectly = process.argv[1]?.endsWith("render-demo-marketing-template.mjs");
if (invokedDirectly) {
  const source = readFileSync(sourcePath, "utf8");
  const isolated = isolateMarketingTemplate(source);
  const rendered = renderContactTemplate(isolated, "demo");
  const headIds = new Set(resourceIds(headTemplate()));
  const renderedIds = resourceIds(rendered);
  const missing = [...headIds].filter((id) => !renderedIds.includes(id));
  const added = renderedIds.filter((id) => !headIds.has(id));
  if (missing.length > 0) {
    throw new Error(`Isolated demo template drops committed resources: ${missing.join(", ")}`);
  }
  const unexpected = added.filter((id) => !MARKETING_IDS.includes(id));
  const absentMarketing = MARKETING_IDS.filter((id) => !added.includes(id));
  if (unexpected.length > 0 || absentMarketing.length > 0) {
    throw new Error(
      `Isolated additions must be the marketing resources only. Unexpected: ${unexpected.join(", ") || "none"}. Missing: ${absentMarketing.join(", ") || "none"}.`,
    );
  }
  if (rendered.includes("occasionfun-co-uk-prod-leads") || rendered.includes("FunctionName: occasionfun-co-uk-prod")) {
    throw new Error("Isolated demo template contains a production resource assignment.");
  }
  writeFileSync(outputPath, rendered);
  console.log(outputPath);
}
