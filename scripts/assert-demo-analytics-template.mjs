import { readFileSync } from "node:fs";

/**
 * Resources already deployed on the Demo contact stack. A Demo package that
 * omits any of them makes CloudFormation propose a deletion.
 */
export const PRESERVED_DEMO_ANALYTICS_IDS = [
  "AnalyticsMeasureFunction",
  "AnalyticsMeasureLogGroup",
  "AnalyticsMeasureRole",
  "AnalyticsMeasureFunctionPostMeasurePermission",
  "AnalyticsReportFunction",
  "AnalyticsReportLogGroup",
  "AnalyticsReportRole",
  "AnalyticsReportFunctionGetSummaryPermission",
  "TrafficStatsTable",
];

/**
 * Non-key attributes on the deployed by-event-day index.
 * DynamoDB cannot change this list in place. visitorId is omitted because
 * it is the table partition key and is projected automatically.
 */
export const PAGE_VIEW_INDEX_ATTRIBUTES = [
  "expiresAt",
  "eventId",
  "sessionId",
  "pagePath",
  "source",
  "referrerHost",
  "utmSource",
  "utmMedium",
  "utmCampaign",
  "utmTerm",
  "utmContent",
  "deviceCategory",
  "browserCategory",
  "occurredAt",
];

export const INGEST_CODE_URI = "CodeUri: analytics-dist/";
export const RETIRED_COLLECTOR_CODE_URI =
  "s3://aws-sam-cli-managed-default-samclisourcebucket-pjopzssdwf27/demo/087bcd8fc88fe771071d57216dbbe448";

const DEMO_ROUTES = [
  "/analytics/collect",
  "/analytics/measure",
  "/analytics/summary",
];

const PRODUCTION_OMISSIONS = [
  ...PRESERVED_DEMO_ANALYTICS_IDS,
  ...DEMO_ROUTES,
  "AGGREGATE_MEASUREMENT_ENABLED",
  "AnalyticsDeployment",
  "DeployAnalytics",
  "occasionfun-co-uk-demo-traffic-stats",
  "occasionfun-co-uk-demo-analytics-measure",
  "occasionfun-co-uk-demo-analytics-report",
  "analytics-measure-dist/",
  "analytics-report-dist/",
  "analytics-activity-dist/",
  "analytics-dist/",
  "occasionfun-co-uk-demo-analytics-activity",
  "DeployAdminActivity",
  RETIRED_COLLECTOR_CODE_URI,
];

export function resourceBlock(template, logicalId) {
  const match = new RegExp(`^  ${logicalId}:\\s*$`, "m").exec(template);
  if (!match) return "";
  const rest = template.slice(match.index + match[0].length);
  const next = rest.search(/^  [A-Za-z]/m);
  return next === -1 ? template.slice(match.index) : template.slice(match.index, match.index + match[0].length + next);
}

function routeWindow(template, route) {
  const at = template.indexOf(`${route}:`);
  if (at === -1) return "";
  return template.slice(at, at + 800);
}

function pageViewProjectedAttributes(block) {
  const start = block.indexOf("NonKeyAttributes:");
  const end = block.indexOf("PointInTimeRecoverySpecification:");
  if (start === -1 || end < start) return [];
  return [...block.slice(start, end).matchAll(/^\s+- ([A-Za-z0-9]+)\s*$/gm)].map((match) => match[1]);
}

function referencesParameter(template, name) {
  return template.includes(`!Ref ${name}`) || new RegExp(`Ref:\\s*['"]?${name}['"]?`).test(template);
}

