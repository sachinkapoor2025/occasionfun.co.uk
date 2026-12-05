import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const policyPath = "infra/iam/occasionfun-github-demo-deployment-policy.json";

type Statement = {
  Sid?: string;
  Effect: "Allow" | "Deny";
  Action?: string | string[];
  NotAction?: string | string[];
  Resource?: string | string[];
  NotResource?: string | string[];
  Condition?: Record<string, unknown>;
};

const policy = JSON.parse(readFileSync(path.join(root, policyPath), "utf8")) as {
  Version: string;
  Statement: Statement[];
};

const IDLE_FUNCTION = "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-chat-idle";
const DISPATCH_FUNCTION = "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-chat-dispatch";
const CHAT_FUNCTIONS = [IDLE_FUNCTION, DISPATCH_FUNCTION];
const IDLE_RULE = "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-idle";
const DISPATCH_RULE = "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-dispatch";
const CHAT_RULES = [IDLE_RULE, DISPATCH_RULE];
const OTHER_FUNCTIONS = [
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-contact",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-contact-retry",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-admin-api",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-admin-authorizer",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-ingest",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-measure",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-activity",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-chat-email",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-prod-contact",
  "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-prod-contact-retry",
];
const LAMBDA_MUTATIONS = [
  "lambda:DeleteFunction",
  "lambda:UpdateFunctionCode",
  "lambda:AddPermission",
  "lambda:RemovePermission",
  "lambda:CreateFunction",
  "lambda:InvokeFunction",
  "lambda:GetFunction",
  "lambda:UpdateFunctionConfiguration",
];
const EVENT_MUTATIONS = [
  "events:PutRule",
  "events:DeleteRule",
  "events:PutTargets",
  "events:RemoveTargets",
  "events:EnableRule",
  "events:DisableRule",
  "events:ListTargetsByRule",
];
const ORIGINAL_SIDS = [
  "IdentifyCaller",
  "CreateDemoChangeSetWithExecutionRole",
  "ManageDemoChangeSets",
  "ReadSamManagedStack",
  "PassOnlyCloudFormationRole",
  "PassProductionCloudFormationRole",
  "UploadSamArtifacts",
  "DemoAmplifyBranch",
  "ProductionStackReadAccess",
  "CreateProductionChangeSetWithProductionRole",
  "ManageProductionChangeSets",
  "DenyProductionStackExceptDeploymentActions",
  "DenyProductionDataAndWebsiteBuckets",
  "DenyDirectInfrastructureAndSecrets",
];

function values(entry?: string | string[]) {
  if (!entry) return [];
  return Array.isArray(entry) ? entry : [entry];
}

function iamCharacters(document: object) {
  return JSON.stringify(document).replace(/\s/g, "").length;
}

