import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PROTECTED_LOGICAL_IDS } from "./deployment-targets.mjs";

const protectedIds = new Set(PROTECTED_LOGICAL_IDS);

/**
 * Logical IDs an update of the existing demo stack may add.
 * Every other addition is rejected. Contact resources are not in this list.
 * AdminHttpApiApiGatewayDefaultStage is absent from the source template.
 * The SAM translator emits that stage for AdminHttpApi when StageName is
 * $default. ContactHttpApiApiGatewayDefaultStage already exists and is not listed.
 */
export const ADMIN_UPDATE_ADDITIONS = [
  "AdminUserPool",
  "AdminUserPoolClient",
  "AdminGroup",
  "AdminAuthorizerLogGroup",
  "AdminApiLogGroup",
  "AdminAuthorizerRole",
  "AdminApiRole",
  "AdminAuthorizerFunction",
  "AdminAuthorizerInvokePermission",
  "AdminApiInvokePermission",
  "AdminEnquiryListInvokePermission",
  "AdminEnquirySummaryInvokePermission",
  "AdminEnquiryReadInvokePermission",
  "AdminEnquiryReviewInvokePermission",
  "AdminConversationListInvokePermission",
  "AdminConversationReadInvokePermission",
  "AdminApiFunction",
  "AdminHttpApi",
  "AdminHttpApiApiGatewayDefaultStage",
];

/**
 * Exact logical IDs a demo update may add only when AnalyticsDeployment is enabled.
 * Production updates never add them. The list has no wildcards.
 * AnalyticsHttpApiApiGatewayDefaultStage is emitted by SAM for StageName $default.
 */
export const ANALYTICS_UPDATE_ADDITIONS = [
  "VisitorsTable",
  "PageViewsTable",
  "TrafficStatsTable",
  "AnalyticsIngestLogGroup",
  "AnalyticsIngestRole",
  "AnalyticsIngestFunction",
  "AnalyticsIngestFunctionPostCollectPermission",
  "AnalyticsMeasureLogGroup",
  "AnalyticsMeasureRole",
  "AnalyticsMeasureFunction",
  "AnalyticsMeasureFunctionPostMeasurePermission",
  "AnalyticsHttpApi",
  "AnalyticsHttpApiApiGatewayDefaultStage",
  "AnalyticsReportLogGroup",
  "AnalyticsReportRole",
  "AnalyticsReportFunction",
  "AnalyticsReportFunctionGetSummaryPermission",
  "AnalyticsActivityLogGroup",
  "AnalyticsActivityRole",
  "AnalyticsActivityFunction",
  "AnalyticsActivityFunctionGetVisitorsPermission",
  "AnalyticsActivityFunctionGetPageViewsPermission",
];

/**
 * Demo updates may add the marketing settings table and its invoke permissions.
 * Production updates never add them. The list has no wildcards.
 * MarketingPublicHttpApiApiGatewayDefaultStage is emitted by SAM for StageName $default.
 */
export const MARKETING_UPDATE_ADDITIONS = [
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
  "MarketingPublicHttpApiApiGatewayDefaultStage",
  "MarketingPublicUnsubscribePermission",
];

/**
 * Exact logical IDs a demo update may add for the enquiry chatbot.
 * Production updates never add them. The list has no wildcards.
 * The visitor message event is PostChatVisitorMessage so its permission is not
 * the obsolete ContactFunctionPostChatMessagePermission name.
 * SAM names each HttpApi permission as {FunctionLogicalId}{EventLogicalId}Permission.
 * PostChatInterpret follows that rule. It is an invoke permission for the
 * existing Contact Lambda, not a new role policy.
 */
export const CHAT_UPDATE_ADDITIONS = [
  "ChatIdleLogGroup",
  "ChatIdleFunctionRole",
  "ChatIdleFunction",
  "ChatIdleFunctionSchedule",
  "ChatIdleFunctionInvokePermission",
  "ChatEmailDLQ",
  "ChatEmailQueue",
  "ChatDispatchLogGroup",
  "ChatDispatchFunctionRole",
  "ChatDispatchFunction",
  "ChatDispatchFunctionSchedule",
  "ChatDispatchFunctionInvokePermission",
  "ChatEmailWorkerLogGroup",
  "ChatEmailWorkerRole",
  "ChatEmailWorkerFunction",
  "ChatEmailEventSource",
  "ContactFunctionPostChatStartPermission",
  "ContactFunctionPostChatVisitorMessagePermission",
  "ContactFunctionPostChatCheckpointPermission",
  "ContactFunctionPostChatCompletePermission",
  "ContactFunctionGetChatStatusPermission",
  "ContactFunctionPostChatInterpretPermission",
];

