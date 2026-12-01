import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderContactTemplate } from "../scripts/render-contact-template.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const template = readFileSync(path.join(root, "infra/contact-api/template.yaml"), "utf8");

function block(logicalId: string): string {
  const start = template.indexOf(`\n  ${logicalId}:`);
  if (start < 0) throw new Error(`${logicalId} was not found`);
  const rest = template.slice(start + 1);
  const next = rest.search(/\n {2}[A-Za-z#]/);
  if (next < 0) return template.slice(start);
  return template.slice(start, start + 1 + next);
}

describe("marketing credential boundary", () => {
  it("lets the admin role write the credential and lets only the mail role read it", () => {
    const admin = block("AdminApiRole");
    const write = admin.slice(admin.indexOf("PolicyName: marketing-credential-write"), admin.indexOf("PolicyName: marketing-mail-invoke"));
    expect(write).toContain("dynamodb:PutItem");
    expect(write).not.toContain("dynamodb:GetItem");
    expect(write).not.toContain("dynamodb:Query");
    expect(write).not.toContain("dynamodb:Scan");
    expect(admin).toContain("lambda:InvokeFunction");
    expect(admin).toContain("!GetAtt MarketingMailFunction.Arn");

    const mail = block("MarketingMailRole");
    const credentialRead = mail.slice(mail.indexOf("PolicyName: marketing-credential-read"), mail.indexOf("PolicyName: marketing-rate-limits"));
    const rateLimits = mail.slice(mail.indexOf("PolicyName: marketing-rate-limits"));
    expect(credentialRead).toContain("dynamodb:GetItem");
    expect(credentialRead).not.toContain("dynamodb:PutItem");
    expect(credentialRead).toContain("!GetAtt MarketingCredentialTable.Arn");
    expect(rateLimits).toContain("dynamodb:GetItem");
    expect(rateLimits).toContain("dynamodb:PutItem");
    expect(rateLimits).toContain("!GetAtt MarketingRateLimitTable.Arn");
    expect(rateLimits).not.toContain("MarketingCredentialTable");
    expect(mail).not.toContain("LeadsTable");
    expect(mail).not.toContain("secretsmanager");
    expect(mail).not.toContain("SMTP_SECRET");
    expect(mail).not.toContain("lambda:InvokeFunction");

    const fn = block("MarketingMailFunction");
    expect(fn).toContain("MARKETING_CREDENTIAL_TABLE_NAME");
    expect(fn).toContain("MARKETING_RATE_TABLE_NAME");
    expect(fn).not.toContain("LEADS_TABLE_NAME");
    expect(fn).not.toContain("SMTP_SECRET");
    expect(fn).not.toContain("FunctionUrl");

    const permission = block("MarketingMailInvokePermission");
    expect(permission).toContain("Principal: !GetAtt AdminApiRole.Arn");
    expect(permission).not.toContain("apigateway.amazonaws.com");
    expect(permission).not.toContain('Principal: "*"');
  });

  it("retains the settings, credential, and rate-limit tables", () => {
    for (const logicalId of ["MarketingSettingsTable", "MarketingCredentialTable", "MarketingRateLimitTable"]) {
      const resource = block(logicalId);
      expect(resource).toContain("Type: AWS::DynamoDB::Table");
      expect(resource).toContain("DeletionPolicy: Retain");
      expect(resource).toContain("UpdateReplacePolicy: Retain");
    }
    const execution = readFileSync(path.join(root, "infra/iam/occasionfun-cloudformation-demo-execution-policy.json"), "utf8");
    const live = readFileSync(path.join(root, "infra/iam/DEMO_EMAIL_MARKETING_LIVE_INLINE_POLICY_RAW.json"), "utf8");
    const marketing = readFileSync(path.join(root, "infra/iam/occasionfun-cloudformation-demo-marketing-policy.json"), "utf8");
    const parsedExecution = JSON.parse(execution) as { Statement: Array<{ Effect?: string; Action?: string | string[]; Resource?: string | string[] }> };
    const parsedLive = JSON.parse(live).PolicyDocument as { Statement: Array<{ Effect?: string; Action?: string | string[] }> };
    const restored = {
      ...parsedExecution,
      Statement: parsedExecution.Statement.flatMap((statement) => {
        if (Array.isArray(statement.Resource)) {
          const resource = statement.Resource.filter((item) => !String(item).includes("occasionfun-co-uk-chat-"));
          if (resource.length === 0) return [];
          statement = { ...statement, Resource: resource };
        }
        if (statement.Action === "events:DeleteRule") return [];
        const list = Array.isArray(statement.Action) ? statement.Action : [];
        if (statement.Effect === "Deny" && list.includes("dynamodb:DeleteTable")) {
          const at = list.indexOf("dynamodb:DeleteTable");
          return [{ ...statement, Action: [...list.slice(0, at + 1), "events:DeleteRule", ...list.slice(at + 1)] }];
        }
        return [statement];
      }),
    };
    expect(restored).toEqual(parsedLive);
    expect(marketing).not.toContain("dynamodb:DeleteTable");
    expect(JSON.parse(execution).Statement).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ Effect: "Deny", Action: expect.arrayContaining(["dynamodb:DeleteTable"]) }),
      ]),
    );
  });

  it("removes the mail function and both new tables from the production template", () => {
    const production = renderContactTemplate(template, "prod");
    for (const name of [
      "MarketingCredentialTable",
      "MarketingRateLimitTable",
      "MarketingMailFunction",
      "MarketingMailRole",
      "MarketingMailInvokePermission",
      "occasionfun-co-uk-demo-marketing-credentials",
      "occasionfun-co-uk-demo-marketing-rate-limits",
      "occasionfun-co-uk-demo-marketing-mail",
      "MARKETING_CREDENTIAL_TABLE_NAME",
      "MARKETING_RATE_TABLE_NAME",
      "MARKETING_MAIL_FUNCTION_NAME",
    ]) {
      expect(production, name).not.toContain(name);
    }
  });
});
