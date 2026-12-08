import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseFlatYaml } from "../scripts/assert-deploy-config.mjs";
import { DEMO, PLATFORM, PRODUCTION, SMTP_SECRET_ARN, originsValue } from "../scripts/deployment-targets.mjs";
import { samParameterOverrides } from "../scripts/sam-parameter-overrides.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function workflow(name: string) {
  return readFileSync(path.join(root, ".github/workflows", name), "utf8");
}

function overridesFrom(text: string) {
  return samParameterOverrides(parseFlatYaml(text));
}

function decoded(lines: string[]) {
  return Object.fromEntries(lines.map((line) => {
    expect(line.startsWith("file://")).toBe(false);
    const separator = line.indexOf("=");
    const key = line.slice(0, separator);
    const quoted = line.slice(separator + 1);
    expect(quoted.startsWith('"') && quoted.endsWith('"')).toBe(true);
    const value = quoted.slice(1, -1).replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\ /g, " ");
    return [key, value];
  }));
}

function withLifecycle(text: string, lifecycle: "initial" | "established") {
  const kept = text.split(/\r?\n/).filter((line) => !/^\s*CognitoLifecycle\s*:/.test(line) && line !== "");
  kept.push(`CognitoLifecycle: ${lifecycle}`);
  return `${kept.join("\n")}\n`;
}

const platformParameters = [
  "Environment: prod",
  `SmtpSecretArn: ${SMTP_SECRET_ARN}`,
  `LeadsTableName: ${PLATFORM.table}`,
  `LeadsTableArn: ${PLATFORM.tableArn}`,
  "",
].join("\n");

const demoParameters = [
  "Environment: demo",
  `SmtpSecretArn: ${SMTP_SECRET_ARN}`,
  `AllowedOrigins: "${originsValue(DEMO.origins)}"`,
  "AdminDeploymentPhase: api",
  "AnalyticsDeployment: enabled",
  "MeasureEdge: enabled",
  'MeasureDistributionArn: "arn:aws:cloudfront::796174527529:distribution/EACJZZGIH16X1"',
  'AggregateMeasurementEnabled: "true"',
  "MeasureTrustedApiId: djte2mdcw9",
  "",
].join("\n");

const contactParameters = [
  "Environment: prod",
  `SmtpSecretArn: ${SMTP_SECRET_ARN}`,
  `AllowedOrigins: "${originsValue(PRODUCTION.origins)}"`,
  "",
].join("\n");

