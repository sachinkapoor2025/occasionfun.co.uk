import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

type Statement = {
  Sid?: string;
  Effect: "Allow" | "Deny";
  Action?: string | string[];
  NotAction?: string | string[];
  Resource?: string | string[];
  NotResource?: string | string[];
  Condition?: Record<string, unknown>;
};

function readJson(relativePath: string) {
  return JSON.parse(readFileSync(path.join(root, relativePath), "utf8")) as {
    RoleName?: string;
    PolicyName?: string;
    Version?: string;
    PolicyDocument?: { Version: string; Statement: Statement[] };
    Statement?: Statement[];
  };
}

function values(value?: string | string[]): string[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

function characters(value: unknown): number {
  return JSON.stringify(value).replace(/\s/g, "").length;
}

function matchesResource(pattern: string, resource: string): boolean {
  if (pattern === "*" || pattern === resource) return true;
  if (pattern.endsWith("*")) return resource.startsWith(pattern.slice(0, -1));
  return false;
}

function denied(statements: Statement[], action: string, resource: string): boolean {
  return statements.some((statement) => {
    if (statement.Effect !== "Deny") return false;
    const actions = values(statement.Action);
    if (!actions.includes("*") && !actions.includes(action)) return false;
    const exceptions = values(statement.NotResource);
    if (exceptions.length > 0) return !exceptions.some((pattern) => matchesResource(pattern, resource));
    const resources = values(statement.Resource);
    return resources.length === 0 || resources.some((pattern) => matchesResource(pattern, resource));
  });
}

const liveResponse = readJson("infra/iam/DEMO_EMAIL_MARKETING_LIVE_INLINE_POLICY_RAW.json");
const live = liveResponse.PolicyDocument;
const execution = readJson("infra/iam/occasionfun-cloudformation-demo-execution-policy.json");
const analytics = readJson("infra/iam/occasionfun-cloudformation-demo-analytics-tables-policy.json");
const marketing = readJson("infra/iam/occasionfun-cloudformation-demo-marketing-policy.json");
const template = readFileSync(path.join(root, "infra/contact-api/template.yaml"), "utf8");

const MEASURE = "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-measure";
const AUTHORIZER = "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-admin-authorizer";
const ADMIN_API = "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-admin-api";
const INGEST = "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-ingest";
const PROD_LOG_STREAMS = "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-prod-*:*";

if (!live || !execution.Statement || !analytics.Statement || !marketing.Statement) {
  throw new Error("A required policy document is missing");
}

describe("live Demo execution policy reconciliation", () => {
  it("uses the recovered 26-statement live document as the local execution policy", () => {
    expect(liveResponse.RoleName).toBe("occasionfun-cloudformation-demo");
    expect(liveResponse.PolicyName).toBe("OccasionFunCloudFormationDemoExecutionPolicy");
    expect(live?.Statement).toHaveLength(26);
    expect(characters(live)).toBe(8759);
    const schedule = "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-demo-marketing-schedule";
    const proposed = execution.Statement ?? [];
    expect(proposed).toHaveLength(27);
    const deleteRule = proposed.find((statement) => statement.Action === "events:DeleteRule");
    expect(deleteRule).toEqual({
      Effect: "Deny",
      Action: "events:DeleteRule",
      NotResource: [
        schedule,
        "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-idle",
        "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-dispatch",
      ],
    });
    expect(denied(proposed, "events:DeleteRule", schedule)).toBe(false);
    expect(denied(proposed, "events:DeleteRule", "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-idle")).toBe(false);
    expect(denied(proposed, "events:DeleteRule", "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-dispatch")).toBe(false);
    expect(denied(proposed, "events:DeleteRule", "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-contact-ContactRetryFunctionRetry-GHXjmJNlS8ce")).toBe(true);
    expect(denied(proposed, "dynamodb:DeleteTable", "arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-leads")).toBe(true);
    const restored = {
      ...execution,
      Statement: proposed.flatMap((statement) => {
        if (Array.isArray(statement.Resource)) {
          const resource = statement.Resource.filter((item) => !item.includes("occasionfun-co-uk-chat-"));
          if (resource.length === 0) return [];
          statement = { ...statement, Resource: resource };
        }
        if (statement.Action === "events:DeleteRule") return [];
        if (statement.Effect === "Deny" && values(statement.Action).includes("dynamodb:DeleteTable")) {
          const actions = values(statement.Action);
          const deleteAt = actions.indexOf("dynamodb:DeleteTable");
          return [{ ...statement, Action: [...actions.slice(0, deleteAt + 1), "events:DeleteRule", ...actions.slice(deleteAt + 1)] }];
        }
        return [statement];
      }),
    };
    expect(restored).toEqual(live);
  });

  it("keeps CreateFunction effective for measure, authorizer, admin API, and ingest", () => {
    const inline = execution.Statement ?? [];
    const measureAllow = analytics.Statement?.find((statement) => statement.Sid === "DemoAnalyticsMeasureFunction");
    expect(values(measureAllow?.Action)).toContain("lambda:CreateFunction");
    expect(measureAllow?.Resource).toBe(MEASURE);
    for (const resource of [MEASURE, AUTHORIZER, ADMIN_API, INGEST]) {
      expect(denied(inline, "lambda:CreateFunction", resource)).toBe(false);
    }
    const inlineAllow = inline.find(
      (statement) => statement.Effect === "Allow" && values(statement.Action).includes("lambda:CreateFunction"),
    );
    expect(values(inlineAllow?.Resource)).toEqual([
      AUTHORIZER,
      ADMIN_API,
      INGEST,
      "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-chat-idle",
      "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-chat-dispatch",
      "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-chat-email",
    ]);
  });

  it("keeps the live production Deny and does not add the separate log-stream ARN", () => {
    const production = (execution.Statement ?? []).find(
      (statement) => statement.Effect === "Deny" && statement.Action === "*",
    );
    const resources = values(production?.Resource);
    expect(resources).toContain("arn:aws:cloudformation:eu-west-2:796174527529:stack/occasionfun-co-uk-prod-contact/*");
    expect(resources).toContain("arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-prod-leads");
    expect(resources).toContain("arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-prod-*");
    expect(resources).toContain("arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-prod-*");
    expect(resources).toContain("arn:aws:secretsmanager:eu-west-2:796174527529:secret:occasionfun-co-uk/contact/smtp-*");
    expect(resources).toContain("arn:aws:s3:::occasionfun.co.uk");
    expect(resources).toContain("arn:aws:s3:::www.occasionfun.co.uk");
    expect(resources).not.toContain(PROD_LOG_STREAMS);
    expect(denied(execution.Statement ?? [], "lambda:CreateFunction", MEASURE)).toBe(false);
  });

  it("keeps contact and API Gateway deployment statements from the live policy", () => {
    const statements = execution.Statement ?? [];
    const contact = statements.find((statement) =>
      values(statement.Resource).includes("arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-contact"),
    );
    expect(contact?.Effect).toBe("Allow");
    expect(values(contact?.Action)).toContain("lambda:GetFunction");
    expect(values(contact?.Action)).not.toContain("lambda:CreateFunction");
    const gateway = statements.find(
      (statement) =>
        statement.Effect === "Allow" &&
        values(statement.Resource).includes("arn:aws:apigateway:eu-west-2::/apis/*"),
    );
    expect(values(gateway?.Action)).toEqual([
      "apigateway:GET",
      "apigateway:POST",
      "apigateway:PUT",
      "apigateway:PATCH",
      "apigateway:DELETE",
    ]);
    expect(statements.some((statement) => statement.Effect === "Deny" && values(statement.NotAction).length > 0)).toBe(false);
  });

  it("keeps marketing deployment permissions in the separate Demo policy", () => {
    const text = JSON.stringify(marketing);
    const executionText = JSON.stringify(execution);
    expect(executionText.match(/marketing/g)).toEqual(["marketing"]);
    expect(executionText).toContain("rule/occasionfun-co-uk-demo-marketing-schedule");
    expect(executionText).not.toContain("occasionfun-co-uk-demo-marketing-mail");
    expect(text).toContain("arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-marketing-mail");
    expect(text).not.toContain("occasionfun-co-uk-prod");
    expect(text).not.toContain("occasionfun-co-uk-leads");
    expect(text).not.toContain("secretsmanager");
    expect(text).not.toContain("cloudformation:");
    expect(text).not.toContain("dynamodb:GetItem");
    expect(text).not.toContain("dynamodb:PutItem");
    const windows = readFileSync(path.join(root, "scripts/deploy-contact-stack-windows.mjs"), "utf8");
    const bash = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
    for (const script of [windows, bash]) {
      expect(script).toContain("occasionfun-cloudformation-production");
      expect(script).not.toContain("occasionfun-cloudformation-demo-marketing-policy.json");
    }
  });

  it("keeps the admin API from reading the marketing password and limits the mail role", () => {
    const adminStart = template.indexOf("\n  AdminApiRole:");
    const admin = template.slice(adminStart, template.indexOf("\n  AdminAuthorizerFunction:"));
    const credentialWrite = admin.slice(admin.indexOf("PolicyName: marketing-credential-write"), admin.indexOf("PolicyName: marketing-mail-invoke"));
    expect(credentialWrite).toContain("dynamodb:PutItem");
    expect(credentialWrite).not.toContain("dynamodb:GetItem");

    const mailStart = template.indexOf("\n  MarketingMailRole:");
    const mail = template.slice(mailStart, template.indexOf("\n  MarketingMailFunction:"));
    const credentialRead = mail.slice(mail.indexOf("PolicyName: marketing-credential-read"), mail.indexOf("PolicyName: marketing-rate-limits"));
    expect(credentialRead).toContain("dynamodb:GetItem");
    expect(credentialRead).not.toContain("dynamodb:PutItem");
    expect(mail).toContain("!GetAtt MarketingRateLimitTable.Arn");
    expect(mail).not.toContain("LeadsTable");
    expect(mail).not.toContain("secretsmanager");
    expect(template.indexOf("SMTP_SECRET_ARN", mailStart)).toBe(-1);
  });
});
