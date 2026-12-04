import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const template = JSON.parse(
  readFileSync(path.join(root, "infra/contact-api/template.demo-analytics-table-import.json"), "utf8"),
) as {
  Resources: Record<string, {
    Type: string;
    DeletionPolicy?: string;
    UpdateReplacePolicy?: string;
    Properties?: Record<string, unknown>;
  }>;
};
const imports = JSON.parse(
  readFileSync(path.join(root, "infra/contact-api/demo-analytics-table-import-resources.json"), "utf8"),
) as Array<{
  ResourceType: string;
  LogicalResourceId: string;
  ResourceIdentifier: { TableName: string };
}>;

const CURRENT_STACK_RESOURCES = [
  "AdminApiFunction",
  "AdminApiInvokePermission",
  "AdminApiLogGroup",
  "AdminApiRole",
  "AdminAuthorizerFunction",
  "AdminAuthorizerInvokePermission",
  "AdminAuthorizerLogGroup",
  "AdminAuthorizerRole",
  "AdminEnquiryListInvokePermission",
  "AdminEnquiryReadInvokePermission",
  "AdminEnquiryReviewInvokePermission",
  "AdminEnquirySummaryInvokePermission",
  "AdminGroup",
  "AdminHttpApi",
  "AdminHttpApiApiGatewayDefaultStage",
  "AdminUserPool",
  "AdminUserPoolClient",
  "ContactFunction",
  "ContactFunctionPostContactPermission",
  "ContactFunctionRole",
  "ContactHttpApi",
  "ContactHttpApiApiGatewayDefaultStage",
  "ContactLogGroup",
  "ContactRetryFunction",
  "ContactRetryFunctionRetrySchedule",
  "ContactRetryFunctionRole",
  "ContactRetryLogGroup",
  "LeadsTable",
];

const CURRENT_RESOURCE_SHA256 = "66f7b2ed2cff166faf749057261471c00aa8c98c93b3053511a3e4450f554dd4";

describe("demo analytics table import template", () => {
  it("adds only the two existing tables to the current stack resources", () => {
    const ids = Object.keys(template.Resources);
    expect(ids).toHaveLength(30);
    expect(ids.filter((id) => !CURRENT_STACK_RESOURCES.includes(id)).sort()).toEqual(["PageViewsTable", "VisitorsTable"]);
    const preserved = { ...template.Resources };
    delete preserved.VisitorsTable;
    delete preserved.PageViewsTable;
    expect(createHash("sha256").update(JSON.stringify(preserved)).digest("hex")).toBe(CURRENT_RESOURCE_SHA256);
    for (const id of [
      "AnalyticsIngestLogGroup",
      "AnalyticsIngestRole",
      "AnalyticsIngestFunction",
      "AnalyticsIngestFunctionPostCollectPermission",
      "AnalyticsHttpApi",
      "AnalyticsHttpApiApiGatewayDefaultStage",
    ]) {
      expect(template.Resources[id]).toBeUndefined();
    }
  });

  it("retains both tables and identifies them by TableName", () => {
    expect(imports).toEqual([
      {
        ResourceType: "AWS::DynamoDB::Table",
        LogicalResourceId: "VisitorsTable",
        ResourceIdentifier: { TableName: "occasionfun-co-uk-demo-visitors" },
      },
      {
        ResourceType: "AWS::DynamoDB::Table",
        LogicalResourceId: "PageViewsTable",
        ResourceIdentifier: { TableName: "occasionfun-co-uk-demo-page-views" },
      },
    ]);
    for (const [id, tableName] of [
      ["VisitorsTable", "occasionfun-co-uk-demo-visitors"],
      ["PageViewsTable", "occasionfun-co-uk-demo-page-views"],
    ] as const) {
      const resource = template.Resources[id];
      expect(resource.Type).toBe("AWS::DynamoDB::Table");
      expect(resource.DeletionPolicy).toBe("Retain");
      expect(resource.UpdateReplacePolicy).toBe("Retain");
      expect(resource.Properties?.TableName).toBe(tableName);
      expect(resource.Properties?.BillingMode).toBe("PAY_PER_REQUEST");
      expect(JSON.stringify(resource)).not.toContain("dynamodb:DeleteTable");
    }
  });

  it("keeps the import procedure separate from normal deployment", () => {
    const script = readFileSync(path.join(root, "scripts/import-demo-analytics-tables.sh"), "utf8");
    const normal = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
    expect(script).toContain("--change-set-type IMPORT");
    expect(script).toContain("occasionfun-co-uk-contact");
    expect(script).toContain("occasionfun-cloudformation-demo");
    expect(script).not.toContain("aws cloudformation execute-change-set");
    expect(script).toContain("Refusing the production CloudFormation role");
    expect(script).toContain("--resources-to-import");
    expect(normal).toContain(
      "CREATE_COMPLETE|UPDATE_COMPLETE|UPDATE_ROLLBACK_COMPLETE|IMPORT_COMPLETE",
    );
    expect(normal.replaceAll("IMPORT_COMPLETE", "")).not.toContain("IMPORT");
    expect(normal).not.toContain("--change-set-type IMPORT");
    expect(normal).not.toContain("--resources-to-import");
    expect(normal).not.toContain("aws cloudformation create-change-set");
    expect(normal).not.toContain("import-demo-analytics-tables.sh");
    expect(normal).not.toContain("template.demo-analytics-table-import.json");
  });
});