describe("SAM parameter overrides", () => {
  const script = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
  const samDeploy = script.slice(
    script.indexOf("sam_args=("),
    script.indexOf('deploy_status="${PIPESTATUS[0]}"'),
  );

  it("passes CognitoLifecycle=initial when the platform stack is created", () => {
    const values = decoded(overridesFrom(withLifecycle(platformParameters, "initial")));
    expect(values.CognitoLifecycle).toBe("initial");
    expect(values.Environment).toBe("prod");
    expect(values.LeadsTableName).toBe(PLATFORM.table);
    expect(values.LeadsTableArn).toBe(PLATFORM.tableArn);
    expect(values.SmtpSecretArn).toBe(SMTP_SECRET_ARN);
    expect(script.match(/apply_platform_cognito_lifecycle initial/g)).toHaveLength(1);
  });

  it("passes CognitoLifecycle=established when the platform stack already exists", () => {
    const values = decoded(overridesFrom(withLifecycle(platformParameters, "established")));
    expect(values.CognitoLifecycle).toBe("established");
    expect(script.match(/apply_platform_cognito_lifecycle established/g)).toHaveLength(2);
    const ready = script.slice(
      script.indexOf("ensure_platform_update_is_ready() {"),
      script.indexOf("require_platform() {"),
    );
    expect(ready).toContain("established)");
    expect(ready).toContain("ensure_termination_protection");
  });

  it("replaces an existing lifecycle value instead of dropping the other parameters", () => {
    const rewritten = withLifecycle(withLifecycle(platformParameters, "initial"), "established");
    const values = decoded(overridesFrom(rewritten));
    expect(values.CognitoLifecycle).toBe("established");
    expect(Object.keys(values)).toEqual([
      "Environment",
      "SmtpSecretArn",
      "LeadsTableName",
      "LeadsTableArn",
      "CognitoLifecycle",
    ]);
  });

  it("quotes parameter values that contain spaces", () => {
    const values = decoded(overridesFrom('VenueName: "City Hall"\nEnvironment: prod\n'));
    expect(values.VenueName).toBe("City Hall");
    expect(overridesFrom('VenueName: "City Hall"\n')[0]).toBe('VenueName="City Hall"');
  });

  it("preserves an empty optional parameter value", () => {
    const values = decoded(overridesFrom("Environment: prod\nOptionalNote:\nQuotedNote: \"\"\n"));
    expect(values.OptionalNote).toBe("");
    expect(values.QuotedNote).toBe("");
    expect(values.Environment).toBe("prod");
  });

  it("keeps every platform, contact, and demo parameter", () => {
    for (const text of [
      withLifecycle(platformParameters, "initial"),
      contactParameters,
      demoParameters,
    ]) {
      const parsed = parseFlatYaml(text);
      const values = decoded(overridesFrom(text));
      expect(values).toEqual(parsed);
      expect(Object.keys(values)).toEqual(Object.keys(parsed));
    }
  });

  it("does not pass a file URI to sam deploy", () => {
    expect(samDeploy).not.toContain("file://");
    expect(samDeploy).toContain("append_sam_parameter_overrides");
    expect(samDeploy.indexOf("append_sam_parameter_overrides")).toBeLessThan(samDeploy.indexOf("--role-arn"));
    expect(script).not.toContain('--parameter-overrides "file://');
    const lines = overridesFrom(`${platformParameters}Label: "file://not-a-sam-argument"\n`);
    expect(lines.every((line) => !line.startsWith("file://"))).toBe(true);
    expect(decoded(lines).Label).toBe("file://not-a-sam-argument");
  });

  it("leaves demo parameters unchanged and does not add a Cognito lifecycle", () => {
    const values = decoded(overridesFrom(demoParameters));
    expect(values).toEqual({
      Environment: "demo",
      SmtpSecretArn: SMTP_SECRET_ARN,
      AllowedOrigins: originsValue(DEMO.origins),
      AdminDeploymentPhase: "api",
      AnalyticsDeployment: "enabled",
      MeasureEdge: "enabled",
      MeasureDistributionArn: "arn:aws:cloudfront::796174527529:distribution/EACJZZGIH16X1",
      AggregateMeasurementEnabled: "true",
      MeasureTrustedApiId: "djte2mdcw9",
    });
    expect(values.CognitoLifecycle).toBeUndefined();
    const apply = script.slice(
      script.indexOf("apply_platform_cognito_lifecycle() {"),
      script.indexOf("append_sam_parameter_overrides() {"),
    );
    expect(apply).toContain('if [ "$ENVIRONMENT" != "platform" ]; then');
    expect(apply.indexOf('if [ "$ENVIRONMENT" != "platform" ]; then')).toBeLessThan(apply.indexOf("mktemp"));
    expect(workflow("ci-cd.yml")).toContain("AdminDeploymentPhase: api");
    expect(workflow("ci-cd.yml")).toContain("AnalyticsDeployment: enabled");
    expect(workflow("ci-cd.yml")).toContain("MeasureEdge: enabled");
    expect(workflow("ci-cd.yml")).toContain('MeasureDistributionArn: "arn:aws:cloudfront::796174527529:distribution/EACJZZGIH16X1"');
    expect(workflow("ci-cd.yml")).toContain('AggregateMeasurementEnabled: "true"');
    expect(workflow("ci-cd.yml")).toContain("MeasureTrustedApiId: djte2mdcw9");
    expect(workflow("ci-cd.yml")).not.toContain('MeasureDistributionArn: ""');
    const productionJob = workflow("ci-cd.yml").slice(workflow("ci-cd.yml").indexOf("  deploy-production:"));
    expect(productionJob).not.toContain("MeasureEdge");
    expect(productionJob).not.toContain("AggregateMeasurementEnabled");
    expect(productionJob).not.toContain("MeasureTrustedApiId");
    expect(samDeploy).toContain('--role-arn "$DEMO_CLOUDFORMATION_ROLE_ARN"');
  });

  it("still refuses ROLLBACK_COMPLETE and keeps contact creation disabled", () => {
    expect(script).toContain("Refusing to create a change set.");
    expect(script).not.toContain('ROLLBACK_COMPLETE) change_mode="create"');
    const production = workflow("ci-cd.yml").slice(workflow("ci-cd.yml").indexOf("  deploy-production:"));
    const contactCommand = production.slice(production.indexOf("--stack-name occasionfun-co-uk-prod-contact"));
    expect(contactCommand).toContain("--allow-create false");
    expect(contactCommand).not.toContain("--allow-create true");
    expect(decoded(overridesFrom(contactParameters)).CognitoLifecycle).toBeUndefined();
  });

  it("quotes special characters and writes one override per line", () => {
    const text = [
      "Environment: prod",
      'Message: say "hello"',
      "Budget: cost is $5",
      'Origins: "https://one.example,https://two.example"',
      "",
    ].join("\n");
    const values = decoded(overridesFrom(text));
    expect(values.Message).toBe('say "hello"');
    expect(values.Budget).toBe("cost is $5");
    expect(values.Origins).toBe("https://one.example,https://two.example");

    const directory = mkdtempSync(path.join(tmpdir(), "occasionfun-overrides-"));
    const file = path.join(directory, "parameters.yaml");
    writeFileSync(file, `${platformParameters}VenueName: "City Hall"\nOptionalNote:\n`);
    const result = spawnSync(process.execPath, ["scripts/sam-parameter-overrides.mjs", "--file", file], {
      cwd: root,
      encoding: "utf8",
    });
    rmSync(directory, { recursive: true, force: true });
    expect(result.status, result.stderr).toBe(0);
    const lines = result.stdout.trim().split(/\n/);
    expect(lines).toHaveLength(6);
    const written = decoded(lines);
    expect(written.VenueName).toBe("City Hall");
    expect(written.OptionalNote).toBe("");
    expect(written.CognitoLifecycle).toBeUndefined();
    expect(result.stderr ?? "").toBe("");
  });

  it("removes temporary parameter files on exit", () => {
    expect(script).toContain("PARAMETER_TEMP_FILES=()");
    expect(script).toContain("trap cleanup_parameter_files EXIT");
    expect(script).toContain('PARAMETER_TEMP_FILES+=("$rewritten")');
    expect(script).toContain('rm -f -- "$file"');
    const cleanup = script.slice(script.indexOf("cleanup_parameter_files() {"), script.indexOf("run_node() {"));
    expect(cleanup).not.toContain('rm -f -- "$PARAMETERS_FILE"');
  });
});
