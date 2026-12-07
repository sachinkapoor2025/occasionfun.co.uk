import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function load(relativePath: string) {
  return JSON.parse(readFileSync(path.join(root, relativePath), "utf8")) as {
    Statement: Array<{
      Sid?: string;
      Effect: string;
      Action: string | string[];
      Resource?: string | string[];
      NotResource?: string | string[];
      Condition?: Record<string, unknown>;
    }>;
  };
}

const edge = load("infra/iam/occasionfun-cloudformation-demo-measure-edge-policy.json");
const inline = load("infra/iam/occasionfun-cloudformation-demo-execution-policy.json");
const tables = load("infra/iam/occasionfun-cloudformation-demo-analytics-tables-policy.json");

function actions(statement: { Action: string | string[] }): string[] {
  return Array.isArray(statement.Action) ? statement.Action : [statement.Action];
}

describe("demo measurement edge policy", () => {
  it("creates only the tagged distribution and manages this account's CloudFront resources", () => {
    expect(edge.Statement.map((entry) => entry.Sid)).toEqual([
      "CreateDemoMeasureDistribution",
      "TagDemoMeasureDistributionOnCreate",
      "ManageDemoMeasureDistribution",
      "CreateDemoMeasureOriginRequestPolicy",
      "ManageDemoMeasureOriginRequestPolicy",
      "DemoMeasureRestApi",
      "DemoMeasureRestApiPolicy",
    ]);
    expect(edge.Statement[0]).toMatchObject({
      Action: "cloudfront:CreateDistribution",
      Resource: "*",
      Condition: { StringEquals: { "aws:RequestTag/occasionfun:measure-edge": "demo" } },
    });
    expect(edge.Statement[1]).toMatchObject({
      Action: "cloudfront:TagResource",
      Resource: "arn:aws:cloudfront::796174527529:distribution/*",
      Condition: { StringEquals: { "aws:RequestTag/occasionfun:measure-edge": "demo" } },
    });
    const manage = edge.Statement[2];
    expect(manage?.Resource).toBe("arn:aws:cloudfront::796174527529:distribution/*");
    expect(manage?.Condition).toEqual({
      StringEquals: { "aws:ResourceTag/occasionfun:measure-edge": "demo" },
    });
    expect(actions(manage!)).toEqual([
      "cloudfront:GetDistribution",
      "cloudfront:GetDistributionConfig",
      "cloudfront:UpdateDistribution",
      "cloudfront:DeleteDistribution",
      "cloudfront:TagResource",
      "cloudfront:UntagResource",
      "cloudfront:ListTagsForResource",
    ]);
    expect(edge.Statement[3]).toMatchObject({
      Action: "cloudfront:CreateOriginRequestPolicy",
      Resource: "*",
    });
    expect(actions(edge.Statement[4]!)).toEqual([
      "cloudfront:GetOriginRequestPolicy",
      "cloudfront:GetOriginRequestPolicyConfig",
      "cloudfront:UpdateOriginRequestPolicy",
      "cloudfront:DeleteOriginRequestPolicy",
    ]);
    expect(edge.Statement[4]?.Resource).toBe("arn:aws:cloudfront::796174527529:origin-request-policy/*");
  });

  it("allows REST API configuration without delete, secrets, or a Lambda change", () => {
    const rest = edge.Statement.find((entry) => entry.Sid === "DemoMeasureRestApi");
    expect(actions(rest!)).toEqual([
      "apigateway:GET",
      "apigateway:POST",
      "apigateway:PUT",
      "apigateway:PATCH",
    ]);
    expect(rest?.Resource).toEqual([
      "arn:aws:apigateway:eu-west-2::/restapis/djte2mdcw9",
      "arn:aws:apigateway:eu-west-2::/restapis/djte2mdcw9/*",
    ]);
    const policy = edge.Statement.find((entry) => entry.Sid === "DemoMeasureRestApiPolicy");
    expect(policy?.Action).toBe("apigateway:UpdateRestApiPolicy");
    expect(policy?.Resource).toEqual([
      "arn:aws:apigateway:eu-west-2::/restapis",
      "arn:aws:apigateway:eu-west-2::/restapis/djte2mdcw9",
    ]);
    expect(JSON.stringify(policy?.Resource)).not.toContain("/restapis/*");
    const text = JSON.stringify(edge);
    expect(text).not.toContain("apigateway:DELETE");
    expect(text).not.toContain("secretsmanager:");
    expect(text).not.toContain("lambda:");
    expect(text).not.toContain("cloudformation:DeleteStack");
    expect(text).not.toContain("cloudformation:UpdateTerminationProtection");
  });

  it("leaves the existing inline denies unchanged and keeps the measure function permission where it already is", () => {
    const denies = inline.Statement.filter((entry) => entry.Effect === "Deny");
    expect(denies.some((entry) => actions(entry).includes("secretsmanager:CreateSecret"))).toBe(true);
    expect(denies.some((entry) => entry.Action === "apigateway:DELETE" && entry.NotResource === "arn:aws:apigateway:eu-west-2::/apis/*")).toBe(true);
    const measure = tables.Statement.find((entry) => entry.Sid === "DemoAnalyticsMeasureFunction");
    expect(actions(measure!)).toEqual(expect.arrayContaining(["lambda:AddPermission", "lambda:RemovePermission"]));
    expect(measure?.Resource).toBe("arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-measure");
  });
});
