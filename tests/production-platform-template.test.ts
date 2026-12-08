import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SMTP_SECRET_ARN } from "../scripts/deployment-targets.mjs";
import { renderContactTemplate } from "../scripts/render-contact-template.mjs";
import { renderPlatformTemplate } from "../scripts/render-platform-template.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(path.join(root, "infra/contact-api/template.yaml"), "utf8");

describe("production platform template", () => {
  const platform = renderPlatformTemplate(source);
  const contact = renderContactTemplate(source, "prod");

  it("keeps the leads table in the contact stack and out of the platform stack", () => {
    expect(contact).toContain("TableName: occasionfun-co-uk-prod-leads");
    expect(contact).toContain("DeletionPolicy: Retain");
    expect(contact).toContain("DeletionProtectionEnabled: true");
    expect(contact).toContain("Path: /chat/start");
    expect(contact).toContain('CHATBOT_ENABLED: "true"');
    expect(contact).not.toContain("ChatEmailWorkerFunction");
    expect(platform).not.toMatch(/^ {2}LeadsTable:/m);
    expect(platform).toContain("LeadsTableName:");
    expect(platform).toContain("!Ref LeadsTableArn");
    expect(platform).not.toContain("!GetAtt LeadsTable.Arn");
  });

  it("uses the existing SMTP secret and disables country measurement", () => {
    expect(platform).toContain(`Default: ${SMTP_SECRET_ARN}`);
    for (const logicalId of ["ChatEmailWorkerFunction", "MarketingMailFunction", "MarketingSendFunction"]) {
      const start = platform.indexOf(`  ${logicalId}:`);
      const next = platform.slice(start + 1).search(/\n {2}[A-Za-z]/);
      const block = platform.slice(start, start + 1 + next);
      expect(block).toContain("SMTP_SECRET_ARN: !Ref SmtpSecretArn");
      expect(block).not.toContain("MARKETING_CREDENTIAL_TABLE_NAME");
    }
    expect(platform.match(/SMTP_SECRET_ARN: !Ref SmtpSecretArn/g)?.length).toBeGreaterThanOrEqual(3);
    expect(contact.match(/SMTP_SECRET_ARN: !Ref SmtpSecretArn/g)).toHaveLength(2);
    expect(platform.match(/AGGREGATE_MEASUREMENT_ENABLED: "false"/g)).toHaveLength(1);
    expect(platform).toContain('MEASURE_TRUSTED_API_ID: ""');
    expect(platform).not.toContain("AWS::CloudFront::Distribution");
    expect(platform).not.toContain("AWS::CloudFront::OriginRequestPolicy");
    expect(platform).not.toContain("MeasureOriginRequestPolicy");
    expect(platform).not.toContain("ORIGIN_VERIFY_SECRET");
    expect(platform).not.toContain('AGGREGATE_MEASUREMENT_ENABLED: "true"');
    expect(platform).not.toContain("geolite2");
    expect(platform).toContain("[PROD]");
    expect(platform).not.toContain("[DEMO]");
  });

  it("does not copy demo names, pools, or APIs", () => {
    for (const token of [
      "occasionfun-co-uk-demo-",
      "eu-west-2_Pw5MnHIuu",
      "2coqaaar11pbtkrmqb7geprem9",
      "0e6zpkvbkj",
      "0yjlr5feea",
      "aemswyltyc",
      "ccye2r23v3",
      "amplifyapp.com",
      "BEGIN DEMO",
      "DeletionPolicy: Delete",
    ]) {
      expect(platform).not.toContain(token);
    }
    expect(platform).toContain("occasionfun-co-uk-prod-users");
    expect(platform).toContain("occasionfun-co-uk-prod-chat-email");
    expect(platform).toContain("AllowAdminCreateUserOnly: false");
    expect(platform).toContain("GroupName: admin");
    expect(platform).toContain("DeletionProtection: !If [CognitoEstablished, ACTIVE, INACTIVE]");
    expect(platform).not.toMatch(/^ {6}DeletionProtection: ACTIVE$/m);
  });

  it("protects the platform user pool, tables, and chat queues from replacement", () => {
    const policy = JSON.parse(
      readFileSync(path.join(root, "infra/iam/occasionfun-prod-platform-stack-policy.json"), "utf8"),
    ) as { Statement: Array<{ Effect: string; Action: string | string[]; Resource: string | string[] }> };
    const resources = new Map<string, string>();
    for (const match of platform.matchAll(/^  ([A-Za-z0-9]+):\r?\n    Type: (AWS::(?:DynamoDB::Table|Cognito::UserPool|SQS::Queue))$/gm)) {
      resources.set(match[1], match[2]);
    }
    const denied = policy.Statement.filter((statement) => statement.Effect === "Deny").flatMap((statement) =>
      (Array.isArray(statement.Resource) ? statement.Resource : [statement.Resource]).map((resource) =>
        resource.replace("LogicalResourceId/", ""),
      ),
    );
    const required = [...resources.entries()]
      .filter(([, type]) => type !== "AWS::SQS::Queue" || denied.some((id) => id.startsWith("ChatEmail")))
      .map(([id, type]) => ({ id, type }))
      .filter(({ type, id }) => type !== "AWS::SQS::Queue" || id === "ChatEmailQueue" || id === "ChatEmailDLQ");
    for (const { id, type } of required) {
      if (type === "AWS::SQS::Queue" && id !== "ChatEmailQueue" && id !== "ChatEmailDLQ") continue;
      expect(denied, id).toContain(id);
      expect(resources.get(id)).toBe(type);
    }
    expect(denied).toEqual([
      "AdminUserPool",
      "VisitorsTable",
      "PageViewsTable",
      "TrafficStatsTable",
      "MarketingSettingsTable",
      "MarketingCredentialTable",
      "MarketingRateLimitTable",
      "MarketingDirectoryTable",
      "MarketingCampaignTable",
      "ChatEmailQueue",
      "ChatEmailDLQ",
    ]);
    expect(denied).not.toContain("MarketingSendQueue");
    expect(policy.Statement.at(-1)).toMatchObject({ Effect: "Allow", Action: "Update:*", Resource: "*" });
    for (const statement of policy.Statement.filter((item) => item.Effect === "Deny")) {
      expect(statement.Action).toEqual(["Update:Replace", "Update:Delete"]);
    }
    const script = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
    expect(script).toContain("infra/iam/occasionfun-prod-platform-stack-policy.json");
    expect(script.match(/retain_platform_stack_policy/g)).toHaveLength(3);
  });

  it("keeps the first Cognito creation rollbackable and protects the pool after it exists", () => {
    const script = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
    const demo = renderContactTemplate(source, "demo");
    for (const logicalId of ["AdminUserPool", "AdminUserPoolClient", "AdminGroup"]) {
      const start = platform.indexOf(`  ${logicalId}:`);
      const next = platform.slice(start + 1).search(/\n {2}[A-Za-z]/);
      const block = platform.slice(start, start + 1 + next);
      expect(block).toContain("DeletionPolicy: RetainExceptOnCreate");
      expect(block).toContain("UpdateReplacePolicy: Retain");
      expect(block).not.toContain("UpdateReplacePolicy: RetainExceptOnCreate");
      expect(block).not.toContain("DeletionPolicy: Delete");
      expect(block).not.toMatch(/DeletionPolicy: Retain\r?\n/);
    }
    const poolStart = platform.indexOf("  AdminUserPool:");
    const poolNext = platform.slice(poolStart + 1).search(/\n {2}[A-Za-z]/);
    const pool = platform.slice(poolStart, poolStart + 1 + poolNext);
    expect(pool).toContain("DeletionProtection: !If [CognitoEstablished, ACTIVE, INACTIVE]");
    expect(pool).not.toContain("DeletionProtection: ACTIVE");
    expect(platform).toContain("Default: established");
    expect(platform).toContain("CognitoEstablished: !Equals [!Ref CognitoLifecycle, established]");
    expect(script.match(/apply_platform_cognito_lifecycle initial/g)).toHaveLength(1);
    expect(script.match(/apply_platform_cognito_lifecycle established/g)).toHaveLength(2);
    const firstCall = script.indexOf("\ndeploy_reviewed_change_set\n");
    const caller = script.slice(script.lastIndexOf('if [ "$ENVIRONMENT" = "platform" ]; then', firstCall), firstCall);
    expect(caller).toContain("apply_platform_cognito_lifecycle initial");
    expect(caller).toContain("apply_platform_cognito_lifecycle established");
    const followup = script.indexOf("Initial platform creation completed.");
    expect(followup).toBeGreaterThan(firstCall);
    expect(followup).toBeLessThan(script.lastIndexOf("ensure_termination_protection"));
    expect(script.indexOf("apply_platform_cognito_lifecycle established", followup)).toBeGreaterThan(followup);
    const ready = script.slice(
      script.indexOf("ensure_platform_update_is_ready() {"),
      script.indexOf("require_platform() {"),
    );
    expect(ready).toContain("established)");
    expect(ready).toContain("ensure_termination_protection");
    expect(ready).toContain('initial|None|"")');
    expect(ready).toContain("Deployment stopped.");
    expect(script).toContain("Refusing to create a change set.");
    expect(script).not.toContain('ROLLBACK_COMPLETE) change_mode="create"');
    for (const logicalId of ["AdminUserPool", "AdminUserPoolClient", "AdminGroup"]) {
      const start = demo.indexOf(`  ${logicalId}:`);
      const next = demo.slice(start + 1).search(/\n {2}[A-Za-z]/);
      const block = demo.slice(start, start + 1 + next);
      expect(block).toContain("DeletionPolicy: Delete");
      expect(block).toContain("UpdateReplacePolicy: Retain");
      expect(block).not.toContain("RetainExceptOnCreate");
    }
    expect(demo).toContain("DeletionProtection: !If [IsAdminApiPhase, ACTIVE, INACTIVE]");
    expect(demo).not.toContain("CognitoLifecycle");
  });

  it("leaves the eight platform tables unprotected on first create and protects them after success", () => {
    const script = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
    const demo = renderContactTemplate(source, "demo");
    const tables = [
      "MarketingCampaignTable",
      "TrafficStatsTable",
      "MarketingSettingsTable",
      "VisitorsTable",
      "MarketingDirectoryTable",
      "MarketingRateLimitTable",
      "PageViewsTable",
      "MarketingCredentialTable",
    ];
    for (const logicalId of tables) {
      const start = platform.indexOf(`  ${logicalId}:`);
      const next = platform.slice(start + 1).search(/\n {2}[A-Za-z]/);
      const block = platform.slice(start, start + 1 + next);
      expect(block).toContain("Type: AWS::DynamoDB::Table");
      expect(block).toContain("DeletionPolicy: RetainExceptOnCreate");
      expect(block).toContain("UpdateReplacePolicy: Retain");
      expect(block).toContain("DeletionProtectionEnabled: !If [CognitoEstablished, true, false]");
      expect(block).not.toContain("DeletionProtectionEnabled: true");
      expect(block).not.toContain("DeletionProtectionEnabled: false");
      expect(block).not.toMatch(/DeletionPolicy: Retain\r?\n/);
      expect(block).not.toContain("UpdateReplacePolicy: RetainExceptOnCreate");
      const demoStart = demo.indexOf(`  ${logicalId}:`);
      const demoNext = demo.slice(demoStart + 1).search(/\n {2}[A-Za-z]/);
      const demoBlock = demo.slice(demoStart, demoStart + 1 + demoNext);
      expect(demoBlock).toContain("DeletionPolicy: Retain");
      expect(demoBlock).toContain("UpdateReplacePolicy: Retain");
      expect(demoBlock).not.toContain("RetainExceptOnCreate");
      expect(demoBlock).not.toContain("DeletionProtectionEnabled");
    }
    expect(platform.match(/DeletionProtectionEnabled: !If \[CognitoEstablished, true, false\]/g)).toHaveLength(8);
    for (const logicalId of ["ChatEmailQueue", "ChatEmailDLQ"]) {
      const start = platform.indexOf(`  ${logicalId}:`);
      const next = platform.slice(start + 1).search(/\n {2}[A-Za-z]/);
      const block = platform.slice(start, start + 1 + next);
      expect(block).not.toContain("RetainExceptOnCreate");
      expect(block).not.toContain("DeletionProtectionEnabled");
    }
    expect(platform).not.toMatch(/^ {2}LeadsTable:/m);
    expect(platform).toContain("LeadsTableName:");
    expect(contact).toContain("TableName: occasionfun-co-uk-prod-leads");
    expect(contact).toContain("DeletionProtectionEnabled: true");
    const followup = script.indexOf("Initial platform creation completed. Enabling Cognito and DynamoDB deletion protection before later stages.");
    const firstDeploy = script.indexOf("\ndeploy_reviewed_change_set\n");
    expect(followup).toBeGreaterThan(firstDeploy);
    expect(script.indexOf("apply_platform_cognito_lifecycle established", followup)).toBeGreaterThan(followup);
    expect(followup).toBeLessThan(script.lastIndexOf("ensure_termination_protection"));
    expect(script.indexOf("retain_platform_stack_policy", followup)).toBeGreaterThan(followup);
    const ready = script.slice(
      script.indexOf("ensure_platform_update_is_ready() {"),
      script.indexOf("require_platform() {"),
    );
    expect(ready).toContain("established)");
    expect(ready).toContain("ensure_termination_protection");
    expect(ready).toContain('initial|None|"")');
    expect(script).toContain("Refusing to create a change set.");
    expect(script).not.toContain('ROLLBACK_COMPLETE) change_mode="create"');
    expect(script.match(/apply_platform_cognito_lifecycle initial/g)).toHaveLength(1);
    expect(script.match(/apply_platform_cognito_lifecycle established/g)).toHaveLength(2);
  });
});