const adminAdditions = new Set(ADMIN_UPDATE_ADDITIONS);
const analyticsAdditions = new Set(ANALYTICS_UPDATE_ADDITIONS);
const marketingAdditions = new Set(MARKETING_UPDATE_ADDITIONS);
const chatAdditions = new Set(CHAT_UPDATE_ADDITIONS);

/**
 * Exact logical IDs a demo update may add only when MeasureEdge is enabled.
 * The default deployment leaves them out of the change set. Production never adds them.
 */
export const MEASURE_EDGE_UPDATE_ADDITIONS = [
  "MeasureRestApi",
  "MeasureEdgeAnalyticsResource",
  "MeasureEdgeMeasureResource",
  "MeasureEdgeMethod",
  "MeasureEdgeDeployment",
  "MeasureEdgeInvokePermission",
  "MeasureOriginRequestPolicy",
  "MeasureDistribution",
];

const measureEdgeAdditions = new Set(MEASURE_EDGE_UPDATE_ADDITIONS);

/**
 * The second edge deploy changes only the REST API resource policy.
 * These three resources reference that API. Their identifiers require
 * replacement if the referenced value changes, so CloudFormation reports
 * Conditional while the reference is still dynamic. The API update itself
 * does not replace djte2mdcw9, and its root resource id therefore stays put.
 */
const MEASURE_EDGE_API = Object.freeze({
  logicalId: "MeasureRestApi",
  resourceType: "AWS::ApiGateway::RestApi",
  physicalResourceId: "djte2mdcw9",
});
const MEASURE_EDGE_REFERENCE_UPDATES = Object.freeze({
  MeasureEdgeAnalyticsResource: Object.freeze({
    resourceType: "AWS::ApiGateway::Resource",
    physicalResourceId: "mpku3y",
  }),
  MeasureEdgeMeasureResource: Object.freeze({
    resourceType: "AWS::ApiGateway::Resource",
    physicalResourceId: "msi9op",
  }),
  MeasureEdgeMethod: Object.freeze({
    resourceType: "AWS::ApiGateway::Method",
    physicalResourceId: "djte2mdcw9|msi9op|POST",
  }),
});
const MEASURE_EDGE_REFERENCE_PROPERTIES = new Set(["RestApiId", "ParentId", "ResourceId"]);
const MEASURE_EDGE_REFERENCE_CAUSES = new Set([
  "MeasureRestApi",
  "MeasureEdgeAnalyticsResource",
  "MeasureEdgeMeasureResource",
]);

function analyticsAdditionsAllowed(environment, analyticsDeployment) {
  return environment === "demo" && analyticsDeployment === "enabled";
}

function measureEdgeAdditionsAllowed(environment, analyticsDeployment, measureEdge) {
  return analyticsAdditionsAllowed(environment, analyticsDeployment) && measureEdge === "enabled";
}

function marketingAdditionsAllowed(environment) {
  return environment === "demo";
}

export const PRODUCTION_CHAT_ROUTE_ADDITIONS = new Set([
  "ContactFunctionPostChatStartPermission",
  "ContactFunctionPostChatVisitorMessagePermission",
  "ContactFunctionPostChatCheckpointPermission",
  "ContactFunctionPostChatCompletePermission",
  "ContactFunctionGetChatStatusPermission",
  "ContactFunctionPostChatInterpretPermission",
]);

const PRODUCTION_FORBIDDEN_TEXT = [
  "occasionfun-co-uk-demo-",
  "occasionfun-co-uk-leads",
  "eu-west-2_Pw5MnHIuu",
  "2coqaaar11pbtkrmqb7geprem9",
  "0e6zpkvbkj",
  "0yjlr5feea",
  "aemswyltyc",
  "ccye2r23v3",
  "AGGREGATE_MEASUREMENT_ENABLED\":\"true",
  "AGGREGATE_MEASUREMENT_ENABLED=true",
];

function chatAdditionsAllowed(environment) {
  return environment === "demo";
}

/**
 * Demo and platform updates may leave these two permissions as Conditional
 * modifications. The logical IDs are exact. No other Lambda permission uses
 * this exception. The contact stack, environment prod, does not.
 */
const DEMO_MARKETING_CONDITIONAL_PERMISSIONS = new Set([
  "MarketingMailInvokePermission",
  "MarketingSchedulePermission",
]);

/**
 * A Conditional modification of either permission above is refused when any
 * of these resources is removed or replaced in the same change set.
 */
const DEMO_MARKETING_PERMISSION_DEPENDENCIES = [
  "MarketingMailFunction",
  "AdminApiRole",
  "MarketingScheduleFunction",
  "MarketingScheduleRule",
];

