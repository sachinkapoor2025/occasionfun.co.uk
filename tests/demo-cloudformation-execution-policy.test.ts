import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadPolicy(relativePath: string) {
  return JSON.parse(readFileSync(path.join(root, relativePath), "utf8")) as {
    Version: string;
    Statement: Statement[];
  };
}

type Statement = {
  Sid?: string;
  Effect: "Allow" | "Deny";
  Action: string | string[];
  Resource?: string | string[];
  NotResource?: string | string[];
  Condition?: Record<string, unknown>;
};

const inline = loadPolicy("infra/iam/occasionfun-cloudformation-demo-execution-policy.json");
const managed = loadPolicy("infra/iam/occasionfun-cloudformation-demo-analytics-tables-policy.json");

const ANALYTICS_ACTIONS = [
  "dynamodb:CreateTable",
  "dynamodb:DescribeTable",
  "dynamodb:DescribeContinuousBackups",
  "dynamodb:DescribeTimeToLive",
  "dynamodb:UpdateTable",
  "dynamodb:UpdateContinuousBackups",
  "dynamodb:UpdateTimeToLive",
  "dynamodb:ListTagsOfResource",
  "dynamodb:TagResource",
];

const VISITORS = "arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-demo-visitors";
const PAGE_VIEWS = "arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-demo-page-views";
const TRAFFIC_STATS = "arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-demo-traffic-stats";
const ANALYTICS_TABLE_RESOURCES = [
  VISITORS,
  `${VISITORS}/index/*`,
  PAGE_VIEWS,
  `${PAGE_VIEWS}/index/*`,
  TRAFFIC_STATS,
];
const MEASURE_ROLE = "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-analytics-measure";
const MEASURE_FUNCTION = "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-measure";
const MEASURE_LOG = "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-analytics-measure";
const MEASURE_LOGS = [MEASURE_LOG, `${MEASURE_LOG}:log-stream:`];
const ACTIVITY_ROLE = "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-analytics-activity";
const ACTIVITY_FUNCTION = "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-activity";
const ACTIVITY_LOG = "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-analytics-activity";
const ACTIVITY_LOGS = [ACTIVITY_LOG, `${ACTIVITY_LOG}:log-stream:`];
const LEADS = "arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-leads";
const PROD_LEADS = "arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-prod-leads";
const ANALYTICS_LOG =
  "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-analytics-ingest";
const ANALYTICS_LOGS = [ANALYTICS_LOG, `${ANALYTICS_LOG}:log-stream:`];
const ANALYTICS_ROLE = "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-analytics-ingest";
const ANALYTICS_FUNCTION = "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-ingest";
const ANALYTICS_ROLE_ACTIONS = [
  "iam:CreateRole",
  "iam:DeleteRole",
  "iam:GetRole",
  "iam:PutRolePolicy",
  "iam:GetRolePolicy",
  "iam:DeleteRolePolicy",
  "iam:ListRolePolicies",
];
const ADMIN_AUTHORIZER_ROLE = "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-admin-authorizer";
const ADMIN_API_ROLE = "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-admin-api";
const CONTACT_ROLES = [
  "arn:aws:iam::796174527529:role/occasionfun-co-uk-contact-ContactFunctionRole-gcznbGrVm1uN",
  "arn:aws:iam::796174527529:role/occasionfun-co-uk-contact-ContactRetryFunctionRole-YgUp8DkLDs9G",
];
const ADMIN_AUTHORIZER_FUNCTION = "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-admin-authorizer";
const ADMIN_API_FUNCTION = "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-admin-api";
const CONTACT_FUNCTIONS = [
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-contact",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-contact-retry",
];
const CHAT_ROLES = [
  "arn:aws:iam::796174527529:role/occasionfun-co-uk-chat-idle",
  "arn:aws:iam::796174527529:role/occasionfun-co-uk-chat-dispatch",
  "arn:aws:iam::796174527529:role/occasionfun-co-uk-chat-email",
];
const CHAT_FUNCTIONS = [
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-chat-idle",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-chat-dispatch",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-chat-email",
];
const CHAT_LOGS = ["idle", "dispatch", "email"].flatMap((name) => {
  const group = `arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-chat-${name}`;
  return [group, `${group}:*`];
});
const LAMBDA_LIFECYCLE = [
  "lambda:CreateFunction",
  "lambda:DeleteFunction",
  "lambda:GetFunction",
  "lambda:GetFunctionConfiguration",
  "lambda:UpdateFunctionCode",
  "lambda:UpdateFunctionConfiguration",
  "lambda:GetPolicy",
  "lambda:AddPermission",
  "lambda:RemovePermission",
  "lambda:ListTags",
  "lambda:TagResource",
  "lambda:UntagResource",
];
const ADMIN_AUTHORIZER_LOG =
  "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-admin-authorizer";
const ADMIN_API_LOG =
  "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-admin-api";
