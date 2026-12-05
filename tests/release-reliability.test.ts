import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { assessStackProtection } from "../scripts/assess-stack-protection.mjs";
import { assertSmokeHasNoCredentials } from "../scripts/smoke-production.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workflow = readFileSync(path.join(root, ".github/workflows/ci-cd.yml"), "utf8");
const deployScript = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
const production = workflow.slice(workflow.indexOf("  deploy-production:"), workflow.indexOf("  smoke-test:"));
const stackArn = "arn:aws:cloudformation:eu-west-2:796174527529:stack/occasionfun-co-uk-prod-platform/11111111-2222-3333-4444-555555555555";

function stack(overrides: Record<string, unknown> = {}) {
  return assessStackProtection({
    accountId: "796174527529",
    region: "eu-west-2",
    stackName: "occasionfun-co-uk-prod-platform",
    description: {
      StackId: stackArn,
      StackStatus: "CREATE_COMPLETE",
      EnableTerminationProtection: false,
      ...overrides,
    },
    elapsedSeconds: 0,
    limitSeconds: 1800,
  });
}

describe("production release reliability", () => {
  it("keeps one protected production job and fails closed between stages", () => {
    expect(workflow.match(/^    environment: production$/gm)).toHaveLength(1);
    expect(production).toContain("needs: [validate]");
    expect(production).toContain("github.ref == 'refs/heads/main'");
    expect(production).toContain("vars.PRODUCTION_DEPLOYMENTS_ENABLED == 'true'");
    expect(production).toContain("group: occasionfun-production");
    expect(production).toContain("cancel-in-progress: false");
    expect(workflow).not.toContain("continue-on-error");
    expect(production.match(/^ {8}if:.*$/gm)).toEqual(["        if: always()"]);
    expect(production.indexOf("id: platform_deploy")).toBeLessThan(production.indexOf("id: contact_deploy"));
    expect(production.indexOf("id: contact_deploy")).toBeLessThan(production.indexOf("id: amplify_publish"));
    expect(production.indexOf("id: amplify_publish")).toBeLessThan(production.indexOf("id: production_smoke"));
    expect(production.indexOf("id: production_smoke")).toBeLessThan(
      production.indexOf("Report the production release outcome"),
    );
    expect(production).toContain("Production deployment did not complete. The smoke test is not a successful release.");
    expect(production).toContain("Production deployment completed and the smoke test failed. No stack was deleted.");
    expect(production).toContain("unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_SECURITY_TOKEN AWS_PROFILE AWS_SHARED_CREDENTIALS_FILE");
    expect(production).toContain("unset GITHUB_TOKEN GH_TOKEN");
    expect(production).toContain('rm -f "$HOME/.aws/credentials" "$HOME/.aws/config"');
  });

  it("updates an existing stack and creates the platform stack only when it is missing", () => {
    const exists = deployScript.slice(deployScript.indexOf("exists)"), deployScript.indexOf("missing)"));
    const missing = deployScript.slice(deployScript.indexOf("missing)"), deployScript.indexOf("esac", deployScript.indexOf("missing)")));
    expect(exists).toContain('change_mode="update"');
    expect(exists).not.toContain('change_mode="create"');
    expect(missing).toContain('if [ "$ALLOW_CREATE" != "true" ]; then');
    expect(missing).toContain("Refusing to create it.");
    expect(missing).toContain('change_mode="create"');
    const contact = production.slice(production.indexOf("--stack-name occasionfun-co-uk-prod-contact"));
    expect(contact).toContain("--allow-create false");
    expect(contact).not.toContain("--allow-create true");
    expect(deployScript).not.toContain("update-termination-protection");
    expect(deployScript).not.toContain("delete-stack");
  });

  it("rejects a smoke process that still has deployment credentials", () => {
    expect(() => assertSmokeHasNoCredentials({ AWS_ACCESS_KEY_ID: "present" })).toThrow(/AWS_ACCESS_KEY_ID/);
    expect(() => assertSmokeHasNoCredentials({ GITHUB_TOKEN: "present" })).toThrow(/GITHUB_TOKEN/);
    expect(() => assertSmokeHasNoCredentials({ GH_TOKEN: "present" })).toThrow(/GH_TOKEN/);
    expect(() => assertSmokeHasNoCredentials({})).not.toThrow();
  });

  it("continues only for the exact protected platform stack", () => {
    expect(stack({ EnableTerminationProtection: true }).action).toBe("continue");
    expect(stack().action).toBe("wait");
    expect(stack().reason).toContain(stackArn);
    expect(stack({ StackId: "arn:aws:cloudformation:us-east-1:796174527529:stack/occasionfun-co-uk-prod-platform/abc" }).action).toBe("stop");
    expect(stack({ StackId: "arn:aws:cloudformation:eu-west-2:111111111111:stack/occasionfun-co-uk-prod-platform/abc" }).action).toBe("stop");
    expect(stack({ StackId: "arn:aws:cloudformation:eu-west-2:796174527529:stack/other-stack/abc" }).action).toBe("stop");
    expect(
      assessStackProtection({
        accountId: "796174527529",
        region: "eu-west-2",
        stackName: "occasionfun-co-uk-prod-platform",
        description: null,
        elapsedSeconds: 0,
        limitSeconds: 1800,
      }).action,
    ).toBe("stop");
    for (const status of ["ROLLBACK_COMPLETE", "UPDATE_ROLLBACK_IN_PROGRESS", "CREATE_IN_PROGRESS", "DELETE_COMPLETE", ""]) {
      expect(stack({ StackStatus: status }).action).toBe("stop");
    }
  });

  it("stops the protection wait when the bounded timeout is reached", () => {
    const waiting = assessStackProtection({
      accountId: "796174527529",
      region: "eu-west-2",
      stackName: "occasionfun-co-uk-prod-platform",
      description: {
        StackId: stackArn,
        StackStatus: "CREATE_COMPLETE",
        EnableTerminationProtection: false,
      },
      elapsedSeconds: 0,
      limitSeconds: 30,
    });
    const timedOut = assessStackProtection({
      accountId: "796174527529",
      region: "eu-west-2",
      stackName: "occasionfun-co-uk-prod-platform",
      description: {
        StackId: stackArn,
        StackStatus: "CREATE_COMPLETE",
        EnableTerminationProtection: false,
      },
      elapsedSeconds: 30,
      limitSeconds: 30,
    });
    expect(waiting.action).toBe("wait");
    expect(timedOut.action).toBe("timeout");
    expect(timedOut.reason).toContain("Timed out after 30 seconds");
    expect(deployScript).toContain('limit="${PLATFORM_TERMINATION_WAIT_SECONDS:-1800}"');
    expect(deployScript).toContain('if [ "$limit" -gt 1800 ]; then');
  });
});
