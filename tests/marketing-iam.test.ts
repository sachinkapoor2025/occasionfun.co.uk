import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const policy = JSON.parse(
  readFileSync(path.join(root, "infra/iam/occasionfun-cloudformation-demo-marketing-policy.json"), "utf8"),
) as {
  Statement: Array<{
    Sid?: string;
    Effect: string;
    Action: string | string[];
    Resource: string | string[];
    Condition?: { StringEquals?: Record<string, string> };
  }>;
};
const live = JSON.parse(
  readFileSync(path.join(root, "infra/iam/DEMO_EMAIL_MARKETING_LIVE_INLINE_POLICY_RAW.json"), "utf8"),
) as { PolicyDocument: unknown };
const execution = JSON.parse(
  readFileSync(path.join(root, "infra/iam/occasionfun-cloudformation-demo-execution-policy.json"), "utf8"),
) as {
  Statement: Array<{
    Effect?: string;
    Action?: string | string[];
    Resource?: string | string[];
    NotResource?: string | string[];
  }>;
};

const TABLES = [
  "arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-demo-marketing-settings",
  "arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-demo-marketing-credentials",
  "arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-demo-marketing-rate-limits",
];

function actions(value: string | string[]): string[] {
  return Array.isArray(value) ? value : [value];
}

describe("demo marketing CloudFormation policy", () => {
  it("allows control-plane changes for the three demo marketing tables and the mail function only", () => {
    expect(policy.Statement.map((statement) => statement.Sid)).toEqual([
      "DemoMarketingTables",
      "DemoMarketingMailRole",
      "DemoMarketingMailPassRole",
      "DemoMarketingMailFunction",
      "DemoMarketingMailLogs",
    ]);
    const tables = policy.Statement[0];
    expect(tables?.Resource).toEqual(TABLES);
    expect(actions(tables?.Action ?? [])).toContain("dynamodb:CreateTable");
    expect(actions(tables?.Action ?? [])).not.toContain("dynamodb:DeleteTable");
    expect(actions(tables?.Action ?? [])).not.toContain("dynamodb:GetItem");
    expect(actions(tables?.Action ?? [])).not.toContain("dynamodb:PutItem");
    const text = JSON.stringify(policy);
    expect(text).not.toContain("secretsmanager");
    expect(text).not.toContain("occasionfun-co-uk-leads");
    expect(text).not.toContain("occasionfun-co-uk-prod");
    expect(text).not.toContain("sqs");
    expect(text).toContain("arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-marketing-mail");
    expect(text).toContain("arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-marketing-mail");
    expect(text).not.toContain("function:*");
    expect(text).not.toContain("*");
    expect(text).not.toContain(":log-stream:");
    expect(text).not.toContain("dynamodb:DeleteItem");
    expect(text).not.toContain("dynamodb:GetItem");
    expect(text).not.toContain("dynamodb:PutItem");

    const role = policy.Statement[1];
    expect(role?.Resource).toBe("arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-marketing-mail");
    expect(actions(role?.Action ?? [])).toEqual([
      "iam:CreateRole",
      "iam:DeleteRole",
      "iam:GetRole",
      "iam:PutRolePolicy",
      "iam:GetRolePolicy",
      "iam:DeleteRolePolicy",
      "iam:ListRolePolicies",
    ]);

    const pass = policy.Statement[2];
    expect(pass?.Action).toBe("iam:PassRole");
    expect(pass?.Resource).toBe("arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-marketing-mail");
    expect(pass?.Condition).toEqual({ StringEquals: { "iam:PassedToService": "lambda.amazonaws.com" } });

    const fn = policy.Statement[3];
    expect(fn?.Resource).toBe("arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-marketing-mail");
    expect(actions(fn?.Action ?? [])).toContain("lambda:CreateFunction");
    expect(actions(fn?.Action ?? [])).toContain("lambda:DeleteFunction");
    expect(actions(fn?.Action ?? [])).toContain("lambda:AddPermission");

    const logs = policy.Statement[4];
    expect(actions(logs?.Action ?? [])).toEqual([
      "logs:CreateLogGroup",
      "logs:DeleteLogGroup",
      "logs:PutRetentionPolicy",
      "logs:ListTagsForResource",
      "logs:TagResource",
      "logs:UntagResource",
    ]);
    expect(logs?.Resource).toBe(
      "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-marketing-mail",
    );
    expect(actions(logs?.Action ?? []).some((action) => action.includes("LogStream") || action.includes("PutLogEvents"))).toBe(false);
  });

  it("leaves the reconciled demo execution policy equal to the live baseline", () => {
    const schedule = "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-demo-marketing-schedule";
    const proposed = execution.Statement.flatMap((statement) => {
      if (!Array.isArray(statement.Resource)) return [statement];
      const resource = statement.Resource.filter((item) => !item.includes("occasionfun-co-uk-chat-"));
      return resource.length === 0 ? [] : [{ ...statement, Resource: resource }];
    }).filter((statement) => statement.Action !== "events:DeleteRule").map((statement) => {
      if (statement.Effect !== "Deny" || !actions(statement.Action ?? []).includes("dynamodb:DeleteTable")) return statement;
      const list = actions(statement.Action ?? []);
      const at = list.indexOf("dynamodb:DeleteTable");
      return { ...statement, Action: [...list.slice(0, at + 1), "events:DeleteRule", ...list.slice(at + 1)] };
    });
    expect({ ...execution, Statement: proposed }).toEqual(live.PolicyDocument);
    expect(execution.Statement.find((statement) => statement.Action === "events:DeleteRule")?.NotResource).toEqual([
      schedule,
      "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-idle",
      "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-dispatch",
    ]);
    const analytics = JSON.parse(
      readFileSync(path.join(root, "infra/iam/occasionfun-cloudformation-demo-analytics-tables-policy.json"), "utf8"),
    ) as { Statement: Array<{ Sid?: string; Action?: string | string[]; Resource?: string }> };
    const measure = analytics.Statement.find((statement) => statement.Sid === "DemoAnalyticsMeasureFunction");
    expect(actions(measure?.Action ?? [])).toContain("lambda:CreateFunction");
    expect(measure?.Resource).toBe(
      "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-measure",
    );
  });

  it("is not attached by the deploy scripts", () => {
    const windows = readFileSync(path.join(root, "scripts/deploy-contact-stack-windows.mjs"), "utf8");
    const bash = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
    for (const script of [windows, bash]) {
      expect(script).not.toContain("occasionfun-cloudformation-demo-marketing-policy.json");
      expect(script).not.toContain("attach-role-policy");
    }
  });
});