const ADMIN_LOGS = [
  ADMIN_AUTHORIZER_LOG,
  ADMIN_API_LOG,
  `${ADMIN_AUTHORIZER_LOG}:log-stream:`,
  `${ADMIN_API_LOG}:log-stream:`,
];
const PRODUCTION_RESOURCES = [
  "arn:aws:cloudformation:eu-west-2:796174527529:stack/occasionfun-co-uk-prod-contact/*",
  PROD_LEADS,
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-prod-*",
  "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-prod-*",
  "arn:aws:secretsmanager:eu-west-2:796174527529:secret:occasionfun-co-uk/contact/smtp-*",
  "arn:aws:s3:::occasionfun.co.uk",
  "arn:aws:s3:::occasionfun.co.uk/*",
  "arn:aws:s3:::www.occasionfun.co.uk",
  "arn:aws:s3:::www.occasionfun.co.uk/*",
];
// SHA-256 of the reconciled inline statements after removing the analytics-ingest additions.
// This is the 26-statement live policy. Option A's lifecycle Denies are not part of it.
const LIVE_AUTHORIZATION_SHA256 = "4e78f07c8970735a9b3ac8be693804c732b4fcc2b470dea946a93c3679d157c6";

function values(value?: string | string[]): string[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function iamCharacters(value: unknown): number {
  return JSON.stringify(value).replace(/\s/g, "").length;
}

function matchesResource(pattern: string, resource: string): boolean {
  if (pattern === "*" || pattern === resource) return true;
  if (pattern.endsWith("*")) return resource.startsWith(pattern.slice(0, -1));
  return false;
}

function apigatewayDeleteDenied(statements: Statement[], resource: string): boolean {
  return statements.some((statement) => {
    if (statement.Effect !== "Deny") return false;
    const actions = values(statement.Action);
    if (!actions.includes("*") && !actions.includes("apigateway:DELETE")) return false;
    const exceptions = values(statement.NotResource);
    if (exceptions.length > 0) return !exceptions.some((pattern) => matchesResource(pattern, resource));
    const resources = values(statement.Resource);
    return resources.length === 0 || resources.some((pattern) => matchesResource(pattern, resource));
  });
}

type PolicyDecision = "allowed" | "explicitDeny" | "implicitDeny";

function conditionMatches(condition: Statement["Condition"] | undefined, context: Record<string, string>): boolean {
  if (!condition) return true;
  const equals = condition.StringEquals as Record<string, string> | undefined;
  if (!equals) return false;
  return Object.entries(equals).every(([key, expected]) => context[key] === expected);
}

function statementMatches(statement: Statement, action: string, resource: string, context: Record<string, string>): boolean {
  const actions = values(statement.Action);
  if (!actions.includes("*") && !actions.includes(action)) return false;
  if (!conditionMatches(statement.Condition, context)) return false;
  if (action === "lambda:CreateEventSourceMapping") return values(statement.Resource).includes("*") && resource === "*";
  const exceptions = values(statement.NotResource);
  if (exceptions.length > 0) return !exceptions.some((pattern) => matchesResource(pattern, resource));
  const resources = values(statement.Resource);
  return resources.length === 0 || resources.some((pattern) => matchesResource(pattern, resource));
}

function decide(statements: Statement[], action: string, resource: string, context: Record<string, string> = {}): PolicyDecision {
  const matched = statements.filter((statement) => statementMatches(statement, action, resource, context));
  if (matched.some((statement) => statement.Effect === "Deny")) return "explicitDeny";
  if (matched.some((statement) => statement.Effect === "Allow")) return "allowed";
  return "implicitDeny";
}

function apigatewayDeleteAllowed(statements: Statement[], resource: string): boolean {
  if (apigatewayDeleteDenied(statements, resource)) return false;
  return statements.some((statement) => {
    if (statement.Effect !== "Allow") return false;
    const actions = values(statement.Action);
    if (!actions.includes("*") && !actions.includes("apigateway:DELETE")) return false;
    return values(statement.Resource).some((pattern) => matchesResource(pattern, resource));
  });
}

function withoutAnalyticsAdditions(statement: Statement): Statement | undefined {
  if (statement.Resource === ANALYTICS_ROLE) return undefined;
  const next = { ...statement };
  if (Array.isArray(next.NotResource)) {
    next.NotResource = next.NotResource.filter((resource) => !ANALYTICS_LOGS.includes(resource) && resource !== ANALYTICS_ROLE && resource !== ANALYTICS_FUNCTION);
  }
  if (Array.isArray(next.Resource)) {
    next.Resource = next.Resource.filter((resource) => !ANALYTICS_LOGS.includes(resource) && resource !== ANALYTICS_ROLE && resource !== ANALYTICS_FUNCTION);
  }
  return next;
}

function statementWith(action: string, field: "Resource" | "NotResource"): Statement {
  const found = inline.Statement.find((entry) => values(entry.Action).includes(action) && entry[field] !== undefined);
  if (!found) throw new Error(`${action} ${field} is missing`);
  return found;
}

describe("demo CloudFormation execution policy", () => {
  it("keeps the prior authorization apart from the analytics log group and role", () => {
    expect(inline.Statement).toHaveLength(27);
    expect(inline.Statement.some((entry) => entry.Sid !== undefined)).toBe(false);
    const liveDocument = JSON.parse(
      readFileSync(path.join(root, "infra/iam/DEMO_EMAIL_MARKETING_LIVE_INLINE_POLICY_RAW.json"), "utf8"),
    ).PolicyDocument as { Statement: Statement[] };
    const baseline = liveDocument.Statement.map(withoutAnalyticsAdditions).filter((entry): entry is Statement => entry !== undefined);
    expect(baseline).toHaveLength(25);
    const digest = createHash("sha256").update(JSON.stringify(baseline)).digest("hex");
    expect(digest).toBe(LIVE_AUTHORIZATION_SHA256);
    expect(inline.Statement.some((entry) => entry.Effect === "Deny" && values(entry.Action).includes("logs:DeleteLogGroup"))).toBe(false);
    expect(statementWith("logs:CreateLogGroup", "Resource").Resource).toEqual([...ADMIN_LOGS, ...ANALYTICS_LOGS, ...CHAT_LOGS]);
    expect(JSON.stringify(inline)).not.toContain(VISITORS);
    expect(JSON.stringify(inline)).not.toContain(PAGE_VIEWS);
    expect(JSON.stringify(inline)).not.toContain(TRAFFIC_STATS);
    expect(JSON.stringify(inline)).not.toContain("occasionfun-co-uk-demo-analytics-measure");
    expect(JSON.stringify(inline)).not.toContain("dynamodb:CreateTable");
  });

  it("allows the analytics role lifecycle on that role alone", () => {
    const roleAllow = inline.Statement.find((entry) => entry.Resource === ANALYTICS_ROLE);
    expect(roleAllow?.Effect).toBe("Allow");
    expect(values(roleAllow?.Action)).toEqual(ANALYTICS_ROLE_ACTIONS);
    expect(inline.Statement.some((entry) => entry.Effect === "Deny" && values(entry.Action).includes("iam:CreateRole"))).toBe(false);
    const passRole = inline.Statement.filter((entry) => values(entry.Action).includes("iam:PassRole"));
    expect(passRole.map((entry) => entry.Resource)).toEqual([
      CONTACT_ROLES,
      [ADMIN_AUTHORIZER_ROLE, ADMIN_API_ROLE, ANALYTICS_ROLE, ...CHAT_ROLES],
    ]);
    for (const entry of passRole) {
      expect(entry.Condition).toEqual({ StringEquals: { "iam:PassedToService": "lambda.amazonaws.com" } });
    }
    const adminRoleAllow = inline.Statement.find((entry) => values(entry.Action).includes("iam:CreateRole") && values(entry.Resource).includes(ADMIN_AUTHORIZER_ROLE));
    expect(values(adminRoleAllow?.Action)).toEqual(ANALYTICS_ROLE_ACTIONS);
    expect(adminRoleAllow?.Resource).toEqual([ADMIN_AUTHORIZER_ROLE, ADMIN_API_ROLE, ...CHAT_ROLES]);
    expect(inline.Statement.some((entry) => entry.Effect === "Allow" && values(entry.Action).some((action) => action.startsWith("iam:")) && values(entry.Resource).includes("*"))).toBe(false);
  });

  it("allows the analytics function lifecycle on that function alone", () => {
    const lifecycle = inline.Statement.find((entry) => values(entry.Action).includes("lambda:GetFunction") && values(entry.Action).includes("lambda:CreateFunction") && entry.Effect === "Allow");
    expect(values(lifecycle?.Action)).toEqual(LAMBDA_LIFECYCLE);
    expect(lifecycle?.Resource).toEqual([ADMIN_AUTHORIZER_FUNCTION, ADMIN_API_FUNCTION, ANALYTICS_FUNCTION, ...CHAT_FUNCTIONS]);
    expect(inline.Statement.some((entry) => entry.Effect === "Deny" && values(entry.Action).includes("lambda:CreateFunction"))).toBe(false);
    const contact = inline.Statement.find((entry) => JSON.stringify(entry.Resource) === JSON.stringify(CONTACT_FUNCTIONS));
    expect(contact?.Effect).toBe("Allow");
    expect(values(contact?.Action)).not.toContain("lambda:CreateFunction");
    expect(values(contact?.Action)).toContain("lambda:GetFunction");
    expect(inline.Statement.some((entry) => entry.Effect === "Allow" && values(entry.Action).some((action) => action.startsWith("lambda:")) && values(entry.Resource).some((resource) => resource === "*" || resource.endsWith("function:*")))).toBe(false);
  });

  it("stays under the inline policy quota", () => {
    const characters = iamCharacters(inline);
    expect(characters).toBeLessThan(10240);
    expect(characters).toBe(10195);
  });

  it("does not deny CreateFunction, so the analytics measure Allow stays effective", () => {
    const measureAllow = managed.Statement.find((entry) => entry.Sid === "DemoAnalyticsMeasureFunction");
    expect(measureAllow?.Effect).toBe("Allow");
    expect(values(measureAllow?.Action)).toContain("lambda:CreateFunction");
    expect(measureAllow?.Resource).toBe(MEASURE_FUNCTION);
    const blockingDeny = inline.Statement.find((entry) => {
      if (entry.Effect !== "Deny") return false;
      const actions = values(entry.Action);
      const matchesAction = actions.includes("*") || actions.includes("lambda:CreateFunction");
      if (!matchesAction) return false;
      const resources = values(entry.Resource);
      const exceptions = values(entry.NotResource);
      if (exceptions.length > 0) return !exceptions.includes(MEASURE_FUNCTION);
      return resources.length === 0 || resources.some((resource) => resource === "*" || resource === MEASURE_FUNCTION || (resource.endsWith("*") && MEASURE_FUNCTION.startsWith(resource.slice(0, -1))));
    });
    expect(blockingDeny).toBeUndefined();
    expect(JSON.stringify(inline)).not.toContain("occasionfun-co-uk-demo-analytics-measure");
    expect(JSON.stringify(inline)).not.toContain("occasionfun-co-uk-demo-marketing-mail");
  });

  it("allows the nine analytics table actions only from the managed policy", () => {
    expect(managed.Statement).toHaveLength(13);
    expect(managed.Statement[0]?.Effect).toBe("Allow");
    expect(values(managed.Statement[0]?.Action)).toEqual(ANALYTICS_ACTIONS);
    expect(values(managed.Statement[0]?.Resource)).toEqual(ANALYTICS_TABLE_RESOURCES);
    expect(JSON.stringify(managed)).not.toContain(`${TRAFFIC_STATS}/index`);
    expect(JSON.stringify(managed)).not.toContain("dynamodb:DeleteTable");
    expect(JSON.stringify(managed)).not.toContain('"Resource": "*"');
    expect(JSON.stringify(managed)).not.toContain("arn:aws:dynamodb:eu-west-2:796174527529:table/*");
    expect(iamCharacters(managed)).toBeLessThanOrEqual(6144);
  });

  it("allows the measure role, function, log group, and PassRole on those resources alone", () => {
    const role = managed.Statement.find((entry) => entry.Sid === "DemoAnalyticsMeasureRole");
    const pass = managed.Statement.find((entry) => entry.Sid === "DemoAnalyticsMeasurePassRole");
    const fn = managed.Statement.find((entry) => entry.Sid === "DemoAnalyticsMeasureFunction");
    const logs = managed.Statement.find((entry) => entry.Sid === "DemoAnalyticsMeasureLogs");
    expect(values(role?.Action)).toEqual(ANALYTICS_ROLE_ACTIONS);
    expect(role?.Resource).toBe(MEASURE_ROLE);
    expect(pass?.Action).toBe("iam:PassRole");
    expect(pass?.Resource).toBe(MEASURE_ROLE);
    expect(pass?.Condition).toEqual({ StringEquals: { "iam:PassedToService": "lambda.amazonaws.com" } });
    expect(values(fn?.Action)).toEqual(LAMBDA_LIFECYCLE);
    expect(fn?.Resource).toBe(MEASURE_FUNCTION);
    expect(values(logs?.Action)).toEqual([
      "logs:CreateLogGroup",
      "logs:DeleteLogGroup",
      "logs:PutRetentionPolicy",
      "logs:ListTagsForResource",
      "logs:TagResource",
      "logs:UntagResource",
    ]);
    expect(logs?.Resource).toEqual(MEASURE_LOGS);
    expect(JSON.stringify(managed)).not.toContain("occasionfun-co-uk-demo-analytics-ingest");
    expect(JSON.stringify(managed)).not.toContain("dynamodb:UpdateItem");
    expect(JSON.stringify(managed)).not.toContain("dynamodb:Scan");
  });

  it("keeps DeleteTable denied and leaves production protection unchanged", () => {
    const deletion = inline.Statement.find((entry) => values(entry.Action).includes("dynamodb:DeleteTable"));
    expect(deletion?.Effect).toBe("Deny");
    expect(deletion?.Resource).toBe("*");
    expect(inline.Statement.some((entry) => entry.Effect === "Allow" && values(entry.Action).includes("dynamodb:DeleteTable"))).toBe(false);
    expect(managed.Statement.some((entry) => values(entry.Action).includes("dynamodb:DeleteTable"))).toBe(false);
    const production = inline.Statement.find((entry) => values(entry.Resource).includes(PROD_LEADS));
    expect(production?.Effect).toBe("Deny");
    expect(production?.Action).toBe("*");
    expect(values(production?.Resource)).toEqual(PRODUCTION_RESOURCES);
    const leads = inline.Statement.find((entry) => values(entry.Resource).includes(LEADS));
    expect(leads?.Effect).toBe("Allow");
    expect(leads?.Resource).toBe(LEADS);
    expect(values(leads?.Action)).not.toContain("dynamodb:CreateTable");
    expect(values(leads?.Action)).not.toContain("dynamodb:DeleteTable");
  });

  it("keeps the chatbot queue, schedule, and event-source permissions in a separate document", () => {
    const chat = loadPolicy("infra/iam/occasionfun-cloudformation-demo-chat-execution-policy.json");
    expect(chat.Statement).toHaveLength(4);
    expect(iamCharacters(chat)).toBe(1431);
    expect(iamCharacters(chat)).toBeLessThanOrEqual(6144);
    expect(iamCharacters(inline) + iamCharacters(chat)).toBeGreaterThan(10240);
    const queues = chat.Statement.find((entry) => entry.Sid === "DemoChatQueues");
    const schedules = chat.Statement.find((entry) => entry.Sid === "DemoChatSchedules");
    const createMapping = chat.Statement.find((entry) => entry.Sid === "DemoChatCreateEventSourceMapping");
    const mapping = chat.Statement.find((entry) => entry.Sid === "DemoChatEmailEventSource");
    expect(createMapping?.Effect).toBe("Allow");
    expect(createMapping?.Action).toBe("lambda:CreateEventSourceMapping");
    expect(createMapping?.Resource).toBe("*");
    expect(createMapping?.Condition).toEqual({
      StringEquals: { "lambda:FunctionArn": CHAT_FUNCTIONS[2] },
    });
    expect(values(queues?.Action)).toEqual([
      "sqs:CreateQueue",
      "sqs:DeleteQueue",
      "sqs:GetQueueAttributes",
      "sqs:SetQueueAttributes",
      "sqs:GetQueueUrl",
      "sqs:ListQueueTags",
      "sqs:TagQueue",
      "sqs:UntagQueue",
    ]);
    expect(queues?.Resource).toEqual([
      "arn:aws:sqs:eu-west-2:796174527529:occasionfun-co-uk-chat-email",
      "arn:aws:sqs:eu-west-2:796174527529:occasionfun-co-uk-chat-email-dlq",
    ]);
    expect(values(schedules?.Resource)).toEqual([
      "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-idle",
      "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-dispatch",
    ]);
    expect(values(schedules?.Action)).toContain("events:PutRule");
    expect(values(schedules?.Action)).toContain("events:DeleteRule");
    expect(values(mapping?.Action)).toEqual([
      "lambda:GetEventSourceMapping",
      "lambda:UpdateEventSourceMapping",
      "lambda:DeleteEventSourceMapping",
    ]);
    expect(mapping?.Resource).toBe("arn:aws:lambda:eu-west-2:796174527529:event-source-mapping:*");
    expect(mapping?.Condition).toEqual({
      StringEquals: { "lambda:FunctionArn": CHAT_FUNCTIONS[2] },
    });
    const text = JSON.stringify(chat);
    expect(text).not.toContain("occasionfun-co-uk-prod");
    expect(text).not.toContain("occasionfun-co-uk-contact");
    expect(text).not.toContain("\"Action\": \"*\"");
    expect(chat.Statement.filter((entry) => values(entry.Resource).includes("*")).map((entry) => entry.Sid)).toEqual([
      "DemoChatCreateEventSourceMapping",
    ]);
    const script = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
    expect(script).not.toContain("demo-chat-execution-policy.json");
    const chatRoles = inline.Statement.filter((entry) => values(entry.Resource).some((resource) => CHAT_ROLES.includes(resource)));
    expect(chatRoles.some((entry) => values(entry.Action).includes("iam:TagRole"))).toBe(false);
    const passRole = inline.Statement.find((entry) => entry.Action === "iam:PassRole" && values(entry.Resource).includes(CHAT_ROLES[0]));
    expect(passRole?.Condition).toEqual({ StringEquals: { "iam:PassedToService": "lambda.amazonaws.com" } });
    expect(values(passRole?.Resource).filter((resource) => resource.includes("occasionfun-co-uk-chat-"))).toEqual(CHAT_ROLES);
  });

  it("documents the chatbot policy as customer-managed and keeps it off Production", () => {
    const deployment = readFileSync(path.join(root, "DEPLOYMENT.md"), "utf8");
    const chat = loadPolicy("infra/iam/occasionfun-cloudformation-demo-chat-execution-policy.json");
    expect(iamCharacters(inline)).toBeLessThanOrEqual(10240);
    expect(iamCharacters(chat)).toBeLessThanOrEqual(6144);
    expect(deployment).toContain("OccasionFunCloudFormationDemoChatExecutionPolicy");
    expect(deployment).toContain("infra/iam/occasionfun-cloudformation-demo-chat-execution-policy.json");
    expect(deployment).toContain("customer-managed IAM policy, not an inline policy");
    expect(deployment).toContain("Do not add it as another inline policy");
    expect(deployment).toContain("Attach it exclusively to `occasionfun-cloudformation-demo`");
    expect(deployment).toContain("Do not attach `OccasionFunCloudFormationDemoChatExecutionPolicy` to `occasionfun-cloudformation-production`");
    expect(deployment).toContain("Replace the inline policy first");
    expect(deployment).toContain("create-policy` returns the policy ARN");
    expect(deployment).toContain("does not record an ARN");
    expect(deployment).toContain("POLICY_ARN_RETURNED_BY_CREATE_POLICY");
    expect(deployment).not.toContain("arn:aws:iam::796174527529:policy/OccasionFunCloudFormationDemoChatExecutionPolicy");
    expect(deployment.indexOf("put-role-policy --role-name occasionfun-cloudformation-demo")).toBeLessThan(
      deployment.indexOf("create-policy --policy-name OccasionFunCloudFormationDemoChatExecutionPolicy"),
    );
    expect(deployment).toContain("list-role-policies --role-name occasionfun-cloudformation-demo");
    expect(deployment).toContain("list-attached-role-policies --role-name occasionfun-cloudformation-production");
    expect(deployment).toContain("IAM does not authorize create against the event-source-mapping resource type");
    const productionDocuments = readdirSync(path.join(root, "infra/iam"), { recursive: true }).flatMap((entry) => {
      const relative = String(entry).replaceAll("\\", "/");
      return relative.toLowerCase().includes("production") && relative.endsWith(".json") ? [relative] : [];
    });
    expect(productionDocuments.length).toBeGreaterThan(0);
    for (const relative of productionDocuments) {
      const text = readFileSync(path.join(root, "infra/iam", relative), "utf8");
      expect(text).not.toContain("occasionfun-co-uk-chat-");
      expect(text).not.toContain("OccasionFunCloudFormationDemoChatExecutionPolicy");
    }
    expect(JSON.stringify(chat)).not.toContain("occasionfun-co-uk-prod");
    expect(values(inline.Statement.find((entry) => entry.Effect === "Deny" && entry.Action === "*")?.Resource)).toEqual(PRODUCTION_RESOURCES);
  });

  it("keeps API Gateway delete denied for the contact route and for routes that do not exist yet", () => {
    const api = "arn:aws:apigateway:eu-west-2::/apis/0e6zpkvbkj";
    const resources = [
      api,
      `${api}/stages`,
      `${api}/stages/$default`,
      `${api}/routes/l2p9dfd`,
      `${api}/integrations/zd8biu4`,
      `${api}/routes/futurechat`,
      `${api}/integrations/futurechat`,
      `${api}/routes/unrelated`,
      `${api}/integrations/unrelated`,
    ];
    expect(inline.Statement).toEqual(expect.arrayContaining([
      expect.objectContaining({
        Effect: "Deny",
        Action: "apigateway:DELETE",
        Resource: [api, `${api}/*`],
      }),
    ]));
    for (const resource of resources) {
      expect(apigatewayDeleteDenied(inline.Statement, resource)).toBe(true);
      expect(apigatewayDeleteAllowed(inline.Statement, resource)).toBe(false);
    }
    expect(inline.Statement.some((entry) => entry.Effect === "Allow" && values(entry.Action).includes("apigateway:DELETE") && values(entry.Resource).some((resource) => resource.includes("/routes") || resource.includes("/integrations")))).toBe(false);
  });

  it("does not let the deploy script apply either policy", () => {
    const script = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
    expect(script).not.toContain("put-role-policy");
    expect(script).not.toContain("attach-role-policy");
    expect(script).not.toContain("create-policy");
    expect(script).not.toContain("analytics-tables-policy.json");
    expect(script).not.toContain("execution-policy.json");
  });

  it("excepts the chatbot and analytics activity resources from the analytics creation denies", () => {
    const baseline = loadPolicy("infra/iam/backups/2026-11-28-pre-concurrency/OccasionFunDemoAnalyticsReportDeployPolicy.json");
    const report = loadPolicy("infra/iam/occasionfun-cloudformation-demo-analytics-report-deploy-policy.json");
    const chat = loadPolicy("infra/iam/occasionfun-cloudformation-demo-chat-execution-policy.json");
    const marketing = loadPolicy("infra/iam/occasionfun-cloudformation-demo-marketing-campaigns-policy.proposed.json");
    expect(iamCharacters(report)).toBe(4868);
    expect(iamCharacters(report)).toBeLessThanOrEqual(6144);
    expect(iamCharacters(chat)).toBeLessThanOrEqual(6144);
    expect(report.Statement.map((entry) => entry.Sid)).toEqual([
      "DenyRoleCreationExceptExistingDemoAndReport",
      "DenyFunctionCreationExceptExistingDemoAndReport",
      "DenyLogGroupCreationExceptExistingDemoAndReport",
    ]);
    const relocated = baseline.Statement.filter((entry) => entry.Effect === "Allow");
    expect(relocated.map((entry) => entry.Sid)).toEqual([
      "AllowReportRole",
      "AllowReportPassRole",
      "AllowReportFunction",
      "AllowReportLogGroup",
    ]);
    for (const previous of relocated) {
      expect(managed.Statement.find((entry) => entry.Sid === previous.Sid)).toEqual(previous);
    }
    const chatLogs = ["idle", "dispatch", "email"].flatMap((name) => {
      const group = `arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-chat-${name}`;
      return [group, `${group}:log-stream:`];
    });
    const additions: Record<string, string[]> = {
      DenyRoleCreationExceptExistingDemoAndReport: [...CHAT_ROLES, ACTIVITY_ROLE],
      DenyFunctionCreationExceptExistingDemoAndReport: [...CHAT_FUNCTIONS, ACTIVITY_FUNCTION],
      DenyLogGroupCreationExceptExistingDemoAndReport: [...chatLogs, ...ACTIVITY_LOGS],
    };
    for (const current of report.Statement) {
      const previous = baseline.Statement.find((entry) => entry.Sid === current.Sid);
      expect(current.Effect).toBe(previous?.Effect);
      expect(current.Action).toEqual(previous?.Action);
      expect(current.Condition ?? null).toEqual(previous?.Condition ?? null);
      const added = current.Sid ? additions[current.Sid] : undefined;
      if (added) {
        expect(current.Effect).toBe("Deny");
        expect(current.Condition).toBeUndefined();
        expect(values(current.NotResource)).toEqual([...values(previous?.NotResource), ...added]);
      } else {
        expect(current).toEqual(previous);
      }
    }
    const identity = [...report.Statement, ...managed.Statement, ...marketing.Statement, ...inline.Statement, ...chat.Statement];
    const reportRole = "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-analytics-report";
    const reportFunction = "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-report";
    const reportLog = "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-analytics-report";
    const sendRole = "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-marketing-send";
    const sendFunction = "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-marketing-send";
    const sendLog = "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-marketing-send";
    for (const role of CHAT_ROLES) {
      expect(decide(identity, "iam:CreateRole", role)).toBe("allowed");
      expect(decide(identity, "iam:DeleteRole", role)).toBe("allowed");
    }
    for (const fn of CHAT_FUNCTIONS) {
      expect(decide(identity, "lambda:CreateFunction", fn)).toBe("allowed");
      expect(decide(identity, "lambda:DeleteFunction", fn)).toBe("allowed");
    }
    for (const group of chatLogs) {
      expect(decide(identity, "logs:CreateLogGroup", group)).toBe("allowed");
      expect(decide(identity, "logs:DeleteLogGroup", group)).toBe("allowed");
    }
    expect(decide(identity, "iam:CreateRole", "arn:aws:iam::796174527529:role/occasionfun-co-uk-chat-unrelated")).toBe("explicitDeny");
    expect(decide(identity, "lambda:CreateFunction", "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-chat-unrelated")).toBe("explicitDeny");
    expect(decide(identity, "logs:CreateLogGroup", "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-unrelated")).toBe("explicitDeny");
    expect(decide(identity, "iam:CreateRole", reportRole)).toBe("allowed");
    expect(decide(identity, "lambda:CreateFunction", reportFunction)).toBe("allowed");
    expect(decide(identity, "logs:CreateLogGroup", reportLog)).toBe("allowed");
    expect(decide(identity, "logs:CreateLogGroup", `${reportLog}:log-stream:`)).toBe("allowed");
    expect(decide(identity, "iam:CreateRole", sendRole)).toBe("allowed");
    expect(decide(identity, "lambda:CreateFunction", sendFunction)).toBe("allowed");
    expect(decide(identity, "logs:CreateLogGroup", sendLog)).toBe("allowed");
    expect(decide(identity, "logs:CreateLogGroup", `${sendLog}:log-stream:`)).toBe("allowed");
    expect(decide(chat.Statement, "lambda:CreateEventSourceMapping", "*", { "lambda:FunctionArn": CHAT_FUNCTIONS[2] })).toBe("allowed");
    expect(decide(identity, "lambda:CreateEventSourceMapping", "*", { "lambda:FunctionArn": CONTACT_FUNCTIONS[0] })).toBe("implicitDeny");
    expect(decide(identity, "lambda:CreateFunction", "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-prod-contact")).toBe("explicitDeny");
    expect(decide(identity, "events:DeleteRule", "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-contact-ContactRetryFunctionRetry-GHXjmJNlS8ce")).toBe("explicitDeny");
    const api = "arn:aws:apigateway:eu-west-2::/apis/0e6zpkvbkj";
    expect(apigatewayDeleteDenied(identity, api)).toBe(true);
    expect(apigatewayDeleteDenied(identity, `${api}/routes/l2p9dfd`)).toBe(true);
    expect(apigatewayDeleteDenied(identity, `${api}/integrations/zd8biu4`)).toBe(true);
    expect(apigatewayDeleteDenied(identity, `${api}/routes/futurechat`)).toBe(true);
    expect(apigatewayDeleteAllowed(identity, `${api}/routes/l2p9dfd`)).toBe(false);
  });

  it("allows the analytics activity resources without opening unrelated or production creation", () => {
    const report = loadPolicy("infra/iam/occasionfun-cloudformation-demo-analytics-report-deploy-policy.json");
    const chat = loadPolicy("infra/iam/occasionfun-cloudformation-demo-chat-execution-policy.json");
    const marketing = loadPolicy("infra/iam/occasionfun-cloudformation-demo-marketing-campaigns-policy.proposed.json");
    const sids = managed.Statement.map((entry) => entry.Sid);
    expect(new Set(sids).size).toBe(sids.length);
    const role = managed.Statement.find((entry) => entry.Sid === "DemoAnalyticsActivityRole");
    const pass = managed.Statement.find((entry) => entry.Sid === "DemoAnalyticsActivityPassRole");
    const fn = managed.Statement.find((entry) => entry.Sid === "DemoAnalyticsActivityFunction");
    const logs = managed.Statement.find((entry) => entry.Sid === "DemoAnalyticsActivityLogs");
    expect(values(role?.Action)).toEqual(ANALYTICS_ROLE_ACTIONS);
    expect(role?.Resource).toBe(ACTIVITY_ROLE);
    expect(pass?.Action).toBe("iam:PassRole");
    expect(pass?.Resource).toBe(ACTIVITY_ROLE);
    expect(pass?.Condition).toEqual({ StringEquals: { "iam:PassedToService": "lambda.amazonaws.com" } });
    expect(values(fn?.Action)).toEqual(LAMBDA_LIFECYCLE);
    expect(fn?.Resource).toBe(ACTIVITY_FUNCTION);
    expect(values(logs?.Action)).toEqual([
      "logs:CreateLogGroup",
      "logs:DeleteLogGroup",
      "logs:PutRetentionPolicy",
      "logs:ListTagsForResource",
      "logs:TagResource",
      "logs:UntagResource",
    ]);
    expect(logs?.Resource).toEqual(ACTIVITY_LOGS);
    expect(iamCharacters(managed)).toBe(5008);
    expect(iamCharacters(managed)).toBeLessThanOrEqual(6144);
    for (const entry of [role, pass, fn, logs]) {
      expect(values(entry?.Resource).some((resource) => resource === "*" || resource.endsWith("log-group:*") || resource.endsWith("function:*") || resource.endsWith("role/*"))).toBe(false);
    }
    const logDeny = report.Statement.find((entry) => entry.Sid === "DenyLogGroupCreationExceptExistingDemoAndReport");
    expect(values(logDeny?.NotResource)).toEqual(expect.arrayContaining(ACTIVITY_LOGS));
    const identity = [...report.Statement, ...managed.Statement, ...marketing.Statement, ...inline.Statement, ...chat.Statement];
    const lambdaService = { "iam:PassedToService": "lambda.amazonaws.com" };
    expect(decide(identity, "logs:CreateLogGroup", ACTIVITY_LOG)).toBe("allowed");
    expect(decide(identity, "logs:DeleteLogGroup", ACTIVITY_LOG)).toBe("allowed");
    expect(decide(identity, "logs:CreateLogGroup", `${ACTIVITY_LOG}:log-stream:`)).toBe("allowed");
    expect(decide(identity, "logs:DeleteLogGroup", `${ACTIVITY_LOG}:log-stream:`)).toBe("allowed");
    expect(decide(identity, "logs:CreateLogGroup", `${ACTIVITY_LOG}:log-stream:2026/12/01/stream`)).toBe("explicitDeny");
    expect(decide(identity, "logs:DeleteLogGroup", `${ACTIVITY_LOG}:log-stream:2026/12/01/stream`)).toBe("explicitDeny");
    expect(decide(identity, "logs:PutRetentionPolicy", ACTIVITY_LOG)).toBe("allowed");
    expect(decide(identity, "iam:CreateRole", ACTIVITY_ROLE)).toBe("allowed");
    expect(decide(identity, "iam:DeleteRole", ACTIVITY_ROLE)).toBe("allowed");
    expect(decide(identity, "lambda:CreateFunction", ACTIVITY_FUNCTION)).toBe("allowed");
    expect(decide(identity, "lambda:DeleteFunction", ACTIVITY_FUNCTION)).toBe("allowed");
    expect(decide(identity, "iam:PassRole", ACTIVITY_ROLE, lambdaService)).toBe("allowed");
    expect(decide(identity, "iam:PassRole", ACTIVITY_ROLE, { "iam:PassedToService": "ec2.amazonaws.com" })).toBe("implicitDeny");
    expect(decide(identity, "iam:PassRole", MEASURE_ROLE, lambdaService)).toBe("allowed");
    expect(decide(identity, "iam:CreateRole", MEASURE_ROLE)).toBe("allowed");
    expect(decide(identity, "lambda:CreateFunction", MEASURE_FUNCTION)).toBe("allowed");
    expect(decide(identity, "logs:CreateLogGroup", MEASURE_LOG)).toBe("allowed");
    expect(decide(identity, "iam:CreateRole", ADMIN_AUTHORIZER_ROLE)).toBe("allowed");
    expect(decide(identity, "lambda:CreateFunction", ADMIN_API_FUNCTION)).toBe("allowed");
    expect(decide(identity, "lambda:CreateFunction", "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-report")).toBe("allowed");
    for (const chatRole of CHAT_ROLES) expect(decide(identity, "iam:CreateRole", chatRole)).toBe("allowed");
    for (const chatFunction of CHAT_FUNCTIONS) expect(decide(identity, "lambda:CreateFunction", chatFunction)).toBe("allowed");
    expect(decide(identity, "iam:CreateRole", "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-analytics-unrelated")).toBe("explicitDeny");
    expect(decide(identity, "lambda:CreateFunction", "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-unrelated")).toBe("explicitDeny");
    expect(decide(identity, "logs:CreateLogGroup", "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-analytics-unrelated")).toBe("explicitDeny");
    expect(decide(identity, "logs:CreateLogGroup", `${ACTIVITY_LOG}-other`)).toBe("explicitDeny");
    expect(decide(identity, "iam:PassRole", "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-analytics-unrelated", lambdaService)).toBe("implicitDeny");
    expect(decide(identity, "lambda:CreateFunction", "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-prod-contact")).toBe("explicitDeny");
    expect(decide(identity, "iam:CreateRole", "arn:aws:iam::796174527529:role/occasionfun-cloudformation-production")).toBe("explicitDeny");
    expect(decide(identity, "logs:DeleteLogGroup", "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-prod-contact")).toBe("explicitDeny");
    const production = inline.Statement.find((entry) => values(entry.Resource).includes(PROD_LEADS));
    expect(production?.Effect).toBe("Deny");
    expect(production?.Action).toBe("*");
    expect(values(production?.Resource)).toEqual(PRODUCTION_RESOURCES);
  });
});