function matches(pattern: string, value: string, ignoreCase: boolean) {
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${source}$`, ignoreCase ? "i" : "").test(value);
}

function matchesAny(patterns: string[], value: string, ignoreCase: boolean) {
  return patterns.some((pattern) => matches(pattern, value, ignoreCase));
}

const branchPolicy = JSON.parse(
  readFileSync(path.join(root, "infra/iam/occasionfun-github-amplify-branch-policy.json"), "utf8"),
) as { Statement: Statement[] };

function effectFrom(statements: Statement[], action: string, resource: string) {
  let allowed = false;
  for (const statement of statements) {
    const actions = values(statement.Action);
    const notActions = values(statement.NotAction);
    const actionMatches = actions.length > 0 ? matchesAny(actions, action, true) : notActions.length > 0 && !matchesAny(notActions, action, true);
    const resources = values(statement.Resource);
    const notResources = values(statement.NotResource);
    const resourceMatches = resources.length > 0 ? matchesAny(resources, resource, false) : notResources.length > 0 && !matchesAny(notResources, resource, false);
    if (!actionMatches || !resourceMatches) continue;
    if (statement.Effect === "Deny") return "explicit-deny";
    allowed = true;
  }
  return allowed ? "allow" : "implicit-deny";
}

function effect(action: string, resource: string) {
  return effectFrom(policy.Statement, action, resource);
}

function combinedEffect(action: string, resource: string) {
  return effectFrom([...policy.Statement, ...branchPolicy.Statement], action, resource);
}

describe("OccasionFunGitHubDemoDeploymentPolicy", () => {
  it("is valid managed-policy JSON within the non-whitespace size limit", () => {
    expect(policy.Version).toBe("2012-10-17");
    expect(policy.Statement).toHaveLength(20);
    expect(iamCharacters(policy)).toBe(5718);
    expect(iamCharacters(policy)).toBeLessThanOrEqual(6144);
    expect(policy.Statement.every((statement) => statement.Effect === "Allow" || statement.Effect === "Deny")).toBe(true);
  });

  it("preserves the original statements except the removed Lambda and EventBridge wildcards", () => {
    expect(policy.Statement.slice(0, 14).map((statement) => statement.Sid)).toEqual(ORIGINAL_SIDS);
    expect(policy.Statement.slice(14).every((statement) => statement.Sid === undefined)).toBe(true);
    const preserved = policy.Statement.filter((_, index) => index < 14 && index !== 13);
    expect(createHash("sha256").update(JSON.stringify(preserved)).digest("hex")).toBe(
      "3c2298995867cb5f48ee9468f95b774c1130c82fa53549a0c18c626bd59fbcbf",
    );
    expect(policy.Statement[13]).toEqual({
      Sid: "DenyDirectInfrastructureAndSecrets",
      Effect: "Deny",
      Action: [
        "iam:CreateRole",
        "iam:DeleteRole",
        "iam:PutRolePolicy",
        "iam:DeleteRolePolicy",
        "iam:AttachRolePolicy",
        "iam:DetachRolePolicy",
        "iam:UpdateAssumeRolePolicy",
        "dynamodb:*",
        "apigateway:*",
        "logs:*",
        "secretsmanager:*",
      ],
      Resource: "*",
    });
  });

  it("permits lambda:GetPolicy only on the two chat functions", () => {
    for (const resource of CHAT_FUNCTIONS) expect(effect("lambda:GetPolicy", resource)).toBe("allow");
    for (const resource of OTHER_FUNCTIONS) expect(effect("lambda:GetPolicy", resource)).toBe("explicit-deny");
    expect(effect("lambda:GetPolicy", `${IDLE_FUNCTION}:live`)).toBe("explicit-deny");
    expect(effect("lambda:GetPolicy", `${IDLE_FUNCTION}-extra`)).toBe("explicit-deny");
    expect(effect("lambda:GetPolicy", IDLE_RULE)).toBe("explicit-deny");
    expect(effect("lambda:GetPolicy", "*")).toBe("explicit-deny");
    const allows = policy.Statement.filter((statement) => statement.Effect === "Allow" && values(statement.Action).includes("lambda:GetPolicy"));
    expect(allows).toEqual([{ Effect: "Allow", Action: "lambda:GetPolicy", Resource: CHAT_FUNCTIONS }]);
    expect(policy.Statement.some((statement) => statement.Effect === "Allow" && values(statement.Action).some((action) => action === "*" || action === "lambda:*"))).toBe(false);
  });

  it("keeps every other Lambda action denied on the chat functions and every other function", () => {
    for (const action of LAMBDA_MUTATIONS) {
      for (const resource of [...CHAT_FUNCTIONS, ...OTHER_FUNCTIONS, "*"]) {
        expect(effect(action, resource)).toBe("explicit-deny");
      }
    }
    const lambdaDenies = policy.Statement.filter((statement) => statement.Effect === "Deny" && (values(statement.Action).includes("lambda:*") || values(statement.NotAction).includes("lambda:GetPolicy")));
    expect(lambdaDenies).toEqual([
      { Effect: "Deny", Action: "lambda:*", NotResource: CHAT_FUNCTIONS },
      { Effect: "Deny", NotAction: "lambda:GetPolicy", Resource: CHAT_FUNCTIONS },
    ]);
  });

  it("permits events:DescribeRule only on the two chat rules", () => {
    for (const resource of CHAT_RULES) expect(effect("events:DescribeRule", resource)).toBe("allow");
    const otherRules = [
      "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-contact-retry",
      "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-marketing",
      "arn:aws:events:eu-west-2:796174527529:event-bus/default",
      "*",
    ];
    for (const resource of otherRules) expect(effect("events:DescribeRule", resource)).toBe("explicit-deny");
    expect(effect("events:DescribeRule", IDLE_FUNCTION)).toBe("explicit-deny");
    const allows = policy.Statement.filter((statement) => statement.Effect === "Allow" && values(statement.Action).includes("events:DescribeRule"));
    expect(allows).toEqual([{ Effect: "Allow", Action: "events:DescribeRule", Resource: CHAT_RULES }]);
    expect(policy.Statement.some((statement) => statement.Effect === "Allow" && values(statement.Action).includes("events:*"))).toBe(false);
  });

  it("keeps every other EventBridge action denied", () => {
    const resources = [...CHAT_RULES, "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-contact-retry", "*"];
    for (const action of EVENT_MUTATIONS) {
      for (const resource of resources) expect(effect(action, resource)).toBe("explicit-deny");
    }
  });

  it("keeps API Gateway, DynamoDB, logs, secrets, and direct IAM mutation denies", () => {
    for (const resource of ["*", "arn:aws:apigateway:eu-west-2::/restapis/0e6zpkvbkj", "arn:aws:apigateway:eu-west-2::/apis/0e6zpkvbkj"]) {
      expect(effect("apigateway:DELETE", resource)).toBe("explicit-deny");
    }
    expect(effect("apigateway:GET", "*")).toBe("explicit-deny");
    for (const resource of [
      "arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-leads",
      "arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-prod-leads",
      "*",
    ]) {
      expect(effect("dynamodb:DeleteTable", resource)).toBe("explicit-deny");
      expect(effect("dynamodb:PutItem", resource)).toBe("explicit-deny");
    }
    for (const resource of ["*", "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-contact"]) {
      expect(effect("logs:CreateLogGroup", resource)).toBe("explicit-deny");
      expect(effect("logs:DeleteLogGroup", resource)).toBe("explicit-deny");
    }
    for (const resource of ["*", "arn:aws:secretsmanager:eu-west-2:796174527529:secret:occasionfun-smtp"]) {
      expect(effect("secretsmanager:GetSecretValue", resource)).toBe("explicit-deny");
      expect(effect("secretsmanager:DeleteSecret", resource)).toBe("explicit-deny");
    }
    for (const action of ["iam:CreateRole", "iam:DeleteRole", "iam:PutRolePolicy", "iam:DeleteRolePolicy", "iam:AttachRolePolicy", "iam:DetachRolePolicy", "iam:UpdateAssumeRolePolicy"]) {
      expect(effect(action, "*")).toBe("explicit-deny");
    }
    expect(effect("iam:GetRole", "*")).toBe("implicit-deny");
    expect(effect("iam:PassRole", "arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo")).toBe("allow");
  });

  it("preserves the production stack, production data, website bucket, and Amplify restrictions", () => {
    const productionStack = "arn:aws:cloudformation:eu-west-2:796174527529:stack/occasionfun-co-uk-prod-contact/example";
    expect(effect("cloudformation:DeleteStack", productionStack)).toBe("explicit-deny");
    expect(effect("cloudformation:UpdateStack", productionStack)).toBe("explicit-deny");
    expect(effect("cloudformation:DescribeStacks", productionStack)).toBe("allow");
    expect(policy.Statement.find((statement) => statement.Sid === "DenyProductionStackExceptDeploymentActions")?.NotAction).toEqual([
      "cloudformation:DescribeStacks",
      "cloudformation:DescribeStackResource",
      "cloudformation:CreateChangeSet",
      "cloudformation:DescribeChangeSet",
      "cloudformation:ExecuteChangeSet",
      "cloudformation:DeleteChangeSet",
      "cloudformation:GetTemplateSummary",
    ]);
    expect(policy.Statement.find((statement) => statement.Sid === "CreateProductionChangeSetWithProductionRole")?.Condition).toEqual({
      StringEquals: { "cloudformation:RoleArn": "arn:aws:iam::796174527529:role/occasionfun-cloudformation-production" },
    });
    expect(policy.Statement.find((statement) => statement.Sid === "DenyProductionDataAndWebsiteBuckets")?.Resource).toEqual([
      "arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-prod-leads",
      "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-prod-*",
      "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-prod-*",
      "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-prod-*:*",
      "arn:aws:s3:::occasionfun.co.uk",
      "arn:aws:s3:::occasionfun.co.uk/*",
      "arn:aws:s3:::www.occasionfun.co.uk",
      "arn:aws:s3:::www.occasionfun.co.uk/*",
    ]);
    const mainBranch = "arn:aws:amplify:eu-west-2:796174527529:apps/d2oib89bmco9su/branches/main";
    const demoBranch = "arn:aws:amplify:eu-west-2:796174527529:apps/d2oib89bmco9su/branches/demo";
    expect(policy.Statement.some((statement) => statement.Sid === "DenyAmplifyOutsideDemoBranch")).toBe(false);
    expect(effect("amplify:UpdateBranch", demoBranch)).toBe("allow");
    expect(effect("amplify:StartJob", `${demoBranch}/jobs/1`)).toBe("allow");
    expect(effect("amplify:UpdateBranch", mainBranch)).toBe("implicit-deny");
    expect(combinedEffect("amplify:GetBranch", mainBranch)).toBe("allow");
    expect(combinedEffect("amplify:UpdateBranch", mainBranch)).toBe("allow");
    expect(combinedEffect("amplify:ListJobs", mainBranch)).toBe("allow");
    expect(combinedEffect("amplify:GetJob", `${mainBranch}/jobs/1`)).toBe("allow");
    expect(combinedEffect("amplify:StartJob", `${mainBranch}/jobs/1`)).toBe("allow");
    expect(combinedEffect("amplify:DeleteBranch", mainBranch)).toBe("explicit-deny");
    expect(combinedEffect("amplify:CreateBranch", mainBranch)).toBe("explicit-deny");
    expect(combinedEffect("amplify:UpdateBranch", `${mainBranch}-test`)).toBe("explicit-deny");
    expect(combinedEffect("amplify:UpdateBranch", `${demoBranch}-test`)).toBe("explicit-deny");
    expect(combinedEffect("amplify:StartJob", `${demoBranch}-test/jobs/1`)).toBe("explicit-deny");
    expect(combinedEffect("amplify:UpdateBranch", "arn:aws:amplify:eu-west-2:796174527529:apps/d2oib89bmco9su/branches/feature")).toBe("explicit-deny");
    expect(combinedEffect("amplify:DeleteApp", "arn:aws:amplify:eu-west-2:796174527529:apps/d2oib89bmco9su")).toBe("explicit-deny");
    expect(combinedEffect("amplify:UpdateBranch", demoBranch)).toBe("allow");
    expect(combinedEffect("secretsmanager:GetSecretValue", "arn:aws:secretsmanager:eu-west-2:796174527529:secret:occasionfun-smtp")).toBe("explicit-deny");
    expect(combinedEffect("dynamodb:GetItem", "arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-prod-leads")).toBe("explicit-deny");
    expect(effect("s3:DeleteObject", "arn:aws:s3:::occasionfun.co.uk/index.html")).toBe("explicit-deny");
    expect(effect("s3:PutObject", "arn:aws:s3:::www.occasionfun.co.uk/index.html")).toBe("explicit-deny");
  });

  it("is not applied by deployment automation and leaves the chat evidence checks in place", () => {
    const deployment = readFileSync(path.join(root, "DEPLOYMENT.md"), "utf8");
    const script = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
    const workflow = readFileSync(path.join(root, ".github/workflows/ci-cd.yml"), "utf8");
    const safety = readFileSync(path.join(root, "scripts/assert-safe-change-set.mjs"), "utf8");
    expect(deployment).toContain("infra/iam/occasionfun-github-demo-deployment-policy.json");
    expect(deployment).toContain("Workflows and deploy scripts do not create or update it");
    expect(script).not.toContain("occasionfun-github-demo-deployment-policy.json");
    expect(workflow).not.toContain("occasionfun-github-demo-deployment-policy.json");
    expect(safety).not.toContain("occasionfun-github-demo-deployment-policy.json");
    expect(safety).toContain("\"get-policy\"");
    expect(safety).toContain("\"describe-rule\"");
    expect(safety).toContain("CHAT_SCHEDULE_PERMISSIONS");
    expect(safety).toContain("occasionfun-co-uk-chat-idle");
    expect(safety).toContain("occasionfun-co-uk-chat-dispatch");
  });
});

describe("production platform GitHub policy", () => {
  const platform = JSON.parse(
    readFileSync(path.join(root, "infra/iam/occasionfun-github-production-platform-policy.json"), "utf8"),
  ) as { Statement: Statement[] };
  const execution = JSON.parse(
    readFileSync(path.join(root, "infra/iam/occasionfun-production-platform-execution-policy.json"), "utf8"),
  ) as { Statement: Statement[] };
  const data = JSON.parse(
    readFileSync(path.join(root, "infra/iam/occasionfun-production-platform-data-policy.json"), "utf8"),
  ) as { Statement: Statement[] };
  const serialized = JSON.stringify(platform);
  const executionText = JSON.stringify(execution) + JSON.stringify(data);

  it("stays under the managed-policy size and does not grant blanket service access", () => {
    expect(JSON.stringify(platform).replace(/\s/g, "").length).toBeLessThanOrEqual(6144);
    expect(JSON.stringify(execution).replace(/\s/g, "").length).toBeLessThanOrEqual(6144);
    expect(JSON.stringify(data).replace(/\s/g, "").length).toBeLessThanOrEqual(6144);
    for (const token of ["dynamodb:*", "lambda:*", "apigateway:*", "cognito-idp:*", "secretsmanager:"]) {
      expect(serialized).not.toContain(token);
    }
    expect(serialized).not.toContain("occasionfun-co-uk-prod-leads");
    expect(executionText).not.toContain("table/occasionfun-co-uk-prod-leads");
    expect(executionText).not.toContain("secretsmanager:");
  });

  it("allows only the platform change set and keeps Amplify on a separate policy", () => {
    expect(platform.Statement.some((statement) => JSON.stringify(statement).includes("amplify:"))).toBe(false);
    const amplify = JSON.parse(
      readFileSync(path.join(root, "infra/iam/occasionfun-github-production-amplify-policy.json"), "utf8"),
    ) as { Statement: Statement[] };
    expect(JSON.stringify(amplify).replace(/\s/g, "").length).toBeLessThanOrEqual(6144);
    const publish = amplify.Statement.find((statement) => statement.Sid === "PublishProductionAmplifyBranch");
    expect(publish?.Action).toEqual([
      "amplify:GetBranch",
      "amplify:UpdateBranch",
      "amplify:ListJobs",
      "amplify:GetJob",
      "amplify:StartJob",
    ]);
    expect(publish?.Resource).toEqual([
      "arn:aws:amplify:eu-west-2:796174527529:apps/d2oib89bmco9su/branches/main",
      "arn:aws:amplify:eu-west-2:796174527529:apps/d2oib89bmco9su/branches/main/jobs/*",
    ]);
    const mainBranch = "arn:aws:amplify:eu-west-2:796174527529:apps/d2oib89bmco9su/branches/main";
    const demoBranch = "arn:aws:amplify:eu-west-2:796174527529:apps/d2oib89bmco9su/branches/demo";
    function published(action: string, resource: string) {
      const statement = publish;
      if (!statement) return "implicit-deny";
      const actions = values(statement.Action);
      const resources = values(statement.Resource);
      const actionMatches = actions.some((pattern) => matches(pattern, action, true));
      const resourceMatches = resources.some((pattern) => matches(pattern, resource, false));
      return actionMatches && resourceMatches ? "allow" : "implicit-deny";
    }
    expect(published("amplify:StartJob", `${mainBranch}/jobs/1`)).toBe("allow");
    expect(published("amplify:UpdateBranch", mainBranch)).toBe("allow");
    expect(published("amplify:UpdateBranch", `${mainBranch}-test`)).toBe("implicit-deny");
    expect(published("amplify:StartJob", `${demoBranch}/jobs/1`)).toBe("implicit-deny");
    expect(published("amplify:DeleteBranch", mainBranch)).toBe("implicit-deny");
    expect(combinedEffect("amplify:UpdateBranch", mainBranch)).toBe("allow");
    expect(combinedEffect("amplify:DeleteBranch", mainBranch)).toBe("explicit-deny");
    expect(iamCharacters(branchPolicy)).toBe(1149);
    const create = platform.Statement.find((statement) => statement.Sid === "CreatePlatformChangeSetWithExecutionRole");
    expect(create?.Resource).toBe(
      "arn:aws:cloudformation:eu-west-2:796174527529:stack/occasionfun-co-uk-prod-platform/*",
    );
    expect(create?.Condition).toEqual({
      StringEquals: {
        "cloudformation:RoleArn": "arn:aws:iam::796174527529:role/occasionfun-cloudformation-production-platform",
      },
    });
    const stackPolicy = platform.Statement.find((statement) => statement.Sid === "SetPlatformStackPolicy");
    expect(stackPolicy?.Action).toBe("cloudformation:SetStackPolicy");
    expect(stackPolicy?.Resource).toBe(
      "arn:aws:cloudformation:eu-west-2:796174527529:stack/occasionfun-co-uk-prod-platform/*",
    );
    const deny = platform.Statement.find((statement) => statement.Sid === "DenyPlatformStackExceptDeploymentActions");
    expect(values(deny?.NotAction)).toContain("cloudformation:SetStackPolicy");
    expect(values(deny?.NotAction)).toContain("cloudformation:DescribeStackResource");
    expect(values(deny?.NotAction)).not.toContain("cloudformation:UpdateTerminationProtection");
    expect(values(deny?.NotAction)).not.toContain("cloudformation:DeleteStack");
    const platformReads = platform.Statement.find((statement) => statement.Sid === "ReadPlatformStackResource");
    expect(platformReads?.Action).toBe("cloudformation:DescribeStackResource");
    expect(JSON.stringify(platform)).not.toContain("cloudformation:UpdateTerminationProtection");
    expect(platformReads?.Resource).toBe(
      "arn:aws:cloudformation:eu-west-2:796174527529:stack/occasionfun-co-uk-prod-platform/*",
    );
    expect(executionText).toContain("function:occasionfun-co-uk-prod-chat-*");
    expect(executionText).toContain("function:occasionfun-co-uk-prod-admin-*");
    expect(executionText).toContain("function:occasionfun-co-uk-prod-analytics-*");
    expect(executionText).toContain("function:occasionfun-co-uk-prod-marketing-*");
  });

  it("allows reserved concurrency only on the production function name patterns", () => {
    const concurrency = execution.Statement.find((statement) => statement.Sid === "SetPlatformFunctionConcurrency");
    expect(concurrency?.Effect).toBe("Allow");
    expect(concurrency?.Action).toBe("lambda:PutFunctionConcurrency");
    expect(concurrency?.Resource).toEqual([
      "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-prod-chat-*",
      "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-prod-admin-*",
      "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-prod-analytics-*",
      "arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-prod-marketing-*",
    ]);
    expect(concurrency?.Resource).not.toContain("*");
    expect(JSON.stringify(concurrency?.Resource)).not.toContain("event-source-mapping");
    expect(JSON.stringify(concurrency)).not.toContain("occasionfun-co-uk-demo");
    expect(JSON.stringify(data)).not.toContain("lambda:PutFunctionConcurrency");
    expect(JSON.stringify(execution)).not.toContain("lambda:*");
    const functions = execution.Statement.find((statement) => statement.Sid === "ManagePlatformFunctions");
    expect(values(functions?.Action)).not.toContain("lambda:PutFunctionConcurrency");
  });

  it("allows DescribeLogGroups only as a separate unrestricted read and keeps log changes scoped", () => {
    const describe = data.Statement.find((statement) => statement.Sid === "DescribePlatformLogGroups");
    const manage = data.Statement.find((statement) => statement.Sid === "ManagePlatformLogGroups");
    expect(describe?.Effect).toBe("Allow");
    expect(describe?.Action).toBe("logs:DescribeLogGroups");
    expect(describe?.Resource).toBe("*");
    expect(manage?.Action).toEqual([
      "logs:CreateLogGroup",
      "logs:DeleteLogGroup",
      "logs:PutRetentionPolicy",
      "logs:DeleteRetentionPolicy",
      "logs:TagResource",
      "logs:UntagResource",
      "logs:ListTagsForResource",
    ]);
    const managedResources = Array.isArray(manage?.Resource) ? manage.Resource : [manage?.Resource];
    expect(managedResources).toContain(
      "arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-prod-analytics-*",
    );
    expect(managedResources).not.toContain("*");
    expect(data.Statement.filter((statement) => statement.Resource === "*")).toEqual([describe]);
    for (const document of [platform, execution, data]) {
      const text = JSON.stringify(document);
      expect(text).not.toContain("cloudformation:DeleteStack");
      expect(text).not.toContain("cloudformation:UpdateTerminationProtection");
    }
    expect(JSON.stringify(platform)).not.toContain("logs:DescribeLogGroups");
  });
});