function marketingPermissionDependenciesAreStable(changes) {
  for (const change of changes ?? []) {
    const resource = change?.ResourceChange ?? {};
    const logicalId = resource.LogicalResourceId ?? "";
    if (!DEMO_MARKETING_PERMISSION_DEPENDENCIES.includes(logicalId)) continue;
    const action = resource.Action ?? "";
    const replacement = resource.Replacement ?? "";
    if (action === "Remove" || replacement === "True" || replacement === "Conditional") {
      return false;
    }
  }
  return true;
}

function allowsInPlacePlatformUpdate(environment) {
  return environment === "demo" || environment === "platform";
}

function isStableMarketingPermission(resource, environment, dependenciesStable) {
  if (!allowsInPlacePlatformUpdate(environment) || !dependenciesStable) return false;
  return (
    (resource.Action ?? "") === "Modify" &&
    (resource.Replacement ?? "") === "Conditional" &&
    (resource.ResourceType ?? "") === "AWS::Lambda::Permission" &&
    DEMO_MARKETING_CONDITIONAL_PERMISSIONS.has(resource.LogicalResourceId ?? "")
  );
}

function causingLogicalId(entity) {
  if (typeof entity !== "string" || entity.length === 0) return "";
  const dot = entity.indexOf(".");
  return dot === -1 ? entity : entity.slice(0, dot);
}

function measureRestApiIsInPlace(changes) {
  const found = resourceChangesFor(changes, MEASURE_EDGE_API.logicalId);
  if (found.length !== 1) return false;
  const resource = found[0]?.ResourceChange ?? {};
  if ((resource.Action ?? "") !== "Modify") return false;
  if ((resource.Replacement ?? "") !== "False") return false;
  if ((resource.ResourceType ?? "") !== MEASURE_EDGE_API.resourceType) return false;
  if ((resource.PhysicalResourceId ?? "") !== MEASURE_EDGE_API.physicalResourceId) return false;
  const details = detailList(resource);
  if (!details) return false;
  return details.every((detail) => detail?.Target?.RequiresRecreation === "Never");
}

function measureEdgeReferenceDetailsAreSafe(resource) {
  const details = detailList(resource);
  if (!details) return false;
  const scope = resource.Scope;
  if (scope !== undefined && (!Array.isArray(scope) || scope.some((entry) => entry !== "Properties"))) {
    return false;
  }
  let references = 0;
  for (const detail of details) {
    if (detail?.ChangeSource === "DirectModification") return false;
    if (detail?.Target?.RequiresRecreation === "Never") continue;
    if (detail?.Evaluation !== "Dynamic") return false;
    const name = detail?.Target?.Name ?? "";
    const recreation = detail?.Target?.RequiresRecreation ?? "";
    const source = detail?.ChangeSource ?? "";
    const cause = causingLogicalId(detail?.CausingEntity);
    if (detail?.Target?.Attribute !== "Properties") return false;
    if (!MEASURE_EDGE_REFERENCE_PROPERTIES.has(name)) return false;
    if (recreation !== "Always" && recreation !== "Conditionally") return false;
    if (source !== "ResourceReference" && source !== "ResourceAttribute") return false;
    if (!MEASURE_EDGE_REFERENCE_CAUSES.has(cause)) return false;
    references += 1;
  }
  return references > 0;
}

function measureEdgeReferenceCauseIsStable(cause, changes, options) {
  if (cause === MEASURE_EDGE_API.logicalId) return measureRestApiIsInPlace(changes);
  const found = resourceChangesFor(changes, cause);
  if (found.length === 0) return true;
  if (found.length !== 1) return false;
  return isStableMeasureEdgeReference(found[0]?.ResourceChange ?? {}, changes, options);
}

/**
 * Demo-only exception for the measurement path resources.
 * Conditional here means an immutable RestApiId, ParentId, or ResourceId is
 * still a dynamic reference. It is not a replacement while MeasureRestApi
 * remains djte2mdcw9 and every detail is that reference or an in-place change.
 * Production, a replaced API, a direct edit, and every other resource stay rejected.
 */
