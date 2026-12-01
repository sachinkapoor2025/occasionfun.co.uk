import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const proposed = JSON.parse(
  readFileSync(path.join(root, "infra/iam/occasionfun-cloudformation-demo-marketing-campaigns-policy.proposed.json"), "utf8"),
) as {
  Statement: Array<{
    Sid: string;
    Effect: string;
    Action: string | string[];
    Resource: string | string[];
    Condition?: { StringEquals?: Record<string, string> };
  }>;
};
const attached = JSON.parse(
  readFileSync(path.join(root, "infra/iam/occasionfun-cloudformation-demo-marketing-policy.json"), "utf8"),
) as { Statement: Array<{ Sid?: string }> };

function resources(value: string | string[]): string[] {
  return Array.isArray(value) ? value : [value];
}

describe("proposed demo marketing campaign execution policy", () => {
  it("leaves the attached marketing policy unchanged", () => {
    expect(attached.Statement.map((statement) => statement.Sid)).toEqual([
      "DemoMarketingTables",
      "DemoMarketingMailRole",
      "DemoMarketingMailPassRole",
      "DemoMarketingMailFunction",
      "DemoMarketingMailLogs",
    ]);
  });

  it("names only the new demo resources and passes roles only to Lambda", () => {
    const compact = JSON.stringify(proposed).replace(/\s/g, "");
    expect(compact.length).toBeLessThanOrEqual(6144);
    expect(proposed.Statement.every((statement) => statement.Effect === "Allow")).toBe(true);
    const sendFunction = "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-marketing-send";
    const wildcardStatements = proposed.Statement.filter((statement) => resources(statement.Resource).includes("*"));
    expect(wildcardStatements.map((statement) => statement.Sid)).toEqual(["DemoMarketingCreateEventSourceMapping"]);
    const scopedResources = proposed.Statement
      .filter((statement) => !wildcardStatements.includes(statement))
      .flatMap((statement) => resources(statement.Resource));
    expect(scopedResources.some((resource) => resource === "*")).toBe(false);
    expect(scopedResources.join(" ")).not.toContain("prod");
    expect(scopedResources.join(" ")).not.toContain("occasionfun-co-uk-leads");
    expect(scopedResources.join(" ")).not.toContain("k20xd6a2pd");
    expect(JSON.stringify(proposed)).not.toContain("DeleteTable");
    expect(JSON.stringify(proposed)).not.toContain("DescribeLogGroups");
    expect(JSON.stringify(proposed)).not.toContain("ListEventSourceMappings");
    const suffix = proposed.Statement.find((statement) => statement.Sid === "DemoMarketingCampaignLogStreamLifecycle");
    expect(suffix?.Action).toEqual(["logs:CreateLogGroup", "logs:DeleteLogGroup"]);
    expect(resources(suffix?.Resource ?? [])).toEqual([
      "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-marketing-mail:log-stream:",
      "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-marketing-send:log-stream:",
      "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-marketing-schedule:log-stream:",
      "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-marketing-unsubscribe:log-stream:",
    ]);
    const otherSuffix = proposed.Statement.filter((statement) => statement.Sid !== "DemoMarketingCampaignLogStreamLifecycle" && JSON.stringify(statement).includes(":log-stream:"));
    expect(otherSuffix).toEqual([]);
    const logs = proposed.Statement.find((statement) => statement.Sid === "DemoMarketingCampaignLogs");
    expect(resources(logs?.Resource ?? []).some((resource) => resource.includes(":log-stream:"))).toBe(false);
    const concurrency = proposed.Statement.find((statement) => statement.Sid === "DemoMarketingSendConcurrency");
    expect(concurrency?.Action).toBe("lambda:PutFunctionConcurrency");
    expect(concurrency?.Resource).toBe(sendFunction);
    const otherConcurrency = proposed.Statement.filter((statement) => statement.Sid !== "DemoMarketingSendConcurrency" && JSON.stringify(statement.Action).includes("PutFunctionConcurrency"));
    expect(otherConcurrency).toEqual([]);
    const pass = proposed.Statement.find((statement) => statement.Sid === "DemoMarketingCampaignPassRole");
    expect(pass?.Action).toBe("iam:PassRole");
    expect(resources(pass?.Resource ?? [])).toEqual([
      "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-marketing-send",
      "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-marketing-schedule",
      "arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-marketing-unsubscribe",
    ]);
    expect(pass?.Condition?.StringEquals?.["iam:PassedToService"]).toBe("lambda.amazonaws.com");
    const createMapping = proposed.Statement.find((statement) => statement.Sid === "DemoMarketingCreateEventSourceMapping");
    expect(createMapping?.Action).toBe("lambda:CreateEventSourceMapping");
    expect(createMapping?.Resource).toBe("*");
    expect(createMapping?.Condition?.StringEquals?.["lambda:FunctionArn"]).toBe(sendFunction);
    const mapping = proposed.Statement.find((statement) => statement.Sid === "DemoMarketingEventSourceMapping");
    expect(mapping?.Action).toEqual([
      "lambda:GetEventSourceMapping",
      "lambda:UpdateEventSourceMapping",
      "lambda:DeleteEventSourceMapping",
    ]);
    expect(mapping?.Resource).toBe("arn:aws:lambda:eu-west-2:796174527529:event-source-mapping:*");
    expect(mapping?.Condition?.StringEquals?.["lambda:FunctionArn"]).toBe(sendFunction);
    const rule = proposed.Statement.find((statement) => statement.Sid === "DemoMarketingScheduleRule");
    expect(resources(rule?.Action ?? [])).toContain("events:DeleteRule");
    expect(rule?.Resource).toBe("arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-demo-marketing-schedule");
    const otherDelete = proposed.Statement.filter((statement) => statement.Sid !== "DemoMarketingScheduleRule" && JSON.stringify(statement.Action).includes("DeleteRule"));
    expect(otherDelete).toEqual([]);
  });
});