function assertDemoMeasurementControls(template, errors, label) {
  const enabled = template.indexOf("AggregateMeasurementEnabled:");
  const trusted = template.indexOf("MeasureTrustedApiId:");
  const enabledBlock = enabled === -1 ? "" : template.slice(enabled, enabled + 700);
  const trustedBlock = trusted === -1 ? "" : template.slice(trusted, trusted + 700);
  const falseDefault = /Default:\s*(?:"false"|'false')/.test(enabledBlock);
  const falseChoice = /-\s*(?:"false"|'false'|\bfalse\b)/.test(enabledBlock);
  const trueChoice = /-\s*(?:"true"|'true'|\btrue\b)/.test(enabledBlock);
  if (!falseDefault || !falseChoice || !trueChoice) {
    errors.push(`${label} must default aggregate measurement to false and allow only false or true.`);
  }
  if (!referencesParameter(template, "AggregateMeasurementEnabled")) {
    errors.push(`${label} must read aggregate measurement from its parameter.`);
  }
  if (/AGGREGATE_MEASUREMENT_ENABLED:\s*(?:"true"|'true')/.test(template)) {
    errors.push(`${label} must not hardcode aggregate measurement as true.`);
  }
  const emptyDefault = /Default:\s*(?:""|'')/.test(trustedBlock);
  if (!emptyDefault || !trustedBlock.includes("djte2mdcw9")) {
    errors.push(`${label} must default the trusted measurement API id to empty and allow only djte2mdcw9.`);
  }
  if (!referencesParameter(template, "MeasureTrustedApiId")) {
    errors.push(`${label} must read the trusted measurement API id from its parameter.`);
  }
}

/**
 * Reject a Demo template that would drop a deployed analytics resource,
 * route, retention policy, or the pinned collector object.
 */
export function assertDemoAnalyticsTemplate(template, label = "Demo template") {
  if (typeof template !== "string" || template.trim() === "") {
    throw new Error(`${label} is empty.`);
  }
  const errors = [];
  const blocks = new Map();
  for (const id of PRESERVED_DEMO_ANALYTICS_IDS) {
    const block = resourceBlock(template, id);
    if (!block) errors.push(`${label} is missing ${id}.`);
    else blocks.set(id, block);
  }
  for (const route of DEMO_ROUTES) {
    if (!template.includes(route)) errors.push(`${label} is missing ${route}.`);
  }
  const summary = routeWindow(template, "/analytics/summary");
  if (summary && !summary.includes("AdminAccessTokenAuthorizer")) {
    errors.push(`${label} does not keep Cognito authorization on GET /analytics/summary.`);
  }
  if (summary && !summary.includes("AnalyticsReportFunction")) {
    errors.push(`${label} does not integrate GET /analytics/summary with AnalyticsReportFunction.`);
  }
  const measure = routeWindow(template, "/analytics/measure");
  if (measure && !measure.includes("AnalyticsMeasureFunction")) {
    errors.push(`${label} does not integrate POST /analytics/measure with AnalyticsMeasureFunction.`);
  }
  const collect = routeWindow(template, "/analytics/collect");
  if (collect && !collect.includes("AnalyticsIngestFunction")) {
    errors.push(`${label} does not integrate POST /analytics/collect with AnalyticsIngestFunction.`);
  }
  for (const route of ["/analytics/visitors", "/analytics/page-views"]) {
    const window = routeWindow(template, route);
    if (window && !window.includes("AdminAccessTokenAuthorizer")) {
      errors.push(`${label} does not keep Cognito authorization on GET ${route}.`);
    }
    if (window && !window.includes("AnalyticsActivityFunction")) {
      errors.push(`${label} does not integrate GET ${route} with AnalyticsActivityFunction.`);
    }
  }
  assertDemoMeasurementControls(template, errors, label);
  const ingest = resourceBlock(template, "AnalyticsIngestFunction");
  const sourceUses = ingest ? ingest.split(INGEST_CODE_URI).length - 1 : 0;
  const builtUses = ingest ? ingest.split("CodeUri: AnalyticsIngestFunction").length - 1 : 0;
  const packagedLocally = (sourceUses === 1 && builtUses === 0) || (sourceUses === 0 && builtUses === 1);
  if (!ingest || !packagedLocally || ingest.includes("s3://") || ingest.includes(RETIRED_COLLECTOR_CODE_URI)) {
    errors.push(`${label} must package AnalyticsIngestFunction from analytics-dist/ and not from an S3 object.`);
  }
  const pages = resourceBlock(template, "PageViewsTable");
  if (!pages) {
    errors.push(`${label} is missing PageViewsTable.`);
  } else {
    if (!pages.includes("DeletionPolicy: Retain") || !pages.includes("UpdateReplacePolicy: Retain")) {
      errors.push(`${label} must retain PageViewsTable on deletion and replacement.`);
    }
    const indexNames = [...pages.matchAll(/IndexName:\s*([A-Za-z0-9-]+)/g)].map((match) => match[1]);
    if (indexNames.length !== 1 || indexNames[0] !== "by-event-day") {
      errors.push(`${label} must keep the single page-view index by-event-day.`);
    }
    if (pageViewProjectedAttributes(pages).join(",") !== PAGE_VIEW_INDEX_ATTRIBUTES.join(",")) {
      errors.push(`${label} must keep the deployed by-event-day projection unchanged.`);
    }
    const ttl = pages.slice(pages.indexOf("TimeToLiveSpecification:"));
    if (!pages.includes("TimeToLiveSpecification:") || !ttl.includes("AttributeName: expiresAt") || !ttl.includes("Enabled: true")) {
      errors.push(`${label} must keep the 90-day page-view TTL enabled.`);
    }
  }
  const table = blocks.get("TrafficStatsTable") ?? "";
  if (table && (!table.includes("DeletionPolicy: Retain") || !table.includes("UpdateReplacePolicy: Retain"))) {
    errors.push(`${label} must retain TrafficStatsTable on deletion and replacement.`);
  }
  const measureFunction = blocks.get("AnalyticsMeasureFunction") ?? "";
  if (
    measureFunction &&
    (!referencesParameter(measureFunction, "AggregateMeasurementEnabled") ||
      !referencesParameter(measureFunction, "MeasureTrustedApiId") ||
      /AGGREGATE_MEASUREMENT_ENABLED:\s*(?:"true"|'true')/.test(measureFunction))
  ) {
    errors.push(`${label} must keep aggregate measurement on the demo parameter and must not hardcode true.`);
  }
  if (errors.length > 0) throw new Error(errors.join("\n"));
}