function isStableMeasureEdgeReference(resource, changes, options) {
  const { mode, environment, analyticsDeployment, measureEdge } = options;
  if (mode !== "update" || environment !== "demo") return false;
  if (analyticsDeployment !== "enabled" || measureEdge !== "enabled") return false;
  const logicalId = resource?.LogicalResourceId ?? "";
  const spec = MEASURE_EDGE_REFERENCE_UPDATES[logicalId];
  if (!spec) return false;
  if ((resource.Action ?? "") !== "Modify") return false;
  if ((resource.Replacement ?? "") !== "Conditional") return false;
  if ((resource.ResourceType ?? "") !== spec.resourceType) return false;
  if ((resource.PhysicalResourceId ?? "") !== spec.physicalResourceId) return false;
  if (!measureRestApiIsInPlace(changes)) return false;
  if (!measureEdgeReferenceDetailsAreSafe(resource)) return false;
  const details = detailList(resource) ?? [];
  for (const detail of details) {
    if (detail?.Target?.RequiresRecreation === "Never") continue;
    if (!measureEdgeReferenceCauseIsStable(causingLogicalId(detail?.CausingEntity), changes, options)) return false;
  }
  return true;
}

/**
 * Demo-only exception for an unresolved Conditional classification.
 * These two permissions use Fn::GetAtt on explicitly named default-bus rules.
 * The exception does not accept a changed SourceArn, a renamed rule, a
 * replaced rule or function, or any other Lambda permission.
 */
export const CHAT_SCHEDULE_ACCOUNT_ID = "796174527529";
export const CHAT_SCHEDULE_REGION = "eu-west-2";
export const CHAT_SCHEDULE_PERMISSIONS = Object.freeze({
  ChatDispatchFunctionInvokePermission: Object.freeze({
    ruleLogicalId: "ChatDispatchFunctionSchedule",
    functionLogicalId: "ChatDispatchFunction",
    ruleName: "occasionfun-co-uk-chat-dispatch",
    functionName: "occasionfun-co-uk-chat-dispatch",
    sourceArn: "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-dispatch",
    statementId: "occasionfun-co-uk-contact-ChatDispatchFunctionInvokePermission-Ayd2syQrysbe",
    roleLogicalId: "ChatDispatchFunctionRole",
  }),
  ChatIdleFunctionInvokePermission: Object.freeze({
    ruleLogicalId: "ChatIdleFunctionSchedule",
    functionLogicalId: "ChatIdleFunction",
    ruleName: "occasionfun-co-uk-chat-idle",
    functionName: "occasionfun-co-uk-chat-idle",
    sourceArn: "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-idle",
    statementId: "occasionfun-co-uk-contact-ChatIdleFunctionInvokePermission-OE2Jzxe6XK5v",
    roleLogicalId: "ChatIdleFunctionRole",
  }),
});

const chatSchedulePermissionIds = new Set(Object.keys(CHAT_SCHEDULE_PERMISSIONS));

function resourceChangesFor(changes, logicalId) {
  return (changes ?? []).filter(
    (change) => (change?.ResourceChange?.LogicalResourceId ?? "") === logicalId,
  );
}

function detailList(resource) {
  if (!resource || !Array.isArray(resource.Details) || resource.Details.length === 0) return null;
  return resource.Details;
}

function templateBlock(templateText, logicalId) {
  if (typeof templateText !== "string" || templateText.length === 0) return null;
  const lines = templateText.split(/\r?\n/);
  const start = lines.findIndex((line) => line === `  ${logicalId}:`);
  if (start < 0) return null;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^  [A-Za-z0-9]+:/.test(lines[index])) {
      end = index;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

function getAttLogicalIds(block) {
  const ids = [];
  for (const match of block.matchAll(/!GetAtt ([A-Za-z0-9]+)\.Arn/g)) ids.push(match[1]);
  for (const match of block.matchAll(/Fn::GetAtt:\s*\n\s*-\s*([A-Za-z0-9]+)\s*\n\s*-\s*Arn/g)) {
    ids.push(match[1]);
  }
  return ids;
}

function referencedFunction(block) {
  const short = block.match(/FunctionName:\s*!Ref ([A-Za-z0-9]+)/);
  if (short) return short[1];
  const expanded = block.match(/FunctionName:\s*\n\s*Ref:\s*([A-Za-z0-9]+)/);
  return expanded ? expanded[1] : "";
}

function templateProvesChatSchedule(templateText, spec) {
  const schedule = templateBlock(templateText, spec.ruleLogicalId);
  const permission = templateBlock(templateText, spec.logicalId);
  const fn = templateBlock(templateText, spec.functionLogicalId);
  if (!schedule || !permission || !fn) return false;
  if (!schedule.includes("Type: AWS::Events::Rule")) return false;
  if (!permission.includes("Type: AWS::Lambda::Permission")) return false;
  if (!fn.includes("Type: AWS::Serverless::Function") && !fn.includes("Type: AWS::Lambda::Function")) {
    return false;
  }
  const names = [...schedule.matchAll(/^\s*Name:\s*(\S+)\s*$/gm)].map((match) => match[1]);
  if (names.length !== 1 || names[0] !== spec.ruleName) return false;
  if (/^\s*EventBusName:/m.test(schedule)) return false;
  if (!/^\s*ScheduleExpression:\s*rate\(1 minute\)\s*$/m.test(schedule)) return false;
  if (!/^\s*State:\s*ENABLED\s*$/m.test(schedule)) return false;
  const scheduleTargets = getAttLogicalIds(schedule);
  if (scheduleTargets.length !== 1 || scheduleTargets[0] !== spec.functionLogicalId) return false;
  if (!/^\s*Principal:\s*events\.amazonaws\.com\s*$/m.test(permission)) return false;
  if (referencedFunction(permission) !== spec.functionLogicalId) return false;
  const permissionSources = getAttLogicalIds(permission);
  if (permissionSources.length !== 1 || permissionSources[0] !== spec.ruleLogicalId) return false;
  const functionNames = [...fn.matchAll(/^\s*FunctionName:\s*(\S+)\s*$/gm)].map((match) => match[1]);
  if (functionNames.length !== 1 || functionNames[0] !== spec.functionName) return false;
  const roleReferences = getAttLogicalIds(fn);
  return roleReferences.length === 1 && roleReferences[0] === spec.roleLogicalId;
}

function parseDeployedPolicy(value) {
  if (!value || typeof value !== "object") return null;
  const raw = Object.prototype.hasOwnProperty.call(value, "Policy") ? value.Policy : value;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (raw && typeof raw === "object" && Array.isArray(raw.Statement)) return raw;
  return null;
}

function deployedPolicyMatches(policyValue, spec) {
  const policy = parseDeployedPolicy(policyValue);
  if (!policy || !Array.isArray(policy.Statement) || policy.Statement.length !== 1) return false;
  const statement = policy.Statement[0];
  const principal = statement?.Principal?.Service;
  const sourceArn = statement?.Condition?.ArnLike?.["AWS:SourceArn"];
  return (
    statement?.Sid === spec.statementId &&
    statement?.Effect === "Allow" &&
    principal === "events.amazonaws.com" &&
    statement?.Action === "lambda:InvokeFunction" &&
    sourceArn === spec.sourceArn &&
    statement?.Resource === `arn:aws:lambda:${CHAT_SCHEDULE_REGION}:${CHAT_SCHEDULE_ACCOUNT_ID}:function:${spec.functionName}`
  );
}

function deployedRuleMatches(rule, spec) {
  if (!rule || typeof rule !== "object") return false;
  if (rule.Name !== spec.ruleName || rule.Arn !== spec.sourceArn) return false;
  if (rule.EventBusName !== undefined && rule.EventBusName !== "default") return false;
  return true;
}

function permissionReferenceIsUnresolved(resource, spec) {
  const details = detailList(resource);
  if (!details || details.length !== 1) return false;
  const detail = details[0];
  if (detail?.Target?.Name !== "SourceArn") return false;
  if (detail?.Target?.RequiresRecreation !== "Always") return false;
  if (detail?.ChangeSource !== "ResourceAttribute") return false;
  if (detail?.CausingEntity !== `${spec.ruleLogicalId}.Arn`) return false;
  if (detail.BeforeValue !== undefined && detail.BeforeValue !== spec.sourceArn) return false;
  if (detail.AfterValue !== undefined && detail.AfterValue !== spec.sourceArn) return false;
  return true;
}

function scheduleReferenceIsStable(resource, spec) {
  const details = detailList(resource);
  if (!details || details.length !== 1) return false;
  const detail = details[0];
  if (detail?.Target?.Name !== "Targets") return false;
  if (detail?.Target?.RequiresRecreation !== "Never") return false;
  if (detail?.ChangeSource !== "ResourceAttribute") return false;
  if (detail?.CausingEntity !== `${spec.functionLogicalId}.Arn`) return false;
  return true;
}

function functionReferenceIsStable(resource) {
  const details = detailList(resource);
  if (!details) return false;
  // An in-place function update does not change the ARN targeted by the schedule.
  // Code, environment, and role updates are Never. A property that must be recreated is not.
  return details.every((detail) => detail?.Target?.RequiresRecreation === "Never");
}

function isProvenChatSchedulePermission(resource, changes, mode, environment, evidence) {
  const logicalId = resource?.LogicalResourceId ?? "";
  const spec = CHAT_SCHEDULE_PERMISSIONS[logicalId];
  if (!spec || mode !== "update" || environment !== "demo") return false;
  if ((resource.Action ?? "") !== "Modify") return false;
  if ((resource.Replacement ?? "") !== "Conditional") return false;
  if ((resource.ResourceType ?? "") !== "AWS::Lambda::Permission") return false;
  if ((resource.PhysicalResourceId ?? "") !== spec.statementId) return false;
  if (!permissionReferenceIsUnresolved(resource, spec)) return false;
  if (!evidence || typeof evidence !== "object") return false;
  if (evidence.accountId !== CHAT_SCHEDULE_ACCOUNT_ID || evidence.region !== CHAT_SCHEDULE_REGION) {
    return false;
  }

  const ruleChanges = resourceChangesFor(changes, spec.ruleLogicalId);
  const functionChanges = resourceChangesFor(changes, spec.functionLogicalId);
  if (ruleChanges.length !== 1 || functionChanges.length !== 1) return false;
  const rule = ruleChanges[0].ResourceChange ?? {};
  const fn = functionChanges[0].ResourceChange ?? {};
  if ((rule.Action ?? "") !== "Modify" || (rule.Replacement ?? "") !== "False") return false;
  if ((rule.ResourceType ?? "") !== "AWS::Events::Rule") return false;
  if ((rule.PhysicalResourceId ?? "") !== spec.ruleName) return false;
  if (!scheduleReferenceIsStable(rule, spec)) return false;
  if ((fn.Action ?? "") !== "Modify" || (fn.Replacement ?? "") !== "False") return false;
  if ((fn.ResourceType ?? "") !== "AWS::Lambda::Function") return false;
  if ((fn.PhysicalResourceId ?? "") !== spec.functionName) return false;
  if (!functionReferenceIsStable(fn)) return false;

  const fullSpec = { ...spec, logicalId };
  if (!templateProvesChatSchedule(evidence.templateText, fullSpec)) return false;
  const policies = evidence.policies ?? {};
  const rules = evidence.rules ?? {};
  if (!deployedPolicyMatches(policies[spec.functionName], spec)) return false;
  if (!deployedRuleMatches(rules[spec.ruleName], spec)) return false;
  return true;
}

function awsJson(args) {
  let output;
  try {
    output = execFileSync("aws", args, {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const stderr = typeof error?.stderr === "string" ? error.stderr.trim() : "";
    const detail = stderr.split(/\r?\n/).find((line) => line.trim().length > 0) ?? "AWS read failed.";
    throw new Error(`Deployed chat schedule permission evidence could not be verified. ${detail}`);
  }
  return JSON.parse(output);
}

export function changeSetNeedsChatScheduleProof(payload) {
  const changes = payload?.Changes;
  if (!Array.isArray(changes)) return false;
  return changes.some((change) =>
    chatSchedulePermissionIds.has(change?.ResourceChange?.LogicalResourceId ?? ""),
  );
}

export function loadChatScheduleEvidence() {
  const identity = awsJson(["sts", "get-caller-identity", "--region", CHAT_SCHEDULE_REGION, "--output", "json"]);
  if (identity.Account !== CHAT_SCHEDULE_ACCOUNT_ID) {
    throw new Error("Chat schedule permission evidence is for a different AWS account.");
  }
  const templatePath = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "../infra/contact-api/template.yaml",
  );
  const templateText = readFileSync(templatePath, "utf8");
  const policies = {};
  const rules = {};
  for (const spec of Object.values(CHAT_SCHEDULE_PERMISSIONS)) {
    policies[spec.functionName] = awsJson([
      "lambda",
      "get-policy",
      "--region",
      CHAT_SCHEDULE_REGION,
      "--function-name",
      spec.functionName,
      "--output",
      "json",
    ]);
    rules[spec.ruleName] = awsJson([
      "events",
      "describe-rule",
      "--region",
      CHAT_SCHEDULE_REGION,
      "--name",
      spec.ruleName,
      "--output",
      "json",
    ]);
  }
  return {
    accountId: identity.Account,
    region: CHAT_SCHEDULE_REGION,
    templateText,
    policies,
    rules,
  };
}

/**
 * An update of an existing stack may modify resources in place.
 * It may add only ADMIN_UPDATE_ADDITIONS.
 * Analytics IDs are additional only when environment is demo and
 * analyticsDeployment is enabled. Both values must be passed explicitly.
 * Marketing and chatbot IDs are additional only when environment is demo.
 * It may not remove or replace anything.
 * A demo or platform update may modify MarketingMailInvokePermission and
 * MarketingSchedulePermission when replacement is Conditional, the type is
 * AWS::Lambda::Permission, and their function, role, and rule dependencies
 * are not removed or replaced. The contact stack does not receive this exception.
 * A demo update may also leave ChatDispatchFunctionInvokePermission and
 * ChatIdleFunctionInvokePermission as Conditional only when the change set,
 * the SAM template, and the deployed rule and resource policy prove that
 * SourceArn still names the existing schedule rule. The function update must
 * stay in place: every function detail must have RequiresRecreation Never.
 * Every other conditional replacement is refused.
 * A demo measurement update may leave MeasureEdgeAnalyticsResource,
 * MeasureEdgeMeasureResource, and MeasureEdgeMethod conditional when their
 * only replacement signal is a dynamic RestApiId, ParentId, or ResourceId
 * reference and MeasureRestApi djte2mdcw9 is modified without replacement.
 * Their physical IDs must remain mpku3y, msi9op, and djte2mdcw9|msi9op|POST.
 * Protected logical ids: LeadsTable, ContactFunction, ContactRetryFunction,
 * ContactHttpApi, ContactLogGroup, ContactRetryLogGroup.
 * A create change set may add resources and still may not remove or replace them.
 * SAM's "No changes to deploy" message never reaches this checker.
 */

/**
 * @typedef {Object} ChatSchedulePolicyEvidence
 * @property {string} [Policy]
 */

/**
 * @typedef {Object} ChatScheduleRuleEvidence
 * @property {string} [Name]
 * @property {string} [Arn]
 * @property {string} [EventBusName]
 */

/**
 * Deployed evidence for the two chat schedule permission exceptions.
 * @typedef {Object} ChatScheduleEvidence
 * @property {string} [accountId]
 * @property {string} [region]
 * @property {string} [templateText]
 * @property {Record<string, ChatSchedulePolicyEvidence | null | undefined>} [policies]
 * @property {Record<string, ChatScheduleRuleEvidence | null | undefined>} [rules]
 */

/**
 * Every property accepted by findUnsafeChanges.
 * mode is optional because the default options object supplies no mode.
 * The recognized mode values are "create" and "update".
 * @typedef {Object} UnsafeChangeOptions
 * @property {string} [mode]
 * @property {string} [environment]
 * @property {string} [analyticsDeployment]
 * @property {string} [measureEdge]
 * @property {ChatScheduleEvidence} [chatScheduleEvidence]
 */

/**
 * @param {readonly object[]} changes
 * @param {UnsafeChangeOptions} [options]
 */
export function findUnsafeChanges(changes, options = {}) {
  const {
    mode,
    environment = "",
    analyticsDeployment = "disabled",
    measureEdge = "disabled",
    chatScheduleEvidence,
  } = options;
  const allowedAdditions = new Set(adminAdditions);
  if (analyticsAdditionsAllowed(environment, analyticsDeployment)) {
    for (const logicalId of analyticsAdditions) allowedAdditions.add(logicalId);
  }
  if (measureEdgeAdditionsAllowed(environment, analyticsDeployment, measureEdge)) {
    for (const logicalId of measureEdgeAdditions) allowedAdditions.add(logicalId);
  }
  if (marketingAdditionsAllowed(environment)) {
    for (const logicalId of marketingAdditions) allowedAdditions.add(logicalId);
  }
  if (chatAdditionsAllowed(environment)) {
    for (const logicalId of chatAdditions) allowedAdditions.add(logicalId);
  }
  const dependenciesStable = marketingPermissionDependenciesAreStable(changes);
  const findings = [];
  for (const change of changes ?? []) {
    const resource = change?.ResourceChange ?? {};
    const action = resource.Action ?? "";
    const replacement = resource.Replacement ?? "";
    const logicalId = resource.LogicalResourceId ?? "unknown";
    const reasons = [];
    if (environment === "prod" || environment === "platform") {
      const serialized = JSON.stringify(change);
      if (PRODUCTION_FORBIDDEN_TEXT.some((token) => serialized.includes(token))) {
        reasons.push("cross-environment or disabled-measurement reference");
      }
    }
    if (environment === "platform" && ["LeadsTable", "ContactHttpApi", "ContactFunction", "ContactRetryFunction"].includes(logicalId)) {
      reasons.push("platform stack must not own the contact resources");
    }
    const chatScheduleProven = isProvenChatSchedulePermission(
      resource,
      changes,
      mode,
      environment,
      chatScheduleEvidence,
    );
    if (action === "Remove") reasons.push("deletion");
    if (chatSchedulePermissionIds.has(logicalId) && action === "Import") reasons.push("import");
    const measureEdgeReferenceProven = isStableMeasureEdgeReference(resource, changes, {
      mode,
      environment,
      analyticsDeployment,
      measureEdge,
    });
    if (
      (replacement === "True" || replacement === "Conditional") &&
      !isStableMarketingPermission(resource, environment, dependenciesStable) &&
      !chatScheduleProven &&
      !measureEdgeReferenceProven
    ) {
      reasons.push("replacement");
    }
    if (
      chatSchedulePermissionIds.has(logicalId) &&
      action === "Modify" &&
      (replacement === "True" || replacement === "Conditional") &&
      !chatScheduleProven
    ) {
      reasons.push("chat schedule permission exception was not proven");
    }
    if (logicalId === "AnalyticsIngestFunction" && action === "Modify") {
      const codeUpdate = allowsInPlacePlatformUpdate(environment) && replacement !== "True" && replacement !== "Conditional";
      if (!codeUpdate) {
        reasons.push("analytics collector update must be a non-replacing demo or platform code change");
      }
    }
    if (mode === "update" && action === "Add") {
      if (protectedIds.has(logicalId)) {
        reasons.push("protected resource would be created again");
      } else if (!allowedAdditions.has(logicalId) && !(environment === "prod" && PRODUCTION_CHAT_ROUTE_ADDITIONS.has(logicalId))) {
        reasons.push("unexpected resource addition");
      }
    }
    if (reasons.length > 0) {
      findings.push({
        logicalId,
        action,
        replacement,
        resourceType: resource.ResourceType ?? "",
        reasons,
      });
    }
  }
  return findings;
}

export function inspectChangeSet(payload, mode, options = {}) {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      ok: false,
      error: "Change set JSON must be an object with a Changes array.",
    };
  }
  if (!Object.prototype.hasOwnProperty.call(payload, "Changes") || !Array.isArray(payload.Changes)) {
    return { ok: false, error: "Change set is missing the Changes array." };
  }
  if (payload.Changes.length === 0) {
    return {
      ok: false,
      error: "Change set has no resource changes. Refusing to execute an empty change set.",
    };
  }
  const findings = findUnsafeChanges(payload.Changes, {
    mode,
    environment: options.environment,
    analyticsDeployment: options.analyticsDeployment,
    measureEdge: options.measureEdge,
    chatScheduleEvidence: options.chatScheduleEvidence,
  });
  if (findings.length > 0) {
    return {
      ok: false,
      findings,
      error: "Change set proposes an unsafe resource change and was not executed.",
    };
  }
  return { ok: true, findings: [], count: payload.Changes.length };
}