/** Production rendering must not carry Demo analytics resources or the collector object. */
export function assertProductionOmitsDemoAnalytics(template, label = "Production template") {
  if (typeof template !== "string" || template.trim() === "") {
    throw new Error(`${label} is empty.`);
  }
  const errors = [];
  for (const token of PRODUCTION_OMISSIONS) {
    if (template.includes(token)) errors.push(`${label} still contains ${token}.`);
  }
  if (errors.length > 0) throw new Error(errors.join("\n"));
}

function readOption(argv, name) {
  const index = argv.indexOf(name);
  if (index === -1) return "";
  const value = argv[index + 1] ?? "";
  if (!value || value.startsWith("--")) throw new Error(`Pass a path after ${name}.`);
  return value;
}

const invokedDirectly = process.argv[1]?.endsWith("assert-demo-analytics-template.mjs");
if (invokedDirectly) {
  try {
    const templatePath = readOption(process.argv, "--template");
    const productionPath = readOption(process.argv, "--production-template");
    if (!templatePath && !productionPath) {
      throw new Error("Pass --template, --production-template, or both.");
    }
    if (templatePath) assertDemoAnalyticsTemplate(readFileSync(templatePath, "utf8"), templatePath);
    if (productionPath) {
      assertProductionOmitsDemoAnalytics(readFileSync(productionPath, "utf8"), productionPath);
    }
    console.log("Analytics template check passed.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Analytics template check failed.");
    process.exit(1);
  }
}