export function inspectChangeSetFile(file, mode, options = {}) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (error && error.code === "ENOENT") {
      throw new Error("Change set file is missing.");
    }
    throw new Error("Change set file is unreadable.");
  }
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error("Change set file is not valid JSON.");
  }
  return inspectChangeSet(payload, mode, options);
}

function readOptionalArgument(argv, flag) {
  const index = argv.indexOf(flag);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`Pass a value after ${flag}.`);
  }
  return value;
}

function printFindings(findings) {
  console.error("Change set proposes an unsafe resource change and was not executed.");
  for (const finding of findings) {
    console.error(
      `${finding.logicalId} action=${finding.action} replacement=${finding.replacement || "n/a"} ${finding.reasons.join(", ")}`,
    );
  }
}

function readMode(argv) {
  const index = argv.indexOf("--mode");
  const mode = index === -1 ? "" : argv[index + 1];
  if (mode !== "update" && mode !== "create") {
    throw new Error("Change set mode must be update or create.");
  }
  return mode;
}

function readFileArgument(argv) {
  const index = argv.indexOf("--file");
  const file = index === -1 ? "" : argv[index + 1];
  if (!file || file.startsWith("--")) {
    throw new Error("Pass --file with the change set JSON path.");
  }
  return file;
}

const invokedDirectly = process.argv[1]?.endsWith("assert-safe-change-set.mjs");
if (invokedDirectly) {
  try {
    const file = readFileArgument(process.argv);
    const mode = readMode(process.argv);
    const options = {
      environment: readOptionalArgument(process.argv, "--environment"),
      analyticsDeployment: readOptionalArgument(process.argv, "--analytics-deployment"),
      measureEdge: readOptionalArgument(process.argv, "--measure-edge"),
    };
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      if (error && error.code === "ENOENT") throw new Error("Change set file is missing.");
      throw new Error("Change set file is unreadable.");
    }
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error("Change set file is not valid JSON.");
    }
    if (changeSetNeedsChatScheduleProof(payload)) {
      options.chatScheduleEvidence = loadChatScheduleEvidence();
    }
    const result = inspectChangeSet(payload, mode, options);
    if (!result.ok) {
      if (result.findings?.length) printFindings(result.findings);
      else console.error(result.error);
      process.exit(1);
    }
    console.log(`Change set is safe to execute (${result.count} resource change(s)).`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Change set inspection failed.");
    process.exit(1);
  }
}
