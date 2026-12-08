import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ADMIN_UPDATE_ADDITIONS,
  MARKETING_UPDATE_ADDITIONS,
  ANALYTICS_UPDATE_ADDITIONS,
  MEASURE_EDGE_UPDATE_ADDITIONS,
  CHAT_UPDATE_ADDITIONS,
  PRODUCTION_CHAT_ROUTE_ADDITIONS,
  findUnsafeChanges,
  inspectChangeSet,
  inspectChangeSetFile,
} from "../scripts/assert-safe-change-set.mjs";
import {
  deploymentIsFinal,
  inspectJobs,
  isExactCommit,
  normalizeJob,
  assertAmplifyTarget,
  planAutoBuildChange,
  planRelease,
  readJobPage,
  selectExistingJob,
  verifyAutoBuildDisabled,
} from "../scripts/amplify-demo-release.mjs";
import { classifyDescribeStacks } from "../scripts/classify-stack-describe.mjs";
import { renderPublicEnv, resolvePublicEnv } from "../scripts/amplify-public-env.mjs";
import {
  assertDeployConfig,
  parseFlatYaml,
} from "../scripts/assert-deploy-config.mjs";
import {
  AWS_ACCOUNT_ID,
  AWS_REGION,
  DEMO,
  PRODUCTION,
  PROTECTED_LOGICAL_IDS,
  SMTP_SECRET_ARN,
  originsValue,
} from "../scripts/deployment-targets.mjs";
import {
  assertInvalidEnquiry,
  assertNoSecrets,
  assertPreflight,
  assertProtectedRoute,
  assertWebsite,
  secretFindings,
} from "../scripts/smoke-demo.mjs";
import {
  UNUSED_UNSUBSCRIBE_TOKEN,
  assertChatEnquiryRefused,
  assertChatStartRejected,
  assertCollectRejected,
  assertContactRejected,
  assertMarketingRejected,
  assertMeasurementDisabled,
  assertNonAdminForbidden,
  assertUnauthenticated,
  assertUnsubscribeRejected,
  assertWebsite as assertProductionWebsite,
  runProductionSmoke,
} from "../scripts/smoke-production.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function workflow(name: string): string {
  return readFileSync(path.join(root, ".github/workflows", name), "utf8");
}

function baseInput(environment: "demo" | "prod") {
  const target = environment === "demo" ? DEMO : PRODUCTION;
  return {
    environment,
    stackName: target.stackName,
    accountId: AWS_ACCOUNT_ID,
    region: AWS_REGION,
    allowCreate: target.allowCreate,
    expectedTable: target.table,
    expectedContactFunction: target.contactFunction,
    expectedRetryFunction: target.retryFunction,
    expectedContactLogGroup: target.contactLogGroup,
    expectedRetryLogGroup: target.retryLogGroup,
    expectedApiId: target.apiId,
    expectedEndpoint: target.endpoint,
    parameters: {
      Environment: target.environment,
      SmtpSecretArn: SMTP_SECRET_ARN,
      AllowedOrigins: originsValue(target.origins),
      ...(environment === "demo"
        ? {
            AdminDeploymentPhase: "api",
            AnalyticsDeployment: "enabled",
            AggregateMeasurementEnabled: "true",
            MeasureTrustedApiId: "djte2mdcw9",
          }
        : {}),
    } as {
      Environment: string;
      SmtpSecretArn: string;
      AllowedOrigins: string;
      AdminDeploymentPhase?: string;
      AnalyticsDeployment?: string;
      AggregateMeasurementEnabled?: string;
      MeasureTrustedApiId?: string;
    },
  };
}

describe("deployment configuration", () => {
  it("accepts the existing demo target and the separate production target", () => {
    expect(assertDeployConfig(baseInput("demo"))).toEqual([]);
    expect(assertDeployConfig(baseInput("prod"))).toEqual([]);
  });

  it("requires the exact demo API id and DynamoDB table name", () => {
    expect(DEMO.apiId).toBe("0e6zpkvbkj");
    expect(DEMO.table).toBe("occasionfun-co-uk-leads");
    expect(PRODUCTION.allowCreate).toBe(false);
    expect(PRODUCTION.apiId).toBe("k20xd6a2pd");
    expect(PRODUCTION.endpoint).toBe("https://k20xd6a2pd.execute-api.eu-west-2.amazonaws.com/contact");
    expect(PRODUCTION.table).toBe("occasionfun-co-uk-prod-leads");
    const productionApi = baseInput("prod");
    productionApi.expectedApiId = "not-the-production-api";
    expect(assertDeployConfig(productionApi).join(" ")).toMatch(/k20xd6a2pd/);
    const productionEndpoint = baseInput("prod");
    productionEndpoint.expectedEndpoint = "https://other.execute-api.eu-west-2.amazonaws.com/contact";
    expect(assertDeployConfig(productionEndpoint).join(" ")).toMatch(/existing production endpoint/);
    const api = baseInput("demo");
    api.expectedApiId = "not-the-demo-api";
    expect(assertDeployConfig(api).join(" ")).toMatch(/0e6zpkvbkj/);
    const table = baseInput("demo");
    table.expectedTable = "occasionfun-co-uk-other";
    expect(assertDeployConfig(table).join(" ")).toMatch(/DynamoDB/);
    expect(baseInput("prod").parameters.Environment).toBe("prod");
    expect(baseInput("demo").parameters.Environment).toBe("demo");
    expect(baseInput("prod").parameters.AllowedOrigins).not.toContain(DEMO.apiId);
    expect(baseInput("prod").stackName).not.toBe(baseInput("demo").stackName);
  });

  it("rejects a production deployment that targets demo resources", () => {
    const input = baseInput("prod");
    input.stackName = DEMO.stackName;
    input.expectedTable = DEMO.table;
    input.expectedEndpoint = DEMO.endpoint;
    input.parameters.AllowedOrigins = originsValue(DEMO.origins);
    const errors = assertDeployConfig(input);
    expect(errors.join(" ")).toMatch(/demo stack/);
    expect(errors.join(" ")).toMatch(/demo DynamoDB/);
    expect(errors.join(" ")).toMatch(/demo API/);
    expect(errors.join(" ")).toMatch(/Amplify/);
  });

  it("requires AdminDeploymentPhase api for demo and rejects every phase for production", () => {
    expect(assertDeployConfig(baseInput("demo"))).toEqual([]);
    const omitted = baseInput("demo");
    delete omitted.parameters.AdminDeploymentPhase;
    const none = baseInput("demo");
    none.parameters.AdminDeploymentPhase = "none";
    const identity = baseInput("demo");
    identity.parameters.AdminDeploymentPhase = "identity";
    const invalid = baseInput("demo");
    invalid.parameters.AdminDeploymentPhase = "both";
    for (const input of [omitted, none, identity, invalid]) {
      expect(assertDeployConfig(input).join(" ")).toMatch(
        /Demo deployments must set AdminDeploymentPhase to api/,
      );
    }
    expect(assertDeployConfig(baseInput("prod"))).toEqual([]);
    const omittedAnalytics = baseInput("demo");
    delete omittedAnalytics.parameters.AnalyticsDeployment;
    expect(assertDeployConfig(omittedAnalytics).join(" ")).toMatch(
      /Demo deployments must set AnalyticsDeployment to enabled/,
    );
    const disabledAnalytics = baseInput("demo");
    disabledAnalytics.parameters.AnalyticsDeployment = "disabled";
    expect(assertDeployConfig(disabledAnalytics).join(" ")).toMatch(
      /Demo deployments must set AnalyticsDeployment to enabled/,
    );
    const productionAnalytics = baseInput("prod");
    productionAnalytics.parameters.AnalyticsDeployment = "enabled";
    expect(assertDeployConfig(productionAnalytics).join(" ")).toMatch(
      /must not set AnalyticsDeployment/,
    );
    for (const phase of ["none", "identity", "api", "both"]) {
      const production = baseInput("prod");
      production.parameters.AdminDeploymentPhase = phase;
      expect(assertDeployConfig(production).join(" ")).toMatch(
        /must not select an admin deployment phase/,
      );
    }
  });

  it("rejects a second SMTP secret and wildcard origins", () => {
    const input = baseInput("demo");
    input.parameters.SmtpSecretArn = "arn:aws:secretsmanager:eu-west-2:796174527529:secret:other-AbCdEf";
    input.parameters.AllowedOrigins = "*";
    const errors = assertDeployConfig(input).join(" ");
    expect(errors).toMatch(/existing shared secret/);
    expect(errors).toMatch(/Wildcard/);
  });

  it("reads the flat parameter file used by SAM", () => {
    const text = [
      "Environment: demo",
      `SmtpSecretArn: ${SMTP_SECRET_ARN}`,
      `AllowedOrigins: "${originsValue(DEMO.origins)}"`,
    ].join("\n");
    expect(parseFlatYaml(text).AllowedOrigins).toBe(originsValue(DEMO.origins));
  });
});

describe("change set safety", () => {
  it("allows an in-place update of the existing demo resources", () => {
    const findings = findUnsafeChanges(
      [
        {
          ResourceChange: {
            Action: "Modify",
            LogicalResourceId: "ContactFunction",
            Replacement: "False",
            ResourceType: "AWS::Lambda::Function",
          },
        },
      ],
      { mode: "update" },
    );
    expect(findings).toEqual([]);
  });

  it("stops replacement or deletion before execution", () => {
    const findings = findUnsafeChanges(
      [
        {
          ResourceChange: {
            Action: "Modify",
            LogicalResourceId: "LeadsTable",
            Replacement: "True",
          },
        },
        {
          ResourceChange: {
            Action: "Remove",
            LogicalResourceId: "ContactHttpApi",
            Replacement: "False",
          },
        },
        {
          ResourceChange: {
            Action: "Modify",
            LogicalResourceId: "ContactLogGroup",
            Replacement: "Conditional",
          },
        },
      ],
      { mode: "update" },
    );
    expect(findings.map((finding) => finding.logicalId)).toEqual([
      "LeadsTable",
      "ContactHttpApi",
      "ContactLogGroup",
    ]);
  });

  it("treats recreating a protected demo resource as unsafe", () => {
    const findings = findUnsafeChanges(
      [
        {
          ResourceChange: {
            Action: "Add",
            LogicalResourceId: "ContactRetryFunction",
            Replacement: "False",
          },
        },
      ],
      { mode: "update" },
    );
    expect(findings).toHaveLength(1);
  });

  it("allows the first production stack to add its own resources", () => {
    const findings = findUnsafeChanges(
      [
        {
          ResourceChange: {
            Action: "Add",
            LogicalResourceId: "LeadsTable",
            Replacement: "False",
          },
        },
      ],
      { mode: "create" },
    );
    expect(findings).toEqual([]);
  });

  it("rejects conditional replacement or removal of the deployed retry permission", () => {
    const conditional = findUnsafeChanges(
      [
        {
          ResourceChange: {
            Action: "Modify",
            LogicalResourceId: "ContactRetryFunctionRetrySchedulePermission",
            ResourceType: "AWS::Lambda::Permission",
            Replacement: "Conditional",
          },
        },
      ],
      { mode: "update" },
    );
    expect(conditional).toEqual([
      {
        logicalId: "ContactRetryFunctionRetrySchedulePermission",
        action: "Modify",
        replacement: "Conditional",
        resourceType: "AWS::Lambda::Permission",
        reasons: ["replacement"],
      },
    ]);
    const removed = findUnsafeChanges(
      [
        {
          ResourceChange: {
            Action: "Remove",
            LogicalResourceId: "ContactRetryFunctionRetrySchedulePermission",
            ResourceType: "AWS::Lambda::Permission",
            Replacement: "False",
          },
        },
      ],
      { mode: "update" },
    );
    expect(removed[0]?.reasons).toContain("deletion");
  });

  const marketingConditionalPermissions = [
    "MarketingMailInvokePermission",
    "MarketingSchedulePermission",
  ];
  const marketingPermissionDependencies = [
    "MarketingMailFunction",
    "AdminApiRole",
    "MarketingScheduleFunction",
    "MarketingScheduleRule",
  ];

  function marketingPermissionChange(
    logicalId: string,
    action = "Modify",
    replacement = "Conditional",
    resourceType = "AWS::Lambda::Permission",
  ) {
    return {
      ResourceChange: {
        Action: action,
        LogicalResourceId: logicalId,
        ResourceType: resourceType,
        Replacement: replacement,
      },
    };
  }

  function marketingDependencyChange(logicalId: string, action = "Modify", replacement = "False") {
    return {
      ResourceChange: {
        Action: action,
        LogicalResourceId: logicalId,
        Replacement: replacement,
      },
    };
  }

  it("allows conditional demo updates of the two marketing invoke permissions when dependencies stay", () => {
    const permissions = marketingConditionalPermissions.map((logicalId) => marketingPermissionChange(logicalId));
    const withSafeDependencies = [
      ...permissions,
      ...marketingPermissionDependencies.map((logicalId) => marketingDependencyChange(logicalId)),
    ];
    for (const environment of ["demo", "platform"] as const) {
      expect(findUnsafeChanges(permissions, { mode: "update", environment })).toEqual([]);
      expect(findUnsafeChanges(withSafeDependencies, { mode: "update", environment })).toEqual([]);
      const trueReplacement = findUnsafeChanges(
        marketingConditionalPermissions.map((logicalId) => marketingPermissionChange(logicalId, "Modify", "True")),
        { mode: "update", environment },
      );
      expect(trueReplacement.map((finding) => finding.logicalId)).toEqual(marketingConditionalPermissions);
      expect(trueReplacement.every((finding) => finding.reasons.includes("replacement"))).toBe(true);
    }
  });

  it("rejects those marketing permission updates for production and a missing environment", () => {
    const changes = marketingConditionalPermissions.map((logicalId) => marketingPermissionChange(logicalId));
    for (const options of [{ mode: "update", environment: "prod" }, { mode: "update" }]) {
      const findings = findUnsafeChanges(changes, options);
      expect(findings.map((finding) => finding.logicalId)).toEqual(marketingConditionalPermissions);
      expect(findings.every((finding) => finding.reasons.includes("replacement"))).toBe(true);
    }
  });

  it("rejects the marketing permission exception when a dependency is removed or replaced", () => {
    const permissions = marketingConditionalPermissions.map((logicalId) => marketingPermissionChange(logicalId));
    for (const logicalId of marketingPermissionDependencies) {
      for (const dependency of [
        marketingDependencyChange(logicalId, "Remove", "False"),
        marketingDependencyChange(logicalId, "Modify", "True"),
        marketingDependencyChange(logicalId, "Modify", "Conditional"),
      ]) {
        for (const environment of ["demo", "platform"] as const) {
          const findings = findUnsafeChanges(
            [...permissions, dependency],
            { mode: "update", environment },
          );
          expect(findings.map((finding) => finding.logicalId)).toEqual([
            ...marketingConditionalPermissions,
            logicalId,
          ]);
          expect(findings.filter((finding) => finding.logicalId !== logicalId).every((finding) => (
            finding.reasons.includes("replacement")
          ))).toBe(true);
        }
      }
    }
  });

  it("still rejects removal of either marketing permission and conditional replacement of any other permission", () => {
    for (const environment of ["demo", "platform"] as const) {
      for (const logicalId of marketingConditionalPermissions) {
        const removed = findUnsafeChanges(
          [marketingPermissionChange(logicalId, "Remove", "False")],
          { mode: "update", environment },
        );
        expect(removed[0]?.reasons).toContain("deletion");
      }
    }
    for (const environment of ["demo", "platform"] as const) {
      const otherPermission = findUnsafeChanges(
        [
          ...marketingConditionalPermissions.map((logicalId) => marketingPermissionChange(logicalId)),
          marketingPermissionChange("ContactRetryFunctionRetrySchedulePermission"),
        ],
        { mode: "update", environment },
      );
      expect(otherPermission.map((finding) => finding.logicalId)).toEqual([
        "ContactRetryFunctionRetrySchedulePermission",
      ]);
      const wrongType = findUnsafeChanges(
        [marketingPermissionChange(
          "MarketingMailInvokePermission",
          "Modify",
          "Conditional",
          "AWS::Lambda::Function",
        )],
        { mode: "update", environment },
      );
      expect(wrongType[0]?.reasons).toContain("replacement");
    }
  });

  it("rejects replacement True and Conditional on their own", () => {
    const replacement = findUnsafeChanges(
      [
        {
          ResourceChange: {
            Action: "Modify",
            LogicalResourceId: "ContactFunction",
            Replacement: "True",
          },
        },
      ],
      { mode: "update" },
    );
    expect(replacement[0]?.reasons).toContain("replacement");
    const conditional = findUnsafeChanges(
      [
        {
          ResourceChange: {
            Action: "Modify",
            LogicalResourceId: "ContactRetryLogGroup",
            Replacement: "Conditional",
          },
        },
      ],
      { mode: "update" },
    );
    expect(conditional[0]?.reasons).toContain("replacement");
  });

  it("rejects an unexpected resource addition on an existing stack", () => {
    const findings = findUnsafeChanges(
      [
        {
          ResourceChange: {
            Action: "Add",
            LogicalResourceId: "NewQueue",
            Replacement: "False",
            ResourceType: "AWS::SQS::Queue",
          },
        },
      ],
      { mode: "update" },
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]?.reasons).toContain("unexpected resource addition");
  });

  it("allows only the explicit demo admin additions, including the SAM stage", () => {
    expect(ADMIN_UPDATE_ADDITIONS).toContain("AdminHttpApiApiGatewayDefaultStage");
    expect(ADMIN_UPDATE_ADDITIONS).not.toContain("ContactHttpApiApiGatewayDefaultStage");
    expect(new Set(ADMIN_UPDATE_ADDITIONS).size).toBe(ADMIN_UPDATE_ADDITIONS.length);
    for (const id of ADMIN_UPDATE_ADDITIONS) {
      expect(id).not.toMatch(/[*?]/);
      expect(PROTECTED_LOGICAL_IDS).not.toContain(id);
    }
    const additions = ADMIN_UPDATE_ADDITIONS.map((logicalId) => ({
      ResourceChange: {
        Action: "Add",
        LogicalResourceId: logicalId,
        Replacement: "False",
      },
    }));
    expect(findUnsafeChanges(additions, { mode: "update" })).toEqual([]);
    const marketing = MARKETING_UPDATE_ADDITIONS.map((logicalId) => ({
      ResourceChange: {
        Action: "Add",
        LogicalResourceId: logicalId,
        Replacement: "False",
      },
    }));
    expect(findUnsafeChanges(marketing, { mode: "update", environment: "demo" })).toEqual([]);
    expect(findUnsafeChanges(marketing, { mode: "update", environment: "prod" })).toHaveLength(
      MARKETING_UPDATE_ADDITIONS.length,
    );
    expect(findUnsafeChanges(marketing, { mode: "update" })).toHaveLength(MARKETING_UPDATE_ADDITIONS.length);
    expect(ANALYTICS_UPDATE_ADDITIONS).toContain("VisitorsTable");
    expect(ANALYTICS_UPDATE_ADDITIONS).toContain("PageViewsTable");
    expect(ANALYTICS_UPDATE_ADDITIONS).toContain("TrafficStatsTable");
    expect(ANALYTICS_UPDATE_ADDITIONS).toContain("AnalyticsMeasureFunction");
    expect(ANALYTICS_UPDATE_ADDITIONS).not.toContain("LeadsTable");
    expect(new Set(ANALYTICS_UPDATE_ADDITIONS).size).toBe(ANALYTICS_UPDATE_ADDITIONS.length);
    for (const id of ANALYTICS_UPDATE_ADDITIONS) {
      expect(id).not.toMatch(/[*?]/);
      expect(PROTECTED_LOGICAL_IDS).not.toContain(id);
      expect(ADMIN_UPDATE_ADDITIONS).not.toContain(id);
    }
    expect(
      findUnsafeChanges(
        [
          {
            ResourceChange: {
              Action: "Add",
              LogicalResourceId: "AdminHttpApiApiGatewayDefaultStage",
              Replacement: "True",
            },
          },
        ],
        { mode: "update" },
      )[0]?.reasons,
    ).toContain("replacement");
    for (const logicalId of PROTECTED_LOGICAL_IDS) {
      const added = findUnsafeChanges(
        [
          {
            ResourceChange: {
              Action: "Add",
              LogicalResourceId: logicalId,
              Replacement: "False",
            },
          },
        ],
        { mode: "update" },
      );
      const removed = findUnsafeChanges(
        [
          {
            ResourceChange: {
              Action: "Remove",
              LogicalResourceId: logicalId,
              Replacement: "False",
            },
          },
        ],
        { mode: "update" },
      );
      const replaced = findUnsafeChanges(
        [
          {
            ResourceChange: {
              Action: "Modify",
              LogicalResourceId: logicalId,
              Replacement: "True",
            },
          },
        ],
        { mode: "update" },
      );
      expect(added[0]?.reasons).toContain("protected resource would be created again");
      expect(removed[0]?.reasons).toContain("deletion");
      expect(replaced[0]?.reasons).toContain("replacement");
    }
  });

  it("accepts analytics additions only for an enabled demo deployment", () => {
    const additions = ANALYTICS_UPDATE_ADDITIONS.map((logicalId) => ({
      ResourceChange: {
        Action: "Add",
        LogicalResourceId: logicalId,
        Replacement: "False",
      },
    }));
    const unapproved = [
      ...additions,
      {
        ResourceChange: {
          Action: "Add",
          LogicalResourceId: "AnalyticsExtraTable",
          Replacement: "False",
        },
      },
    ];
    expect(findUnsafeChanges(additions, {
      mode: "update",
      environment: "demo",
      analyticsDeployment: "disabled",
    })).not.toEqual([]);
    expect(findUnsafeChanges(additions, {
      mode: "update",
      environment: "demo",
      analyticsDeployment: "enabled",
    })).toEqual([]);
    expect(findUnsafeChanges(unapproved, {
      mode: "update",
      environment: "demo",
      analyticsDeployment: "enabled",
    }).some((finding) => finding.logicalId === "AnalyticsExtraTable")).toBe(true);
    expect(findUnsafeChanges(additions, {
      mode: "update",
      environment: "prod",
      analyticsDeployment: "enabled",
    })).not.toEqual([]);
  });

  it("accepts the measurement edge only when demo measurement is explicitly enabled", () => {
    const additions = MEASURE_EDGE_UPDATE_ADDITIONS.map((logicalId) => ({
      ResourceChange: {
        Action: "Add",
        LogicalResourceId: logicalId,
        Replacement: "False",
      },
    }));
    expect(new Set(MEASURE_EDGE_UPDATE_ADDITIONS).size).toBe(MEASURE_EDGE_UPDATE_ADDITIONS.length);
    expect(findUnsafeChanges(additions, {
      mode: "update",
      environment: "demo",
      analyticsDeployment: "enabled",
    }).some((finding) => finding.reasons.includes("unexpected resource addition"))).toBe(true);
    expect(findUnsafeChanges(additions, {
      mode: "update",
      environment: "demo",
      analyticsDeployment: "enabled",
      measureEdge: "enabled",
    })).toEqual([]);
    expect(findUnsafeChanges(additions, {
      mode: "update",
      environment: "prod",
      analyticsDeployment: "enabled",
      measureEdge: "enabled",
    })).not.toEqual([]);
  });

  function measureEdgeDetail(
    name: string,
    causingEntity: string,
    source: "ResourceReference" | "ResourceAttribute" = "ResourceReference",
    requiresRecreation: "Always" | "Conditionally" | "Never" = "Always",
  ) {
    return {
      Target: {
        Attribute: "Properties",
        Name: name,
        RequiresRecreation: requiresRecreation,
      },
      Evaluation: requiresRecreation === "Never" ? "Static" : "Dynamic",
      ChangeSource: source,
      CausingEntity: causingEntity,
    };
  }

  function measureEdgeResourceChange(
    logicalId: string,
    resourceType: string,
    physicalResourceId: string,
    details: object[],
    replacement = "Conditional",
    action = "Modify",
  ) {
    return {
      ResourceChange: {
        Action: action,
        LogicalResourceId: logicalId,
        PhysicalResourceId: physicalResourceId,
        ResourceType: resourceType,
        Replacement: replacement,
        Scope: ["Properties"],
        Details: details,
      },
    };
  }

  function inPlaceMeasureApi(replacement = "False") {
    return measureEdgeResourceChange(
      "MeasureRestApi",
      "AWS::ApiGateway::RestApi",
      "djte2mdcw9",
      [measureEdgeDetail("Policy", "MeasureDistributionArn", "ResourceAttribute", "Never")],
      replacement,
    );
  }

  function conditionalMeasureEdgeChildren() {
    return [
      measureEdgeResourceChange(
        "MeasureEdgeAnalyticsResource",
        "AWS::ApiGateway::Resource",
        "mpku3y",
        [
          measureEdgeDetail("ParentId", "MeasureRestApi.RootResourceId", "ResourceAttribute", "Conditionally"),
          measureEdgeDetail("RestApiId", "MeasureRestApi"),
        ],
      ),
      measureEdgeResourceChange(
        "MeasureEdgeMeasureResource",
        "AWS::ApiGateway::Resource",
        "msi9op",
        [
          measureEdgeDetail("ParentId", "MeasureEdgeAnalyticsResource"),
          measureEdgeDetail("RestApiId", "MeasureRestApi"),
        ],
      ),
      measureEdgeResourceChange(
        "MeasureEdgeMethod",
        "AWS::ApiGateway::Method",
        "djte2mdcw9|msi9op|POST",
        [
          measureEdgeDetail("ResourceId", "MeasureEdgeMeasureResource"),
          measureEdgeDetail("RestApiId", "MeasureRestApi"),
        ],
      ),
    ];
  }

  const stableMeasureEdgeUpdate = {
    mode: "update" as const,
    environment: "demo",
    analyticsDeployment: "enabled",
    measureEdge: "enabled",
  };

  it("allows the measurement path to stay conditional while the existing API is not replaced", () => {
    expect(findUnsafeChanges(
      [inPlaceMeasureApi(), ...conditionalMeasureEdgeChildren()],
      stableMeasureEdgeUpdate,
    )).toEqual([]);
  });

  it("rejects those conditional measurement resources when the API is replaced or the edit is direct", () => {
    for (const api of [
      inPlaceMeasureApi("True"),
      inPlaceMeasureApi("Conditional"),
    ]) {
      const findings = findUnsafeChanges(
        [api, ...conditionalMeasureEdgeChildren()],
        stableMeasureEdgeUpdate,
      );
      expect(findings.map((finding) => finding.logicalId)).toEqual([
        "MeasureRestApi",
        "MeasureEdgeAnalyticsResource",
        "MeasureEdgeMeasureResource",
        "MeasureEdgeMethod",
      ]);
      expect(findings.every((finding) => finding.reasons.includes("replacement"))).toBe(true);
    }

    const directPath = conditionalMeasureEdgeChildren();
    directPath[0] = measureEdgeResourceChange(
      "MeasureEdgeAnalyticsResource",
      "AWS::ApiGateway::Resource",
      "mpku3y",
      [{
        Target: { Attribute: "Properties", Name: "PathPart", RequiresRecreation: "Always" },
        Evaluation: "Static",
        ChangeSource: "DirectModification",
        CausingEntity: "MeasureEdgeAnalyticsResource",
      }],
    );
    const directFindings = findUnsafeChanges(
      [inPlaceMeasureApi(), ...directPath],
      stableMeasureEdgeUpdate,
    );
    expect(directFindings.map((finding) => finding.logicalId)).toEqual([
      "MeasureEdgeAnalyticsResource",
      "MeasureEdgeMeasureResource",
      "MeasureEdgeMethod",
    ]);

    const replacedChild = conditionalMeasureEdgeChildren();
    replacedChild[1] = measureEdgeResourceChange(
      "MeasureEdgeMeasureResource",
      "AWS::ApiGateway::Resource",
      "msi9op",
      [
        measureEdgeDetail("ParentId", "MeasureEdgeAnalyticsResource"),
        measureEdgeDetail("RestApiId", "MeasureRestApi"),
      ],
      "True",
    );
    const replacedFindings = findUnsafeChanges(
      [inPlaceMeasureApi(), ...replacedChild],
      stableMeasureEdgeUpdate,
    );
    expect(replacedFindings.map((finding) => finding.logicalId)).toEqual([
      "MeasureEdgeMeasureResource",
      "MeasureEdgeMethod",
    ]);
  });

  it("keeps every unrelated conditional replacement rejected", () => {
    const unrelated = [
      measureEdgeResourceChange("MeasureDistribution", "AWS::CloudFront::Distribution", "EACJZZGIH16X1", [
        measureEdgeDetail("DistributionConfig", "MeasureRestApi"),
      ]),
      measureEdgeResourceChange("MeasureEdgeDeployment", "AWS::ApiGateway::Deployment", "w4ydzc", [
        measureEdgeDetail("RestApiId", "MeasureRestApi"),
      ]),
      measureEdgeResourceChange("ContactHttpApi", "AWS::ApiGatewayV2::Api", "0e6zpkvbkj", [
        measureEdgeDetail("Body", "ContactHttpApi"),
      ]),
    ];
    for (const change of unrelated) {
      const findings = findUnsafeChanges(
        [inPlaceMeasureApi(), ...conditionalMeasureEdgeChildren(), change],
        stableMeasureEdgeUpdate,
      );
      expect(findings.map((finding) => finding.logicalId)).toEqual([
        change.ResourceChange.LogicalResourceId,
      ]);
      expect(findings[0]?.reasons).toContain("replacement");
    }
    for (const options of [
      { mode: "update" as const, environment: "prod", analyticsDeployment: "enabled", measureEdge: "enabled" },
      { mode: "update" as const, environment: "demo", analyticsDeployment: "enabled", measureEdge: "disabled" },
      { mode: "update" as const, environment: "demo", analyticsDeployment: "disabled", measureEdge: "enabled" },
      { mode: "update" as const },
    ]) {
      const findings = findUnsafeChanges(
        [inPlaceMeasureApi(), ...conditionalMeasureEdgeChildren()],
        options,
      );
      expect(findings.map((finding) => finding.logicalId)).toEqual([
        "MeasureEdgeAnalyticsResource",
        "MeasureEdgeMeasureResource",
        "MeasureEdgeMethod",
      ]);
    }
    const wrongPhysicalId = conditionalMeasureEdgeChildren();
    wrongPhysicalId[0] = measureEdgeResourceChange(
      "MeasureEdgeAnalyticsResource",
      "AWS::ApiGateway::Resource",
      "different-resource",
      [
        measureEdgeDetail("ParentId", "MeasureRestApi.RootResourceId", "ResourceAttribute", "Conditionally"),
        measureEdgeDetail("RestApiId", "MeasureRestApi"),
      ],
    );
    expect(findUnsafeChanges(
      [inPlaceMeasureApi(), ...wrongPhysicalId],
      stableMeasureEdgeUpdate,
    ).map((finding) => finding.logicalId)).toEqual([
      "MeasureEdgeAnalyticsResource",
      "MeasureEdgeMeasureResource",
      "MeasureEdgeMethod",
    ]);
    const removed = findUnsafeChanges(
      [conditionalMeasureEdgeChildren()[0]!].map((change) => ({
        ResourceChange: { ...change.ResourceChange, Action: "Remove", Replacement: "False" },
      })),
      stableMeasureEdgeUpdate,
    );
    expect(removed[0]?.reasons).toContain("deletion");
  });

  it("refuses replacement or deletion of the existing page-view table", () => {
    for (const replacement of ["True", "Conditional"]) {
      const findings = findUnsafeChanges(
        [
          {
            ResourceChange: {
              Action: "Modify",
              LogicalResourceId: "PageViewsTable",
              ResourceType: "AWS::DynamoDB::Table",
              Replacement: replacement,
            },
          },
        ],
        { mode: "update", environment: "demo", analyticsDeployment: "enabled" },
      );
      expect(findings[0]?.reasons).toContain("replacement");
    }
    const removed = findUnsafeChanges(
      [
        {
          ResourceChange: {
            Action: "Remove",
            LogicalResourceId: "PageViewsTable",
            ResourceType: "AWS::DynamoDB::Table",
            Replacement: "False",
          },
        },
      ],
      { mode: "update", environment: "demo", analyticsDeployment: "enabled" },
    );
    expect(removed[0]?.reasons).toContain("deletion");
  });

  const chatDispatchPermission = {
    logicalId: "ChatDispatchFunctionInvokePermission",
    ruleLogicalId: "ChatDispatchFunctionSchedule",
    functionLogicalId: "ChatDispatchFunction",
    ruleName: "occasionfun-co-uk-chat-dispatch",
    functionName: "occasionfun-co-uk-chat-dispatch",
    sourceArn: "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-dispatch",
    statementId: "occasionfun-co-uk-contact-ChatDispatchFunctionInvokePermission-Ayd2syQrysbe",
    roleLogicalId: "ChatDispatchFunctionRole",
  };
  const chatIdlePermission = {
    logicalId: "ChatIdleFunctionInvokePermission",
    ruleLogicalId: "ChatIdleFunctionSchedule",
    functionLogicalId: "ChatIdleFunction",
    ruleName: "occasionfun-co-uk-chat-idle",
    functionName: "occasionfun-co-uk-chat-idle",
    sourceArn: "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-idle",
    statementId: "occasionfun-co-uk-contact-ChatIdleFunctionInvokePermission-OE2Jzxe6XK5v",
    roleLogicalId: "ChatIdleFunctionRole",
  };

  function chatScheduleTemplate(specs: Array<typeof chatDispatchPermission>) {
    return specs.map((spec) => `
  ${spec.functionLogicalId}:
    Type: AWS::Serverless::Function
    Properties:
      FunctionName: ${spec.functionName}
      Role: !GetAtt ${spec.roleLogicalId}.Arn
  ${spec.ruleLogicalId}:
    Type: AWS::Events::Rule
    Properties:
      Name: ${spec.ruleName}
      ScheduleExpression: rate(1 minute)
      State: ENABLED
      Targets:
        - Arn: !GetAtt ${spec.functionLogicalId}.Arn
          Id: ${spec.ruleLogicalId}Target
  ${spec.logicalId}:
    Type: AWS::Lambda::Permission
    Properties:
      Action: lambda:InvokeFunction
      FunctionName: !Ref ${spec.functionLogicalId}
      Principal: events.amazonaws.com
      SourceArn: !GetAtt ${spec.ruleLogicalId}.Arn
`).join("\n");
  }

  function chatPolicy(spec: typeof chatDispatchPermission, sourceArn = spec.sourceArn, sid = spec.statementId) {
    return {
      Policy: JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Sid: sid,
            Effect: "Allow",
            Principal: { Service: "events.amazonaws.com" },
            Action: "lambda:InvokeFunction",
            Resource: `arn:aws:lambda:eu-west-2:796174527529:function:${spec.functionName}`,
            Condition: { ArnLike: { "AWS:SourceArn": sourceArn } },
          },
        ],
      }),
    };
  }

  function chatScheduleEvidence(
    templateText: string,
    specs: Array<typeof chatDispatchPermission> = [chatDispatchPermission, chatIdlePermission],
    patch: Record<string, unknown> = {},
  ) {
    return {
      accountId: "796174527529",
      region: "eu-west-2",
      templateText,
      policies: Object.fromEntries(specs.map((spec) => [spec.functionName, chatPolicy(spec)])),
      rules: Object.fromEntries(specs.map((spec) => [spec.ruleName, {
        Name: spec.ruleName,
        Arn: spec.sourceArn,
        EventBusName: "default",
      }])),
      ...patch,
    };
  }

  function chatReferenceDetail(name: string, causingEntity: string, recreation: "Always" | "Never") {
    return {
      Target: { Attribute: "Properties", Name: name, RequiresRecreation: recreation },
      Evaluation: "Dynamic",
      ChangeSource: "ResourceAttribute",
      CausingEntity: causingEntity,
    };
  }

  function chatScheduleChanges(specs: Array<typeof chatDispatchPermission> = [chatDispatchPermission, chatIdlePermission]) {
    return specs.flatMap((spec) => [
      {
        ResourceChange: {
          Action: "Modify",
          LogicalResourceId: spec.logicalId,
          PhysicalResourceId: spec.statementId,
          ResourceType: "AWS::Lambda::Permission",
          Replacement: "Conditional",
          Details: [chatReferenceDetail("SourceArn", `${spec.ruleLogicalId}.Arn`, "Always")],
        },
      },
      {
        ResourceChange: {
          Action: "Modify",
          LogicalResourceId: spec.ruleLogicalId,
          PhysicalResourceId: spec.ruleName,
          ResourceType: "AWS::Events::Rule",
          Replacement: "False",
          Details: [chatReferenceDetail("Targets", `${spec.functionLogicalId}.Arn`, "Never")],
        },
      },
      {
        ResourceChange: {
          Action: "Modify",
          LogicalResourceId: spec.functionLogicalId,
          PhysicalResourceId: spec.functionName,
          ResourceType: "AWS::Lambda::Function",
          Replacement: "False",
          Details: [chatReferenceDetail("Code", `${spec.functionLogicalId}.Code`, "Never")],
        },
      },
    ]);
  }

  function chatScheduleOptions(templateText: string, patch: Record<string, unknown> = {}) {
    return {
      mode: "update" as const,
      environment: "demo",
      chatScheduleEvidence: chatScheduleEvidence(templateText, [chatDispatchPermission, chatIdlePermission], patch),
    };
  }

  it("allows the two chat schedule permissions only when the rule, function, template, and deployed policy all match", () => {
    const templateText = chatScheduleTemplate([chatDispatchPermission, chatIdlePermission]);
    const realTemplate = readFileSync(path.join(root, "infra/contact-api/template.yaml"), "utf8");
    expect(findUnsafeChanges(chatScheduleChanges(), chatScheduleOptions(templateText))).toEqual([]);
    expect(findUnsafeChanges(chatScheduleChanges(), chatScheduleOptions(realTemplate))).toEqual([]);
  });

  it("allows an in-place function update and rejects a function property that must be recreated", () => {
    const templateText = chatScheduleTemplate([chatDispatchPermission, chatIdlePermission]);
    const options = chatScheduleOptions(templateText);
    const inPlace = chatScheduleChanges();
    for (const spec of [chatDispatchPermission, chatIdlePermission]) {
      const fn = inPlace.find((change) => change.ResourceChange.LogicalResourceId === spec.functionLogicalId);
      fn?.ResourceChange.Details?.push(chatReferenceDetail("Environment", "LeadsTable", "Never"));
    }
    expect(findUnsafeChanges(inPlace, options)).toEqual([]);

    const recreated = chatScheduleChanges();
    const fn = recreated.find((change) => change.ResourceChange.LogicalResourceId === chatIdlePermission.functionLogicalId);
    if (!fn) throw new Error("missing idle function");
    fn.ResourceChange.Details = [chatReferenceDetail("FunctionName", chatIdlePermission.functionLogicalId, "Always")];
    const findings = findUnsafeChanges(recreated, options);
    expect(findings.map((finding) => finding.logicalId)).toContain(chatIdlePermission.logicalId);
    expect(findings.find((finding) => finding.logicalId === chatIdlePermission.logicalId)?.reasons).toContain(
      "chat schedule permission exception was not proven",
    );
    expect(findings.map((finding) => finding.logicalId)).not.toContain(chatDispatchPermission.logicalId);
  });

  it("rejects an unrelated conditional permission and an unrelated logical ID", () => {
    const templateText = chatScheduleTemplate([chatDispatchPermission, chatIdlePermission]);
    const options = chatScheduleOptions(templateText);
    const otherPermission = findUnsafeChanges(
      [
        ...chatScheduleChanges(),
        {
          ResourceChange: {
            Action: "Modify",
            LogicalResourceId: "ContactRetryFunctionRetrySchedulePermission",
            ResourceType: "AWS::Lambda::Permission",
            Replacement: "Conditional",
            Details: [chatReferenceDetail("SourceArn", "ContactRetryFunctionRetrySchedule.Arn", "Always")],
          },
        },
      ],
      options,
    );
    expect(otherPermission.map((finding) => finding.logicalId)).toEqual([
      "ContactRetryFunctionRetrySchedulePermission",
    ]);
    const otherResource = findUnsafeChanges(
      [
        ...chatScheduleChanges(),
        {
          ResourceChange: {
            Action: "Modify",
            LogicalResourceId: "ContactFunction",
            ResourceType: "AWS::Lambda::Function",
            Replacement: "Conditional",
          },
        },
      ],
      options,
    );
    expect(otherResource.map((finding) => finding.logicalId)).toEqual(["ContactFunction"]);
    expect(otherResource[0]?.reasons).toContain("replacement");
    expect(otherResource[0]?.reasons).not.toContain("chat schedule permission exception was not proven");

    const unsafePermission = findUnsafeChanges(
      [
        {
          ResourceChange: {
            Action: "Modify",
            LogicalResourceId: "ChatEmailWorkerInvokePermission",
            PhysicalResourceId: "some-other-statement",
            ResourceType: "AWS::Lambda::Permission",
            Replacement: "Conditional",
            Details: [chatReferenceDetail("SourceArn", "ChatEmailWorkerSchedule.Arn", "Always")],
          },
        },
      ],
      options,
    );
    expect(unsafePermission.map((finding) => finding.logicalId)).toEqual(["ChatEmailWorkerInvokePermission"]);
    expect(unsafePermission[0]?.reasons).toContain("replacement");
    expect(unsafePermission[0]?.reasons).not.toContain("chat schedule permission exception was not proven");
  });

  it("rejects replacement of either chat permission and any extra permission property", () => {
    const templateText = chatScheduleTemplate([chatDispatchPermission, chatIdlePermission]);
    const options = chatScheduleOptions(templateText);
    const replaced = chatScheduleChanges();
    const permission = replaced[0]?.ResourceChange;
    if (!permission) throw new Error("missing permission change");
    permission.Replacement = "True";
    const trueReplacement = findUnsafeChanges(replaced, options);
    expect(trueReplacement.some((finding) => finding.logicalId === chatDispatchPermission.logicalId)).toBe(true);
    expect(trueReplacement.find((finding) => finding.logicalId === chatDispatchPermission.logicalId)?.reasons).toContain("replacement");

    const extraProperty = chatScheduleChanges();
    extraProperty[0]?.ResourceChange.Details?.push(
      chatReferenceDetail("Principal", "AdminApiRole.Arn", "Always"),
    );
    const findings = findUnsafeChanges(extraProperty, options);
    expect(findings.map((finding) => finding.logicalId)).toContain(chatDispatchPermission.logicalId);
    expect(findings.find((finding) => finding.logicalId === chatDispatchPermission.logicalId)?.reasons).toContain(
      "chat schedule permission exception was not proven",
    );
  });

  it("rejects a changed schedule name, target, or replacement", () => {
    const templateText = chatScheduleTemplate([chatDispatchPermission, chatIdlePermission]);
    const options = chatScheduleOptions(templateText);
    const renamed = findUnsafeChanges(
      chatScheduleChanges(),
      chatScheduleOptions(templateText.replace(
        "Name: occasionfun-co-uk-chat-dispatch",
        "Name: occasionfun-co-uk-chat-dispatch-renamed",
      )),
    );
    expect(renamed.map((finding) => finding.logicalId)).toContain(chatDispatchPermission.logicalId);

    const retargeted = chatScheduleChanges();
    const schedule = retargeted.find((change) => change.ResourceChange.LogicalResourceId === chatDispatchPermission.ruleLogicalId);
    if (!schedule) throw new Error("missing schedule change");
    schedule.ResourceChange.Details = [chatReferenceDetail("Targets", "SomeOtherFunction.Arn", "Never")];
    expect(findUnsafeChanges(retargeted, options).map((finding) => finding.logicalId)).toContain(
      chatDispatchPermission.logicalId,
    );

    const replacedSchedule = chatScheduleChanges();
    const rule = replacedSchedule.find((change) => change.ResourceChange.LogicalResourceId === chatIdlePermission.ruleLogicalId);
    if (!rule) throw new Error("missing idle schedule");
    rule.ResourceChange.Replacement = "True";
    expect(findUnsafeChanges(replacedSchedule, options).map((finding) => finding.logicalId)).toEqual(
      expect.arrayContaining([chatIdlePermission.ruleLogicalId, chatIdlePermission.logicalId]),
    );
  });

  it("rejects a replaced function, a changed policy condition, a missing policy, and the wrong account or region", () => {
    const templateText = chatScheduleTemplate([chatDispatchPermission, chatIdlePermission]);
    const replacedFunction = chatScheduleChanges();
    const fn = replacedFunction.find((change) => change.ResourceChange.LogicalResourceId === chatDispatchPermission.functionLogicalId);
    if (!fn) throw new Error("missing function change");
    fn.ResourceChange.Replacement = "True";
    fn.ResourceChange.Details = [chatReferenceDetail("FunctionName", chatDispatchPermission.functionLogicalId, "Always")];
    expect(findUnsafeChanges(replacedFunction, chatScheduleOptions(templateText)).map((finding) => finding.logicalId)).toEqual(
      expect.arrayContaining([chatDispatchPermission.functionLogicalId, chatDispatchPermission.logicalId]),
    );

    const changedCondition = chatScheduleEvidence(templateText);
    changedCondition.policies[chatDispatchPermission.functionName] = chatPolicy(
      chatDispatchPermission,
      "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-chat-other",
    );
    expect(findUnsafeChanges(chatScheduleChanges(), {
      mode: "update",
      environment: "demo",
      chatScheduleEvidence: changedCondition,
    }).map((finding) => finding.logicalId)).toContain(chatDispatchPermission.logicalId);

    const wrongStatement = chatScheduleEvidence(templateText);
    wrongStatement.policies[chatIdlePermission.functionName] = chatPolicy(
      chatIdlePermission,
      chatIdlePermission.sourceArn,
      "different-statement-id",
    );
    expect(findUnsafeChanges(chatScheduleChanges(), {
      mode: "update",
      environment: "demo",
      chatScheduleEvidence: wrongStatement,
    }).map((finding) => finding.logicalId)).toContain(chatIdlePermission.logicalId);

    const missingPolicy = chatScheduleEvidence(templateText);
    delete missingPolicy.policies[chatDispatchPermission.functionName];
    expect(findUnsafeChanges(chatScheduleChanges(), {
      mode: "update",
      environment: "demo",
      chatScheduleEvidence: missingPolicy,
    }).map((finding) => finding.logicalId)).toContain(chatDispatchPermission.logicalId);

    for (const patch of [{ accountId: "000000000000" }, { region: "us-east-1" }]) {
      const findings = findUnsafeChanges(chatScheduleChanges(), chatScheduleOptions(templateText, patch));
      expect(findings.map((finding) => finding.logicalId)).toEqual([
        chatDispatchPermission.logicalId,
        chatIdlePermission.logicalId,
      ]);
    }
  });

  it("still rejects page-view and analytics collector replacement, and leaves the API Gateway delete deny unchanged", () => {
    const templateText = chatScheduleTemplate([chatDispatchPermission, chatIdlePermission]);
    const findings = findUnsafeChanges(
      [
        ...chatScheduleChanges(),
        {
          ResourceChange: {
            Action: "Modify",
            LogicalResourceId: "PageViewsTable",
            ResourceType: "AWS::DynamoDB::Table",
            Replacement: "Conditional",
          },
        },
        {
          ResourceChange: {
            Action: "Modify",
            LogicalResourceId: "AnalyticsIngestFunction",
            ResourceType: "AWS::Lambda::Function",
            Replacement: "True",
          },
        },
      ],
      chatScheduleOptions(templateText),
    );
    expect(findings.map((finding) => finding.logicalId)).toEqual([
      "PageViewsTable",
      "AnalyticsIngestFunction",
    ]);
    expect(findings.every((finding) => finding.reasons.includes("replacement"))).toBe(true);

    const executionPolicy = JSON.parse(readFileSync(
      path.join(root, "infra/iam/occasionfun-cloudformation-demo-execution-policy.json"),
      "utf8",
    )) as { Statement: Array<{ Effect?: string; Action?: string; Resource?: string[] }> };
    expect(executionPolicy.Statement).toEqual(expect.arrayContaining([
      expect.objectContaining({
        Effect: "Deny",
        Action: "apigateway:DELETE",
        Resource: [
          "arn:aws:apigateway:eu-west-2::/apis/0e6zpkvbkj",
          "arn:aws:apigateway:eu-west-2::/apis/0e6zpkvbkj/*",
        ],
      }),
    ]));
    expect(readFileSync(path.join(root, "scripts/assert-safe-change-set.mjs"), "utf8")).not.toContain("apigateway:DELETE");
  });

  it("allows exact demo chatbot additions and still rejects replacement", () => {
    expect(new Set(CHAT_UPDATE_ADDITIONS).size).toBe(CHAT_UPDATE_ADDITIONS.length);
    for (const id of CHAT_UPDATE_ADDITIONS) {
      expect(id).not.toMatch(/[*?]/);
      expect(PROTECTED_LOGICAL_IDS).not.toContain(id);
      expect(ADMIN_UPDATE_ADDITIONS).not.toContain(id);
      expect(ANALYTICS_UPDATE_ADDITIONS).not.toContain(id);
      expect(MARKETING_UPDATE_ADDITIONS).not.toContain(id);
    }
    const additions = CHAT_UPDATE_ADDITIONS.map((logicalId) => ({
      ResourceChange: {
        Action: "Add",
        LogicalResourceId: logicalId,
        Replacement: "False",
      },
    }));
    expect(findUnsafeChanges(additions, { mode: "update", environment: "demo" })).toEqual([]);
    expect(findUnsafeChanges(additions, { mode: "update", environment: "prod" }).map((finding) => finding.logicalId).sort()).toEqual(
      CHAT_UPDATE_ADDITIONS.filter((id) => !PRODUCTION_CHAT_ROUTE_ADDITIONS.has(id)).sort(),
    );
    expect(findUnsafeChanges(additions, { mode: "update" })).toHaveLength(CHAT_UPDATE_ADDITIONS.length);
    expect(
      findUnsafeChanges(
        [
          {
            ResourceChange: {
              Action: "Modify",
              LogicalResourceId: "ChatEmailQueue",
              Replacement: "True",
            },
          },
        ],
        { mode: "update", environment: "demo" },
      )[0]?.reasons,
    ).toContain("replacement");
  });

  it("rejects a change set that modifies the existing analytics collector", () => {
    function collector(replacement: string) {
      return [
        {
          ResourceChange: {
            Action: "Modify",
            LogicalResourceId: "AnalyticsIngestFunction",
            Replacement: replacement,
            ResourceType: "AWS::Lambda::Function",
          },
        },
      ];
    }
    for (const environment of ["demo", "platform"] as const) {
      expect(findUnsafeChanges(collector("False"), { mode: "update", environment, analyticsDeployment: "enabled" })).toEqual([]);
      for (const replacement of ["True", "Conditional"]) {
        const findings = findUnsafeChanges(collector(replacement), {
          mode: "update",
          environment,
          analyticsDeployment: "enabled",
        });
        expect(findings[0]?.reasons).toContain("analytics collector update must be a non-replacing demo or platform code change");
      }
    }
    const production = findUnsafeChanges(collector("False"), {
      mode: "update",
      environment: "prod",
      analyticsDeployment: "enabled",
    });
    expect(production[0]?.reasons).toContain("analytics collector update must be a non-replacing demo or platform code change");
    const otherFunction = findUnsafeChanges(
      [
        {
          ResourceChange: {
            Action: "Modify",
            LogicalResourceId: "AnalyticsMeasureFunction",
            Replacement: "Conditional",
            ResourceType: "AWS::Lambda::Function",
          },
        },
      ],
      { mode: "update", environment: "platform" },
    );
    expect(otherFunction[0]?.reasons).toContain("replacement");
    expect(otherFunction[0]?.reasons).not.toContain("analytics collector update must be a non-replacing demo or platform code change");
  });

  it("fails closed for a missing file, invalid JSON, a missing Changes array, and an empty array", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "occasionfun-changeset-"));
    const missing = path.join(directory, "missing.json");
    expect(() => inspectChangeSetFile(missing, "update")).toThrow(/missing/);
    expect(() => inspectChangeSetFile(directory, "update")).toThrow(/unreadable/);

    const invalid = path.join(directory, "invalid.json");
    writeFileSync(invalid, "{not json");
    expect(() => inspectChangeSetFile(invalid, "update")).toThrow(/not valid JSON/);

    expect(inspectChangeSet({ StackId: "stack" }, "update").error).toMatch(/missing the Changes array/);
    expect(inspectChangeSet({ Changes: [] }, "update").ok).toBe(false);
    expect(inspectChangeSet({ Changes: [] }, "update").error).toMatch(/empty change set/);
    expect(inspectChangeSet([], "update").ok).toBe(false);

    const empty = path.join(directory, "empty.json");
    writeFileSync(empty, JSON.stringify({ Changes: [] }));
    expect(inspectChangeSetFile(empty, "update").ok).toBe(false);

    const safe = path.join(directory, "safe.json");
    writeFileSync(
      safe,
      JSON.stringify({
        Changes: [
          {
            ResourceChange: {
              Action: "Modify",
              LogicalResourceId: "ContactFunction",
              Replacement: "False",
            },
          },
        ],
      }),
    );
    expect(inspectChangeSetFile(safe, "update").ok).toBe(true);

    const cli = spawnSync(
      process.execPath,
      ["scripts/assert-safe-change-set.mjs", "--mode", "update", "--file", missing],
      { cwd: root, encoding: "utf8" },
    );
    expect(cli.status).toBe(1);
    expect(cli.stderr).toMatch(/missing/);
    rmSync(directory, { recursive: true, force: true });
  });
});

describe("demo smoke checks", () => {
  it("accepts the demo site, preflight, and an invalid enquiry", () => {
    expect(() => assertWebsite(200)).not.toThrow();
    expect(() =>
      assertPreflight(204, {
        "access-control-allow-origin": DEMO.siteUrl,
        "access-control-allow-methods": "POST,OPTIONS",
      }),
    ).not.toThrow();
    expect(() =>
      assertInvalidEnquiry(
        400,
        JSON.stringify({ ok: false, saved: false, notification: "none" }),
      ),
    ).not.toThrow();
    expect(() => assertProtectedRoute(401)).not.toThrow();
    expect(() => assertProtectedRoute(403)).not.toThrow();
  });

  it("rejects a missing admin route", () => {
    expect(() => assertProtectedRoute(404)).toThrow(/route is missing/);
    expect(() => assertProtectedRoute(200)).toThrow(/HTTP 200/);
  });

  it("rejects a wildcard origin, an accepted enquiry, and credential markers", () => {
    expect(() => assertPreflight(204, { "access-control-allow-origin": "*" })).toThrow(
      /every origin/,
    );
    expect(() =>
      assertInvalidEnquiry(200, JSON.stringify({ ok: true, saved: true, notification: "sent" })),
    ).toThrow(/must not save/);
    expect(secretFindings("smtp password smtp-32Px2G")).toContain("smtp-secret-suffix");
    expect(() => assertNoSecrets("response", "AKIAIOSFODNN7EXAMPLE")).toThrow(
      /aws-access-key-id/,
    );
  });
});

describe("production smoke checks", () => {
  const contactRejection = JSON.stringify({
    ok: false,
    saved: false,
    notification: "none",
    message: "Please correct the highlighted fields.",
  });

  it("accepts only the safe rejection responses", () => {
    expect(() => assertProductionWebsite(200)).not.toThrow();
    expect(() => assertContactRejected(400, contactRejection)).not.toThrow();
    expect(() =>
      assertChatStartRejected(400, JSON.stringify({ ok: false, error: "invalid_visitor" })),
    ).not.toThrow();
    expect(() =>
      assertChatEnquiryRefused(404, JSON.stringify({ ok: false, error: "not_found" })),
    ).not.toThrow();
    expect(() => assertUnauthenticated(401, "Production admin route /health")).not.toThrow();
    expect(() => assertMarketingRejected(401)).not.toThrow();
    expect(() => assertNonAdminForbidden(403)).not.toThrow();
    expect(() =>
      assertCollectRejected(400, JSON.stringify({ code: "rejected", retry: false, reason: "invalid_body" })),
    ).not.toThrow();
    expect(() => assertMeasurementDisabled(204, "")).not.toThrow();
    expect(() =>
      assertMeasurementDisabled(204, JSON.stringify({ code: "disabled", retry: false })),
    ).not.toThrow();
    expect(() =>
      assertUnsubscribeRejected(404, "This unsubscribe link is not valid."),
    ).not.toThrow();
    expect(UNUSED_UNSUBSCRIBE_TOKEN).not.toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects a saved lead, a created conversation, an open admin route, and an accepted measurement", () => {
    expect(() => assertContactRejected(200, JSON.stringify({ ok: true, saved: true, notification: "sent" }))).toThrow(
      /must not save/,
    );
    expect(() => assertChatStartRejected(201, JSON.stringify({ ok: true, token: "secret-token" }))).toThrow(
      /created a conversation/,
    );
    expect(() => assertChatEnquiryRefused(200, JSON.stringify({ ok: true }))).toThrow(/must not save/);
    expect(() => assertUnauthenticated(404, "Production admin route /health")).toThrow(/missing/);
    expect(() => assertUnauthenticated(403, "Production admin route /health")).toThrow(/HTTP 401/);
    expect(() => assertNonAdminForbidden(401)).toThrow(/HTTP 401/);
    expect(() => assertCollectRejected(202, JSON.stringify({ code: "accepted" }))).toThrow(/page view/);
    expect(() => assertMeasurementDisabled(202, JSON.stringify({ code: "accepted" }))).toThrow(
      /accepted a record/,
    );
    expect(() => assertMeasurementDisabled(204, JSON.stringify({ code: "rejected" }))).toThrow(/HTTP 204/);
    expect(() => assertUnsubscribeRejected(200, "You are unsubscribed from OccasionFun marketing email.")).toThrow(
      /changed a subscription/,
    );
  });

  it("calls only non-destructive routes and leaves the non-admin check manual", async () => {
    const calls: string[] = [];
    const responses: Record<string, { status: number; body: string }> = {
      "GET https://occasionfun.co.uk": { status: 200, body: "OccasionFun" },
      "POST https://k20xd6a2pd.execute-api.eu-west-2.amazonaws.com/contact": { status: 400, body: contactRejection },
      "POST https://k20xd6a2pd.execute-api.eu-west-2.amazonaws.com/chat/start": {
        status: 400,
        body: JSON.stringify({ ok: false, error: "invalid_visitor" }),
      },
      "POST https://k20xd6a2pd.execute-api.eu-west-2.amazonaws.com/chat/complete": {
        status: 404,
        body: JSON.stringify({ ok: false, error: "not_found" }),
      },
      "GET https://prodadmin.execute-api.eu-west-2.amazonaws.com/health": { status: 401, body: "Unauthorized" },
      "GET https://prodadmin.execute-api.eu-west-2.amazonaws.com/marketing/settings": { status: 401, body: "" },
      "GET https://prodadmin.execute-api.eu-west-2.amazonaws.com/marketing/workspace": { status: 401, body: "" },
      "POST https://prodanalytics.execute-api.eu-west-2.amazonaws.com/analytics/collect": {
        status: 400,
        body: JSON.stringify({ code: "rejected", retry: false, reason: "invalid_body" }),
      },
      "POST https://prodanalytics.execute-api.eu-west-2.amazonaws.com/analytics/measure": {
        status: 204,
        body: JSON.stringify({ code: "disabled", retry: false }),
      },
      [`GET https://prodpublic.execute-api.eu-west-2.amazonaws.com/u/${UNUSED_UNSUBSCRIBE_TOKEN}`]: {
        status: 404,
        body: "This unsubscribe link is not valid.",
      },
    };
    const summary = await runProductionSmoke({
      env: {
        NODE_ENV: "test",
        ADMIN_API_BASE: "https://prodadmin.execute-api.eu-west-2.amazonaws.com",
        ANALYTICS_COLLECT_URL: "https://prodanalytics.execute-api.eu-west-2.amazonaws.com/analytics/collect",
        MARKETING_PUBLIC_API_BASE: "https://prodpublic.execute-api.eu-west-2.amazonaws.com",
      },
      fetchImpl: (async (url: string | URL, init?: { method?: string }) => {
        const method = init?.method ?? "GET";
        const key = `${method} ${String(url)}`;
        calls.push(key);
        const response = responses[key];
        if (!response) throw new Error(`Unexpected smoke request ${key}`);
        return { status: response.status, text: async () => response.body };
      }) as typeof fetch,
    });
    expect(summary.authenticatedNonAdmin).toBe("manual");
    expect(summary.adminStatuses).toEqual([401, 401, 401]);
    expect(calls.some((call) => call.includes("/marketing/settings/test-email"))).toBe(false);
    expect(calls.some((call) => call.includes("/chat/start") && call.startsWith("POST"))).toBe(true);
    expect(calls.filter((call) => call.includes(UNUSED_UNSUBSCRIBE_TOKEN))).toHaveLength(1);
  });
});

describe("GitHub Actions workflows", () => {
  const pipeline = workflow("ci-cd.yml");
  const validate = pipeline.slice(pipeline.indexOf("  validate:"), pipeline.indexOf("  deploy-demo:"));
  const demo = pipeline.slice(pipeline.indexOf("  deploy-demo:"), pipeline.indexOf("  deploy-production:"));
  const production = pipeline.slice(
    pipeline.indexOf("  deploy-production:"),
    pipeline.indexOf("  smoke-test:"),
  );
  const smoke = pipeline.slice(pipeline.indexOf("  smoke-test:"));

  it("keeps validation on pull requests and on demo and main", () => {
    expect(pipeline).toContain("pull_request:");
    expect(pipeline).toContain("branches: [main, demo]");
    expect(pipeline).toContain("branches: [demo, main, master]");
    expect(validate).toContain("npm run lint");
    expect(validate).toContain("npm run typecheck");
    expect(validate).toContain("npm run test");
    expect(validate).toContain("npm run typecheck --prefix infra/contact-api");
    expect(validate).toContain("npm test --prefix infra/contact-api");
    expect(validate).not.toContain("render-contact-template.mjs--environment");
    expect(validate).toMatch(
      /node scripts\/render-contact-template\.mjs\r?\n\s+--environment demo/,
    );
    expect(validate).toMatch(
      /node scripts\/render-contact-template\.mjs\r?\n\s+--environment prod/,
    );
    expect(validate).toContain("sam build --template template.demo.yaml");
    expect(validate).not.toContain("sam build --template template.yaml");
    expect(validate).toContain("sam validate --lint --template template.yaml");
    expect(validate).toContain("sam validate --lint --template template.demo.yaml");
    expect(validate).toContain("name: contact-demo-template");
    expect(validate).toContain("name: contact-production-template");
    expect(validate).toContain("name: contact-platform-template");
    expect(validate).toContain("sam validate --lint --template template.platform.yaml");
    expect(validate).toContain("render-platform-template.mjs");
    expect(validate).toContain("sam validate --lint --template demo-retry-permission.yaml");
    expect(validate).toContain("sam validate --lint --template prod-retry-permission.yaml");
    expect(validate).not.toContain("change-set-type IMPORT");
    expect(validate).toContain("npm run build");
    expect(validate).toContain("node-version: \"24\"");
    expect(validate).not.toContain("secrets.AWS_ACCESS_KEY_ID");
    expect(validate).not.toContain("deploy-contact-stack.sh");
  });

  it("deploys demo only after validation of that push and only to the existing resources", () => {
    const deployScript = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
    expect(pipeline).toContain("branches: [demo, main, master]");
    expect(pipeline).not.toContain("workflow_dispatch:");
    expect(pipeline).not.toContain("workflow_run:");
    expect(pipeline).not.toContain("wait-for-ci.sh");
    expect(pipeline).toContain("cancel-in-progress: false");
    expect(demo).toContain("needs: validate");
    expect(demo).toContain("github.event_name == 'push' && github.ref == 'refs/heads/demo'");
    expect(demo).toContain("ref: ${{ github.sha }}");
    expect(demo).toContain("--stack-name occasionfun-co-uk-contact");
    expect(demo).toContain("--allow-create false");
    expect(demo).toContain(DEMO.table);
    expect(demo).toContain(DEMO.contactFunction);
    expect(demo).toContain(DEMO.retryFunction);
    expect(demo).toContain(DEMO.apiId);
    expect(demo).toContain(DEMO.endpoint);
    expect(demo).toContain(originsValue(DEMO.origins));
    expect(demo).toContain("AdminDeploymentPhase: api");
    expect(demo).toContain("AnalyticsDeployment: enabled");
    expect(demo).toContain("MeasureEdge: enabled");
    expect(demo).toContain('MeasureDistributionArn: "arn:aws:cloudfront::796174527529:distribution/EACJZZGIH16X1"');
    expect(demo).not.toContain('MeasureDistributionArn: ""');
    expect(demo).not.toContain("distribution/*");
    expect(demo).not.toContain("AdminDeploymentPhase: none");
    expect(production).not.toContain("AnalyticsDeployment");
    expect(production).not.toContain("MeasureEdge");
    expect(demo).not.toContain("--no-execute");
    expect(demo).toContain(SMTP_SECRET_ARN);
    expect(demo).toContain("aws-region: eu-west-2");
    expect(demo).toContain("secrets.AWS_ACCESS_KEY_ID");
    expect(demo).toContain("secrets.AWS_SECRET_ACCESS_KEY");
    expect(demo).not.toContain("secrets.AWS_PRODUCTION_ACCESS_KEY_ID");
    expect(deployScript).toContain("--no-execute-changeset");
    expect(deployScript.indexOf("assert-safe-change-set.mjs")).toBeLessThan(
      deployScript.indexOf("execute-change-set"),
    );
    expect(deployScript).toContain("delete-change-set");
    expect(deployScript).not.toContain("delete-stack");
    expect(deployScript).toContain("classify-stack-describe.mjs");
    expect(deployScript).toContain("AWS CLI stderr:");
    expect(deployScript).toContain("exited ${describe_status}.");
    expect(deployScript).not.toContain('stack_status=""');
    expect(deployScript.indexOf("classify-stack-describe.mjs")).toBeLessThan(
      deployScript.indexOf('change_mode="create"'),
    );
    expect(deployScript).toContain("mktemp --suffix=.json");
    expect(deployScript).toContain('--file "$changes"');
    expect(deployScript).toContain("--next-token");
    expect(deployScript.indexOf("No changes to deploy")).toBeLessThan(
      deployScript.indexOf("mktemp --suffix=.json"),
    );
    expect(demo).toContain("node scripts/amplify-demo-release.mjs release");
    expect(demo.indexOf("disable-auto-build")).toBeLessThan(demo.indexOf("deploy-contact-stack.sh"));
    expect(demo.indexOf("deploy-contact-stack.sh")).toBeLessThan(
      demo.indexOf("amplify-demo-release.mjs release"),
    );
    expect(production).not.toContain("amplify-demo-release.mjs disable-auto-build");
    expect(production).toContain("update-branch");
    expect(demo).not.toContain("smoke-demo.mjs");
    expect(smoke).toContain("needs: deploy-demo");
    expect(smoke).toContain("persist-credentials: false");
    expect(smoke).toContain('GITHUB_TOKEN: ""');
    expect(smoke).toContain('GH_TOKEN: ""');
    expect(smoke).toContain("node scripts/smoke-demo.mjs");
    expect(smoke).not.toContain("AWS_ACCESS_KEY_ID");
    expect(smoke).not.toContain("AWS_SECRET_ACCESS_KEY");
    expect(pipeline).not.toContain("id-token:");
    for (const removed of ["ci.yml", "deploy-demo.yml", "deploy-production.yml", "smoke-test.yml"]) {
      expect(existsSync(path.join(root, ".github/workflows", removed))).toBe(false);
    }
  });

  it("runs demo deployment only after validation and never from a pull request", () => {
    expect(pipeline).not.toContain("workflow_dispatch:");
    expect(pipeline).not.toContain("inputs:");
    expect(pipeline).not.toContain("inputs.operation");
    expect(demo).toContain("needs: validate");
    expect(demo).toContain("github.event_name == 'push' && github.ref == 'refs/heads/demo'");
    expect(validate.indexOf("npm run test")).toBeLessThan(validate.length);
    expect(pipeline.indexOf("  validate:")).toBeLessThan(pipeline.indexOf("  deploy-demo:"));
    expect(pipeline.indexOf("  deploy-demo:")).toBeLessThan(pipeline.indexOf("  smoke-test:"));
    expect(demo).toContain("AMPLIFY_APP_ID: d2oib89bmco9su");
    expect(demo).toContain("AMPLIFY_BRANCH: demo");
    expect(demo).toContain("node scripts/amplify-demo-release.mjs disable-auto-build");
    expect(demo.indexOf("disable-auto-build")).toBeLessThan(demo.indexOf("sam build"));
    expect(smoke).toContain("if: success()");
  });

  it("cannot deploy production without the environment gate", () => {
    expect(pipeline).toContain("branches: [demo, main, master]");
    expect(production).toContain("needs: [validate]");
    expect(production).toContain("github.event_name == 'push' && github.ref == 'refs/heads/main'");
    expect(production).toContain("environment: production");
    expect(pipeline.match(/^    environment: production$/gm)).toHaveLength(1);
    expect(production).toContain("group: occasionfun-production");
    expect(production).toContain("cancel-in-progress: false");
    expect(pipeline).not.toContain("continue-on-error");
    expect(production).toContain("vars.PRODUCTION_DEPLOYMENTS_ENABLED == 'true'");
    expect(production.indexOf("required_reviewers")).toBeLessThan(
      production.indexOf("configure-aws-credentials"),
    );
    expect(production.indexOf("environment: production")).toBeLessThan(
      production.indexOf("required_reviewers"),
    );
    expect(production).toContain("GH_TOKEN: ${{ github.token }}");
    expect(production).toContain("actions: read");
    expect(production).toContain("required_reviewers");
    expect(production).toContain("GitHub refused to read the production environment");
    expect(production).toContain("The production environment does not exist.");
    expect(production).toContain("The production environment exists, but it has no required reviewer rule.");
    expect(production).toContain("aws-access-key-id: ${{ secrets.AWS_ACCESS_KEY_ID }}");
    expect(production).toContain("aws-secret-access-key: ${{ secrets.AWS_SECRET_ACCESS_KEY }}");
    expect(production).not.toContain("AWS_PRODUCTION_ACCESS_KEY_ID");
    expect(production).not.toContain("AWS_PRODUCTION_SECRET_ACCESS_KEY");
    expect(production).not.toContain("Require production AWS credentials");
    expect(production).toContain("name: contact-production-template");
    expect(production).toContain("sam build --template template.production.yaml");
    expect(production).not.toContain("sam build --template template.yaml");
    expect(production).not.toContain("render-contact-template.mjs");
    expect(production).not.toContain("template.demo.yaml");
    expect(production).not.toContain("contact-demo-template");
    expect(demo).toContain("name: contact-demo-template");
    expect(demo).toContain("sam build --template template.demo.yaml");
    expect(demo).not.toContain("render-contact-template.mjs");
    expect(demo).not.toContain("template.production.yaml");
    expect(demo).not.toContain("contact-production-template");
    expect(demo).toContain("Demo deployment package declares the retained retry permission.");
    expect(demo).not.toContain("demo-retry-permission.yaml");
    expect(demo).not.toContain("prod-retry-permission.yaml");
    expect(demo).not.toContain("change-set-type IMPORT");
    expect(production).toContain("Production deployment package declares the retained retry permission.");
    expect(production).not.toContain("prod-retry-permission.yaml");
    expect(production).not.toContain("demo-retry-permission.yaml");
    expect(production).not.toContain("change-set-type IMPORT");
    expect(production).not.toContain("occasionfun-co-uk-prod-contact-retry-permission");
    expect(production).not.toContain("occasionfun-co-uk-contact-retry-permission");
    expect(pipeline).not.toContain("import-existing-retry-permission");
    expect(pipeline).not.toContain("import-existing-prod-retry-permission");
    expect(production).toContain("--stack-name occasionfun-co-uk-prod-contact");
    expect(production).toContain("--allow-create false");
    const platformCommand = production.slice(
      production.indexOf("--stack-name occasionfun-co-uk-prod-platform"),
      production.indexOf("--stack-name occasionfun-co-uk-prod-contact"),
    );
    const contactCommand = production.slice(production.indexOf("--stack-name occasionfun-co-uk-prod-contact"));
    expect(platformCommand).toContain("--allow-create true");
    expect(contactCommand).toContain("--allow-create false");
    expect(contactCommand).not.toContain("--allow-create true");
    expect(production).toContain(`--expected-api-id ${PRODUCTION.apiId}`);
    expect(production).toContain(`--expected-endpoint ${PRODUCTION.endpoint}`);
    expect(production).toContain(PRODUCTION.contactFunction);
    expect(production).toContain(PRODUCTION.retryFunction);
    expect(production).toContain("--stack-name occasionfun-co-uk-prod-platform");
    expect(production.indexOf("npm run build --prefix infra/contact-api")).toBeLessThan(
      production.indexOf("sam build --template template.platform.yaml"),
    );
    expect(production.indexOf("sam build --template template.platform.yaml")).toBeLessThan(
      production.indexOf("sam build --template template.production.yaml"),
    );
    expect(production).toContain(PRODUCTION.table);
    expect(production).toContain(PRODUCTION.contactFunction);
    expect(production).toContain(PRODUCTION.retryFunction);
    expect(production).toContain(originsValue(PRODUCTION.origins));
    expect(production).not.toContain("amplify start-job");
    expect(production).not.toContain("amplify-demo-release.mjs disable-auto-build");
    expect(production).not.toContain("amplify-demo-release.mjs release\n");
    expect(production).toContain("production-disable-auto-build");
    expect(production).toContain("node scripts/amplify-demo-release.mjs production-release");
    expect(production).toContain("node scripts/smoke-production.mjs");
    expect(production).toContain('echo "MARKETING_PUBLIC_API_BASE=$public" >> "$GITHUB_ENV"');
    expect(production).not.toContain("needs.publish-production.outputs");
    expect(production.indexOf("production-disable-auto-build")).toBeLessThan(
      production.indexOf("--stack-name occasionfun-co-uk-prod-platform"),
    );
    expect(production.indexOf("--stack-name occasionfun-co-uk-prod-platform")).toBeLessThan(
      production.indexOf("--stack-name occasionfun-co-uk-prod-contact"),
    );
    expect(production.indexOf("--stack-name occasionfun-co-uk-prod-contact")).toBeLessThan(
      production.indexOf("update-branch"),
    );
    expect(production.indexOf("update-branch")).toBeLessThan(production.indexOf("production-release"));
    expect(production.indexOf("production-release")).toBeLessThan(production.indexOf("smoke-production.mjs"));
    expect(pipeline).not.toContain("PRODUCTION_NON_ADMIN_BEARER");
    expect(production).not.toContain("NEXT_PUBLIC_ANALYTICS_MEASURE_URL");
    expect(production).not.toContain("AGGREGATE_MEASUREMENT_ENABLED");
    expect(production).not.toContain("AggregateMeasurementEnabled");
    expect(demo).toContain(
      "NEXT_PUBLIC_ANALYTICS_MEASURE_URL: https://dvisntbgfyx21.cloudfront.net/analytics/measure",
    );
    expect(pipeline).not.toContain("AGGREGATE_MEASUREMENT_ENABLED");
    expect(pipeline).toContain("vars.PRODUCTION_DEPLOYMENTS_ENABLED == 'true'");
    expect(
      pipeline.match(
        /if: success\(\) && github.event_name == 'push' && github.ref == 'refs\/heads\/main' && vars.PRODUCTION_DEPLOYMENTS_ENABLED == 'true'/g,
      ),
    ).toHaveLength(1);
    expect(production).toContain("796174527529");
    expect(production.indexOf("production-disable-auto-build")).toBeGreaterThan(
      production.indexOf("get-caller-identity"),
    );
    const contactDeploy = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
    expect(contactDeploy).toContain("EnableTerminationProtection");
    expect(contactDeploy).not.toContain("occasionfun-prod-contact-stack-policy.json");
    expect(contactDeploy).not.toContain("update-termination-protection");
    expect(contactDeploy.indexOf("npm run build --prefix")).toBeLessThan(
      contactDeploy.indexOf("assert-lambda-bundle.mjs"),
    );
    expect(contactDeploy.indexOf("assert-lambda-bundle.mjs")).toBeLessThan(
      contactDeploy.indexOf("sam build --template"),
    );
    expect(contactDeploy.indexOf("sam build --template")).toBeLessThan(contactDeploy.indexOf("--template-file"));
    expect(contactDeploy).toContain("ensure_termination_protection");
    expect(contactDeploy).toContain("PLATFORM_TERMINATION_WAIT_SECONDS");
    expect(contactDeploy).toContain('if [ "$ENVIRONMENT" = "prod" ]; then');
    expect(contactDeploy).toContain('elif [ "$ENVIRONMENT" = "platform" ]; then');
    expect(contactDeploy).not.toContain("update-termination-protection");
    expect(contactDeploy).toContain('/*|[A-Za-z]:*) artifact="$uri"');
    expect(contactDeploy).toContain('*) artifact="$build_dir/$uri"');
    expect(contactDeploy).toContain("template.production.yaml");
    expect(contactDeploy).toContain("template.platform.yaml");
    expect(contactDeploy).toContain("SAM build did not produce");
    expect(production).not.toContain(DEMO.endpoint);
    expect(production).not.toContain(DEMO.table);
  });

  it("does not grant OIDC permissions or print credential values", () => {
    expect(pipeline).not.toContain("id-token:");
    expect(pipeline).not.toContain("--guided");
    expect(pipeline).not.toContain("echo ${{ secrets");
    expect(pipeline).not.toMatch(/AKIA[0-9A-Z]{16}/);
    expect(smoke).toContain("node scripts/smoke-demo.mjs");
    expect(smoke).toContain("persist-credentials: false");
    expect(smoke).toContain('GITHUB_TOKEN: ""');
    expect(smoke).toContain("contents: read");
  });

  it("pins third-party actions to full commit SHAs", () => {
    const pins = new Map([
      ["actions/checkout", "11d5960a326750d5838078e36cf38b85af677262"],
      ["actions/setup-node", "49933ea5288caeca8642d1e84afbd3f7d6820020"],
      ["actions/upload-artifact", "ea165f8d65b6e75b540449e92b4886f43607fa02"],
      ["actions/download-artifact", "d3f86a106a0bac45b974a628896c90dbdf5c8093"],
      ["aws-actions/configure-aws-credentials", "7474bc4690e29a8392af63c5b98e7449536d5c3a"],
      ["aws-actions/setup-sam", "f84ec7d548307efafe33230528756de3c5841a17"],
    ]);
    for (const file of [pipeline]) {
      const uses = [...file.matchAll(/uses:\s*(\S+)/g)].map((match) => match[1]);
      expect(uses.length).toBeGreaterThan(0);
      for (const use of uses) {
        const [action, sha] = use.split("@");
        expect(sha).toMatch(/^[0-9a-f]{40}$/);
        expect(pins.get(action)).toBe(sha);
        expect(file).toContain(`# v`);
      }
    }
  });

  it("keeps the Amplify demo fallback off every non-demo branch", () => {
    const amplify = readFileSync(path.join(root, "amplify.yml"), "utf8");
    expect(amplify).toContain("nvm install 24");
    expect(amplify).toContain("nvm alias default 24");
    expect(amplify).toContain("node scripts/amplify-public-env.mjs");
    const demoAdmin = {
      NEXT_PUBLIC_COGNITO_REGION: DEMO.cognitoRegion,
      NEXT_PUBLIC_COGNITO_POOL_ID: DEMO.cognitoPoolId,
      NEXT_PUBLIC_COGNITO_CLIENT_ID: DEMO.cognitoClientId,
      NEXT_PUBLIC_ADMIN_API_BASE: DEMO.adminApiBase,
    };
    expect(resolvePublicEnv("demo", {})).toEqual({
      NEXT_PUBLIC_CONTACT_ENDPOINT: DEMO.endpoint,
      NEXT_PUBLIC_SITE_URL: DEMO.siteUrl,
      NEXT_PUBLIC_ANALYTICS_COLLECT_URL: DEMO.analyticsCollectUrl,
      NEXT_PUBLIC_ANALYTICS_MEASURE_URL: DEMO.analyticsMeasureUrl,
      ...demoAdmin,
    });
    expect(
      resolvePublicEnv("demo", { NEXT_PUBLIC_CONTACT_ENDPOINT: DEMO.endpoint }),
    ).toEqual({
      NEXT_PUBLIC_CONTACT_ENDPOINT: DEMO.endpoint,
      NEXT_PUBLIC_SITE_URL: DEMO.siteUrl,
      NEXT_PUBLIC_ANALYTICS_COLLECT_URL: DEMO.analyticsCollectUrl,
      NEXT_PUBLIC_ANALYTICS_MEASURE_URL: DEMO.analyticsMeasureUrl,
      ...demoAdmin,
    });
    const productionPublic = {
      NEXT_PUBLIC_ANALYTICS_COLLECT_URL:
        "https://prodanalytics.execute-api.eu-west-2.amazonaws.com/analytics/collect",
      NEXT_PUBLIC_COGNITO_POOL_ID: "eu-west-2_ProdPool1",
      NEXT_PUBLIC_COGNITO_CLIENT_ID: "prodclientid000000000000",
      NEXT_PUBLIC_ADMIN_API_BASE: "https://prodadmin.execute-api.eu-west-2.amazonaws.com",
    };
    expect(() => resolvePublicEnv("main", {})).toThrow(/analytics collect URL/);
    expect(resolvePublicEnv("main", productionPublic)).toEqual({
      NEXT_PUBLIC_CONTACT_ENDPOINT: PRODUCTION.endpoint,
      NEXT_PUBLIC_SITE_URL: PRODUCTION.siteUrl,
      NEXT_PUBLIC_COGNITO_REGION: "eu-west-2",
      ...productionPublic,
    });
    expect(
      resolvePublicEnv("main", {
        NEXT_PUBLIC_CONTACT_ENDPOINT: PRODUCTION.endpoint,
        ...productionPublic,
      }),
    ).toEqual({
      NEXT_PUBLIC_CONTACT_ENDPOINT: PRODUCTION.endpoint,
      NEXT_PUBLIC_SITE_URL: PRODUCTION.siteUrl,
      NEXT_PUBLIC_COGNITO_REGION: "eu-west-2",
      ...productionPublic,
    });
    expect(new URL(PRODUCTION.endpoint).hostname).toBe(
      "k20xd6a2pd.execute-api.eu-west-2.amazonaws.com",
    );
    expect(resolvePublicEnv("master", productionPublic).NEXT_PUBLIC_CONTACT_ENDPOINT).toBe(
      PRODUCTION.endpoint,
    );
    expect(resolvePublicEnv("master", productionPublic).NEXT_PUBLIC_SITE_URL).toBe(PRODUCTION.siteUrl);
    expect(() => resolvePublicEnv("master", {})).toThrow(/analytics collect URL/);
    for (const branch of ["main", "master", "feature", "production", ""]) {
      expect(() =>
        resolvePublicEnv(branch, { NEXT_PUBLIC_CONTACT_ENDPOINT: DEMO.endpoint }),
      ).toThrow(/refused the demo contact API/);
    }
    expect(() =>
      resolvePublicEnv("main", {
        NEXT_PUBLIC_CONTACT_ENDPOINT: "https://other.execute-api.eu-west-2.amazonaws.com/contact",
      }),
    ).toThrow(/not the production API/);
    expect(() =>
      resolvePublicEnv("demo", { NEXT_PUBLIC_CONTACT_ENDPOINT: PRODUCTION.endpoint }),
    ).toThrow(/refused the production contact API/);
    expect(() =>
      resolvePublicEnv("main", { NEXT_PUBLIC_ADMIN_API_BASE: DEMO.adminApiBase }),
    ).toThrow(/refused the demo administration API/);
    const demoRendered = renderPublicEnv("demo", {});
    expect(demoRendered).toContain(`NEXT_PUBLIC_ADMIN_API_BASE=${DEMO.adminApiBase}`);
    expect(demoRendered).toContain(`NEXT_PUBLIC_COGNITO_POOL_ID=${DEMO.cognitoPoolId}`);
    expect(demoRendered).toContain(
      `NEXT_PUBLIC_ANALYTICS_COLLECT_URL=${DEMO.analyticsCollectUrl}`,
    );
    expect(demoRendered).toContain(`NEXT_PUBLIC_ANALYTICS_MEASURE_URL=${DEMO.analyticsMeasureUrl}`);
    expect(demoRendered).toContain("https://dvisntbgfyx21.cloudfront.net/analytics/measure");
    expect(demoRendered).not.toContain(PRODUCTION.apiId);
    expect(() =>
      resolvePublicEnv("demo", { NEXT_PUBLIC_ANALYTICS_MEASURE_URL: "https://example.test/analytics/measure" }),
    ).toThrow(/verified CloudFront measurement endpoint/);
    const rendered = renderPublicEnv("main", {
      AWS_SECRET_ACCESS_KEY: "secret-value",
      SMTP_SECRET_ARN: "arn:aws:secretsmanager:eu-west-2:796174527529:secret:smtp",
      NEXT_PUBLIC_CONTACT_ENDPOINT: PRODUCTION.endpoint,
      ...productionPublic,
    });
    expect(rendered).toContain(`NEXT_PUBLIC_CONTACT_ENDPOINT=${PRODUCTION.endpoint}`);
    expect(rendered).not.toContain("AWS_SECRET_ACCESS_KEY");
    expect(rendered).not.toContain("secret-value");
    expect(rendered).not.toContain("secretsmanager");
    expect(rendered).not.toContain(DEMO.apiId);
    expect(rendered).not.toContain("aemswyltyc");
    expect(() =>
      resolvePublicEnv("main", {
        ...productionPublic,
        NEXT_PUBLIC_ANALYTICS_COLLECT_URL: DEMO.analyticsCollectUrl,
      }),
    ).toThrow(/production analytics API/);
    expect(() =>
      resolvePublicEnv("main", {
        NEXT_PUBLIC_ANALYTICS_MEASURE_URL: "https://example.test/analytics/measure",
        ...productionPublic,
      }),
    ).toThrow(/MEASURE_URL must remain unset/);
  });
});

describe("Amplify commit matching", () => {
  const sha = "0123456789abcdef0123456789abcdef01234567";
  const other = "fedcba9876543210fedcba9876543210fedcba98";

  it("requires the full commit SHA and does not accept a prefix", () => {
    expect(isExactCommit(sha, sha)).toBe(true);
    expect(isExactCommit(sha.slice(0, 7), sha)).toBe(false);
    expect(isExactCommit(sha, sha.slice(0, 7))).toBe(false);
    expect(isExactCommit(`${sha}extra`, sha)).toBe(false);
    expect(
      selectExistingJob(
        [{ jobId: "prefix", commitId: sha.slice(0, 12), status: "RUNNING", startTime: "2" }],
        sha,
      ),
    ).toMatchObject({
      action: "wait",
      jobId: "prefix",
      reason: "unattributed-build-still-running",
    });
    expect(
      selectExistingJob(
        [{ jobId: "current", commitId: sha, status: "RUNNING", startTime: "2" }],
        sha,
      ),
    ).toMatchObject({ action: "wait", jobId: "current" });
  });

  it("treats this commit as final only when it is the latest success", () => {
    expect(
      deploymentIsFinal(
        [
          { jobId: "older", commitId: other, status: "SUCCEED", endTime: "2020-01-01T00:00:00Z" },
          { jobId: "current", commitId: sha, status: "SUCCEED", endTime: "2020-01-02T00:00:00Z" },
        ],
        sha,
      ).ok,
    ).toBe(true);
    expect(
      deploymentIsFinal(
        [
          { jobId: "current", commitId: sha, status: "SUCCEED", endTime: "2020-01-01T00:00:00Z" },
          { jobId: "newer", commitId: other, status: "SUCCEED", endTime: "2020-01-02T00:00:00Z" },
        ],
        sha,
      ).ok,
    ).toBe(false);
    expect(
      deploymentIsFinal(
        [
          { jobId: "current", commitId: sha, status: "SUCCEED", endTime: "2020-01-02T00:00:00Z" },
          { jobId: "running", commitId: other, status: "RUNNING", endTime: "" },
        ],
        sha,
      ).reason,
    ).toBe("another-commit-is-still-running");
  });
});

describe("Amplify single publisher", () => {
  const sha = "0123456789abcdef0123456789abcdef01234567";
  const other = "fedcba9876543210fedcba9876543210fedcba98";
  const idle = [
    { jobId: "old", commitId: other, status: "SUCCEED", endTime: "2020-01-01T00:00:00Z" },
  ];

  it("continues when auto-build is already disabled", () => {
    expect(
      planAutoBuildChange({ branchName: "demo", enableAutoBuild: false }, idle, sha, "demo").action,
    ).toBe("already-disabled");
    expect(verifyAutoBuildDisabled({ branchName: "demo", enableAutoBuild: false }, "demo").ok).toBe(true);
  });

  it("disables auto-build when it is enabled and no other commit is running", () => {
    expect(planAutoBuildChange({ branchName: "demo", enableAutoBuild: true }, idle, sha, "demo").action).toBe(
      "disable",
    );
    expect(planAutoBuildChange({ branchName: "main", enableAutoBuild: true }, idle, sha, "demo").action).toBe(
      "fail",
    );
  });

  it("fails auto-build verification when the setting is missing or still enabled", () => {
    expect(
      planAutoBuildChange({ branchName: "demo", enableAutoBuild: undefined }, idle, sha, "demo").reason,
    ).toBe("Amplify enableAutoBuild is unavailable.");
    expect(verifyAutoBuildDisabled({ branchName: "demo", enableAutoBuild: true }, "demo").ok).toBe(false);
    expect(verifyAutoBuildDisabled({ branchName: "main", enableAutoBuild: false }, "demo").ok).toBe(false);
  });

  it("accepts a job list that omits commit ids and never treats those jobs as this commit", () => {
    const omitted = normalizeJob({ jobId: "manual", status: "SUCCEED", endTime: "2020-01-01T00:00:00Z" });
    expect(omitted.commitId).toBe("");
    expect(inspectJobs([omitted]).ok).toBe(true);
    expect(
      readJobPage({
        jobSummaries: [{ jobId: "manual", status: "SUCCEED", endTime: "2020-01-01T00:00:00Z" }],
      }).ok,
    ).toBe(true);
    expect(inspectJobs([]).ok).toBe(true);
    expect(
      planAutoBuildChange({ branchName: "demo", enableAutoBuild: true }, [], sha, "demo").action,
    ).toBe("disable");
    expect(
      planAutoBuildChange({ branchName: "demo", enableAutoBuild: false }, [omitted], sha, "demo").action,
    ).toBe("already-disabled");
    expect(
      planAutoBuildChange({ branchName: "demo", enableAutoBuild: true }, [omitted], sha, "demo").action,
    ).toBe("disable");
    expect(
      planAutoBuildChange(
        { branchName: "demo", enableAutoBuild: true },
        [{ jobId: "manual", commitId: "", status: "RUNNING", endTime: "" }],
        sha,
        "demo",
      ),
    ).toMatchObject({ action: "wait", reason: "unattributed-build-still-running" });
    expect(
      planAutoBuildChange(
        { branchName: "demo", enableAutoBuild: true },
        [{ jobId: "prefix", commitId: sha.slice(0, 12), status: "RUNNING", endTime: "" }],
        sha,
        "demo",
      ).action,
    ).toBe("wait");
    expect(
      selectExistingJob(
        [{ jobId: "manual", commitId: "", status: "SUCCEED", endTime: "2020-01-03T00:00:00Z" }],
        sha,
      ),
    ).toMatchObject({ action: "start" });
    expect(
      deploymentIsFinal(
        [
          { jobId: "ours", commitId: sha, status: "SUCCEED", endTime: "2020-01-02T00:00:00Z" },
          { jobId: "manual", commitId: "", status: "SUCCEED", endTime: "2020-01-01T00:00:00Z" },
        ],
        sha,
      ).ok,
    ).toBe(true);
    expect(
      deploymentIsFinal(
        [
          { jobId: "ours", commitId: sha, status: "SUCCEED", endTime: "2020-01-01T00:00:00Z" },
          { jobId: "manual", commitId: "", status: "SUCCEED", endTime: "2020-01-02T00:00:00Z" },
        ],
        sha,
      ).reason,
    ).toBe("latest-successful-job-commit-is-unavailable");
    expect(
      planRelease(
        [{ jobId: "manual", commitId: "", status: "SUCCEED", endTime: "2020-01-02T00:00:00Z" }],
        sha,
      ),
    ).toMatchObject({ action: "start" });
    expect(
      planRelease(
        [{ jobId: "manual", commitId: "", status: "RUNNING", endTime: "" }],
        sha,
      ),
    ).toMatchObject({ action: "wait", reason: "unattributed-build-still-running" });
    expect(inspectJobs([{ jobId: "bad", commitId: 12, status: "SUCCEED" }]).reason).toBe(
      "Amplify job commit information is unavailable.",
    );
  });

  it("waits while an Amplify job from another commit is still running", () => {
    expect(
      planAutoBuildChange(
        { branchName: "demo", enableAutoBuild: true },
        [{ jobId: "older", commitId: other, status: "RUNNING", endTime: "" }],
        sha,
        "demo",
      ),
    ).toMatchObject({ action: "wait", reason: "older-build-still-running" });
  });

  it("fails when another commit becomes the latest deployment", () => {
    expect(planRelease(idle, sha)).toMatchObject({ action: "start" });
    expect(
      planRelease(
        [
          { jobId: "ours", commitId: sha, status: "SUCCEED", endTime: "2020-01-01T00:00:00Z" },
          { jobId: "newer", commitId: other, status: "SUCCEED", endTime: "2020-01-02T00:00:00Z" },
        ],
        sha,
      ).reason,
    ).toBe("another-commit-became-the-latest-deployment");
    expect(inspectJobs([{ jobId: "1", commitId: sha, status: "" }]).ok).toBe(false);
    expect(
      deploymentIsFinal(
        [{ jobId: "ours", commitId: sha, status: "SUCCEED", endTime: "" }],
        sha,
      ).reason,
    ).toBe("Amplify job completion time is unavailable.");
  });

  it("accepts only the exact demo and main branches for their own operations", () => {
    const branch = (branchName: string, enableAutoBuild = false, appId = "d2oib89bmco9su") => ({
      branchName,
      enableAutoBuild,
      appId,
    });
    expect(planAutoBuildChange(branch("demo", false), idle, sha, "demo").action).toBe("already-disabled");
    expect(verifyAutoBuildDisabled(branch("demo"), "demo").ok).toBe(true);
    expect(planAutoBuildChange(branch("main", false), idle, sha, "production").action).toBe("already-disabled");
    expect(verifyAutoBuildDisabled(branch("main"), "production").ok).toBe(true);
    expect(planAutoBuildChange(branch("main", true), idle, sha, "demo").reason).toBe(
      "Refusing to change an Amplify branch other than demo.",
    );
    expect(planAutoBuildChange(branch("demo", true), idle, sha, "production").reason).toBe(
      "Refusing to change an Amplify branch other than main.",
    );
    const unrelatedBranches = ["master", "demo-test", "main-test", "feature"];
    for (const branchName of unrelatedBranches) {
      expect(planAutoBuildChange(branch(branchName, true), idle, sha, "production").action).toBe("fail");
      expect(planAutoBuildChange(branch(branchName, true), idle, sha, "demo").action).toBe("fail");
      expect(assertAmplifyTarget("production", "d2oib89bmco9su", branchName).ok).toBe(false);
      expect(assertAmplifyTarget("demo", "d2oib89bmco9su", branchName).ok).toBe(false);
    }
    expect(assertAmplifyTarget("staging", "d2oib89bmco9su", "main").reason).toBe(
      "Amplify environment is not demo or production.",
    );
    expect(planAutoBuildChange(branch("main", false), idle, sha, "staging").action).toBe("fail");
    expect(assertAmplifyTarget("production", "another-app", "main").reason).toBe(
      "Amplify app id must stay the existing app.",
    );
    expect(assertAmplifyTarget("demo", "another-app", "demo").ok).toBe(false);
    expect(planAutoBuildChange(branch("demo", false, "another-app"), idle, sha, "demo").action).toBe("fail");
    expect(assertAmplifyTarget("demo", "d2oib89bmco9su", "demo").ok).toBe(true);
    expect(assertAmplifyTarget("production", "d2oib89bmco9su", "main").ok).toBe(true);
  });

  it("does not call Amplify when the release command is omitted", () => {
    const result = spawnSync(process.execPath, ["scripts/amplify-demo-release.mjs"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/disable-auto-build\|release/);
  });
});

describe("describe-stacks classification", () => {
  const stack = "occasionfun-co-uk-prod-contact";
  const missing = `An error occurred (ValidationError) when calling the DescribeStacks operation: Stack with id ${stack} does not exist`;

  it("recognises a confirmed missing stack and an existing stack", () => {
    expect(classifyDescribeStacks({ exitStatus: 254, stderr: missing, stackName: stack })).toEqual({
      result: "missing",
    });
    expect(
      classifyDescribeStacks({
        exitStatus: 254,
        stderr: `An error occurred (ValidationError) when calling the DescribeStacks operation: Stack with id arn:aws:cloudformation:eu-west-2:796174527529:stack/${stack}/1234abcd-1234-1234-1234-1234567890ab does not exist`,
        stackName: stack,
      }).result,
    ).toBe("missing");
    expect(
      classifyDescribeStacks({ exitStatus: 0, stderr: "", stackName: stack }),
    ).toEqual({ result: "exists" });
  });

  it("fails closed for access, credentials, network, throttling, and other errors", () => {
    expect(
      classifyDescribeStacks({
        exitStatus: 254,
        stderr:
          "An error occurred (AccessDenied) when calling the DescribeStacks operation: User is not authorized to perform: cloudformation:DescribeStacks",
        stackName: stack,
      }).reason,
    ).toBe("access-denied");
    expect(
      classifyDescribeStacks({
        exitStatus: 254,
        stderr:
          "An error occurred (UnrecognizedClientException) when calling the DescribeStacks operation: The security token included in the request is invalid.",
        stackName: stack,
      }).reason,
    ).toBe("invalid-credentials");
    expect(
      classifyDescribeStacks({
        exitStatus: 253,
        stderr: 'Could not connect to the endpoint URL: "https://cloudformation.eu-west-2.amazonaws.com/"',
        stackName: stack,
      }).reason,
    ).toBe("network");
    expect(
      classifyDescribeStacks({
        exitStatus: 254,
        stderr: "An error occurred (Throttling) when calling the DescribeStacks operation: Rate exceeded",
        stackName: stack,
      }).reason,
    ).toBe("throttling");
    expect(
      classifyDescribeStacks({
        exitStatus: 254,
        stderr:
          "An error occurred (ValidationError) when calling the DescribeStacks operation: 1 validation error detected",
        stackName: stack,
      }).reason,
    ).toBe("unexpected");
    expect(
      classifyDescribeStacks({
        exitStatus: 254,
        stderr: `Stack ${stack} does not exist`,
        stackName: stack,
      }).reason,
    ).toBe("unexpected");
    const denied =
      "An error occurred (AccessDenied) when calling the DescribeStacks operation: User: arn:aws:iam::796174527529:user/occasionfun-github-deploy is not authorized to perform: cloudformation:DescribeStacks on resource: arn:aws:cloudformation:eu-west-2:796174527529:stack/occasionfun-co-uk-prod-contact/* with an explicit deny in an identity-based policy: arn:aws:iam::796174527529:policy/OccasionFunGitHubDemoDeploymentPolicy";
    expect(
      classifyDescribeStacks({
        exitStatus: 254,
        stderr: `aws: [ERROR]: ${denied}\n\nAdditional error details:\nType: User`,
        stackName: stack,
      }).reason,
    ).toBe("access-denied");
    expect(
      classifyDescribeStacks({
        exitStatus: 254,
        stderr: `aws: [ERROR]: ${missing}`,
        stackName: stack,
      }).result,
    ).toBe("missing");
    expect(
      classifyDescribeStacks({
        exitStatus: 254,
        stderr:
          "aws: [ERROR]: An error occurred (ValidationError) when calling the DescribeStacks operation: 1 validation error detected",
        stackName: stack,
      }).reason,
    ).toBe("unexpected");
  });
});

describe("deployment script configuration check", () => {
  it("accepts the demo parameter file without calling AWS", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "occasionfun-deploy-"));
    const parameters = path.join(directory, "parameters.yaml");
    writeFileSync(
      parameters,
      [
        "Environment: demo",
        `SmtpSecretArn: ${SMTP_SECRET_ARN}`,
        `AllowedOrigins: "${originsValue(DEMO.origins)}"`,
        "AdminDeploymentPhase: api",
        "AnalyticsDeployment: enabled",
        'AggregateMeasurementEnabled: "true"',
        "MeasureTrustedApiId: djte2mdcw9",
        "",
      ].join("\n"),
    );
    const bash =
      process.platform === "win32" ? "C:\\Program Files\\Git\\bin\\bash.exe" : "bash";
    const result = spawnSync(
      bash,
      [
        "scripts/deploy-contact-stack.sh",
        "--check-only",
        "--environment",
        "demo",
        "--stack-name",
        DEMO.stackName,
        "--parameters-file",
        parameters,
        "--allow-create",
        "false",
        "--expected-table",
        DEMO.table,
        "--expected-contact-function",
        DEMO.contactFunction,
        "--expected-retry-function",
        DEMO.retryFunction,
        "--expected-contact-log-group",
        DEMO.contactLogGroup,
        "--expected-retry-log-group",
        DEMO.retryLogGroup,
        "--expected-api-id",
        DEMO.apiId,
        "--expected-endpoint",
        DEMO.endpoint,
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          MSYS_NO_PATHCONV: "1",
          MSYS2_ARG_CONV_EXCL: "*",
        },
      },
    );
    rmSync(directory, { recursive: true, force: true });
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(result.stdout).toContain("No change set was created.");
  });
});

const DEMO_CLOUDFORMATION_ROLE_ARN =
  "arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo";
const PRODUCTION_CLOUDFORMATION_ROLE_ARN =
  "arn:aws:iam::796174527529:role/occasionfun-cloudformation-production";

function runConfigCheck(
  environment: "demo" | "prod",
  extraArgs: string[] = [],
): { status: number | null; stdout: string; stderr: string } {
  const target = environment === "demo" ? DEMO : PRODUCTION;
  const directory = mkdtempSync(path.join(tmpdir(), "occasionfun-deploy-"));
  const parameters = path.join(directory, "parameters.yaml");
  writeFileSync(
    parameters,
    [
      `Environment: ${target.environment}`,
      `SmtpSecretArn: ${SMTP_SECRET_ARN}`,
      `AllowedOrigins: "${originsValue(target.origins)}"`,
      ...(environment === "demo"
        ? [
            "AdminDeploymentPhase: api",
            "AnalyticsDeployment: enabled",
            'AggregateMeasurementEnabled: "true"',
            "MeasureTrustedApiId: djte2mdcw9",
          ]
        : []),
      "",
    ].join("\n"),
  );
  const bash =
    process.platform === "win32" ? "C:\\Program Files\\Git\\bin\\bash.exe" : "bash";
  const args = [
    "scripts/deploy-contact-stack.sh",
    "--check-only",
    "--environment",
    environment,
    "--stack-name",
    target.stackName,
    "--parameters-file",
    parameters,
    "--allow-create",
    String(target.allowCreate),
    "--expected-table",
    target.table,
    "--expected-contact-function",
    target.contactFunction,
    "--expected-retry-function",
    target.retryFunction,
    "--expected-contact-log-group",
    target.contactLogGroup,
    "--expected-retry-log-group",
    target.retryLogGroup,
    ...extraArgs,
  ];
  args.push("--expected-api-id", target.apiId, "--expected-endpoint", target.endpoint);
  const result = spawnSync(bash, args, {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      MSYS_NO_PATHCONV: "1",
      MSYS2_ARG_CONV_EXCL: "*",
    },
  });
  rmSync(directory, { recursive: true, force: true });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

describe("CloudFormation execution role", () => {
  const deployScript = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
  const samDeploy = deployScript.slice(
    deployScript.indexOf("sam_args=("),
    deployScript.indexOf('deploy_status="${PIPESTATUS[0]}"'),
  );

  it("passes the demo execution role to every demo SAM change set", () => {
    expect(DEMO.stackName).toBe("occasionfun-co-uk-contact");
    expect(DEMO.apiId).toBe("0e6zpkvbkj");
    expect(DEMO.table).toBe("occasionfun-co-uk-leads");
    expect(DEMO.endpoint).toBe(
      "https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact",
    );
    expect(deployScript).toContain(
      `DEMO_CLOUDFORMATION_ROLE_ARN="${DEMO_CLOUDFORMATION_ROLE_ARN}"`,
    );
    expect(samDeploy).toContain('--stack-name "$STACK_NAME"');
    expect(samDeploy).toContain('if [ "$ENVIRONMENT" = "demo" ]; then');
    expect(samDeploy).toContain('--role-arn "$DEMO_CLOUDFORMATION_ROLE_ARN"');
    expect(samDeploy.indexOf('if [ "$ENVIRONMENT" = "demo" ]; then')).toBeLessThan(
      samDeploy.indexOf('--role-arn "$DEMO_CLOUDFORMATION_ROLE_ARN"'),
    );
    expect(workflow("ci-cd.yml")).toContain("--stack-name occasionfun-co-uk-contact");
    expect(workflow("ci-cd.yml")).toContain(DEMO.apiId);
    expect(workflow("ci-cd.yml")).toContain(DEMO.table);
    expect(workflow("ci-cd.yml")).toContain(SMTP_SECRET_ARN);

    const omitted = runConfigCheck("demo");
    expect(omitted.status, omitted.stderr || omitted.stdout).toBe(0);
    expect(omitted.stdout).toContain(
      `Demo change sets use CloudFormation role ${DEMO_CLOUDFORMATION_ROLE_ARN}.`,
    );
    expect(omitted.stdout).toContain("No change set was created.");

    const explicit = runConfigCheck("demo", ["--role-arn", DEMO_CLOUDFORMATION_ROLE_ARN]);
    expect(explicit.status, explicit.stderr || explicit.stdout).toBe(0);
    expect(explicit.stdout).toContain(DEMO_CLOUDFORMATION_ROLE_ARN);
    expect(explicit.stdout).toContain("No change set was created.");
  });

  it("rejects a different CloudFormation role before calling AWS", () => {
    const result = runConfigCheck("demo", [
      "--role-arn",
      "arn:aws:iam::796174527529:role/occasionfun-cloudformation-other",
    ]);
    expect(result.status).toBe(1);
    expect(`${result.stdout}\n${result.stderr}`).toMatch(
      /rejected a different CloudFormation execution role/,
    );
    expect(`${result.stdout}\n${result.stderr}`).toContain(DEMO_CLOUDFORMATION_ROLE_ARN);
    expect(result.stdout).not.toContain("No change set was created.");
    expect(result.stdout).not.toContain("get-caller-identity");
  });

  it("keeps the demo stack name and the existing change-set checks", () => {
    expect(DEMO.stackName).toBe("occasionfun-co-uk-contact");
    expect(deployScript).toContain('--stack-name "$STACK_NAME"');
    expect(deployScript).not.toContain("delete-stack");
    expect(deployScript.indexOf("assert-safe-change-set.mjs")).toBeLessThan(
      deployScript.indexOf("execute-change-set"),
    );
    expect(deployScript.indexOf("Change set passed the safety check and was not executed.")).toBeLessThan(
      deployScript.indexOf("aws cloudformation execute-change-set"),
    );
    const unsafe = findUnsafeChanges(
      [
        {
          ResourceChange: {
            Action: "Add",
            LogicalResourceId: "ContactFunction",
            Replacement: "False",
          },
        },
        {
          ResourceChange: {
            Action: "Remove",
            LogicalResourceId: "LeadsTable",
            Replacement: "False",
          },
        },
        {
          ResourceChange: {
            Action: "Modify",
            LogicalResourceId: "ContactHttpApi",
            Replacement: "True",
          },
        },
      ],
      { mode: "update" },
    );
    expect(unsafe.map((finding) => finding.logicalId)).toEqual([
      "ContactFunction",
      "LeadsTable",
      "ContactHttpApi",
    ]);
    expect(
      findUnsafeChanges(
        [
          {
            ResourceChange: {
              Action: "Modify",
              LogicalResourceId: "ContactFunction",
              Replacement: "False",
            },
          },
        ],
        { mode: "update" },
      ),
    ).toEqual([]);
  });

  it("does not let production use the demo execution role", () => {
    const productionJob = workflow("ci-cd.yml");
    const productionSlice = productionJob.slice(
      productionJob.indexOf("  deploy-production:"),
      productionJob.indexOf("  smoke-test:"),
    );
    expect(productionSlice).not.toContain("occasionfun-cloudformation-demo");
    expect(productionSlice).not.toContain("AdminDeploymentPhase");
    expect(productionSlice).toContain(
      `--role-arn ${PRODUCTION_CLOUDFORMATION_ROLE_ARN}`,
    );
    expect(productionSlice).toContain("secrets.AWS_ACCESS_KEY_ID");
    expect(productionSlice).toContain("secrets.AWS_SECRET_ACCESS_KEY");
    expect(productionSlice).toContain("--stack-name occasionfun-co-uk-prod-contact");
    expect(samDeploy).toContain('--role-arn "$PRODUCTION_CLOUDFORMATION_ROLE_ARN"');
    expect(samDeploy).not.toContain('--role-arn "$ROLE_ARN"');
    const result = runConfigCheck("prod", ["--role-arn", DEMO_CLOUDFORMATION_ROLE_ARN]);
    expect(result.status).toBe(1);
    expect(`${result.stdout}\n${result.stderr}`).toMatch(
      /Production cannot use the demo CloudFormation execution role/,
    );
    expect(result.stdout).not.toContain("Demo change sets use CloudFormation role");
    expect(result.stdout).not.toContain("No change set was created.");

    const otherRole = runConfigCheck("prod", [
      "--role-arn",
      "arn:aws:iam::796174527529:role/occasionfun-cloudformation-other",
    ]);
    expect(otherRole.status).toBe(1);
    expect(`${otherRole.stdout}\n${otherRole.stderr}`).toMatch(
      /Production deployment rejected a different CloudFormation execution role/,
    );
    expect(otherRole.stdout).not.toContain("No change set was created.");

    const withoutRole = runConfigCheck("prod");
    expect(withoutRole.status, withoutRole.stderr || withoutRole.stdout).toBe(0);
    expect(withoutRole.stdout).toContain(
      `Production change sets use CloudFormation role ${PRODUCTION_CLOUDFORMATION_ROLE_ARN}.`,
    );
    expect(withoutRole.stdout).not.toContain(DEMO_CLOUDFORMATION_ROLE_ARN);
    expect(withoutRole.stdout).toContain("No change set was created.");

    const explicit = runConfigCheck("prod", ["--role-arn", PRODUCTION_CLOUDFORMATION_ROLE_ARN]);
    expect(explicit.status, explicit.stderr || explicit.stdout).toBe(0);
    expect(explicit.stdout).toContain(PRODUCTION_CLOUDFORMATION_ROLE_ARN);
    expect(explicit.stdout).toContain("No change set was created.");
  });
});

describe("deploy script stable stack statuses", () => {
  const deployScript = readFileSync(path.join(root, "scripts/deploy-contact-stack.sh"), "utf8");
  const statusCase = deployScript.match(
    /case "\$stack_status" in\r?\n\s+(CREATE_COMPLETE\|UPDATE_COMPLETE\|UPDATE_ROLLBACK_COMPLETE\|IMPORT_COMPLETE)\)\r?\n\s+require_identity\r?\n\s+if \[ "\$ENVIRONMENT" = "prod" \]; then\r?\n\s+require_termination_protection\r?\n\s+elif \[ "\$ENVIRONMENT" = "platform" \]; then\r?\n\s+ensure_platform_update_is_ready\r?\n\s+fi\r?\n\s+change_mode="update"\r?\n\s+;;\r?\n\s+\*\)\r?\n\s+echo "Stack \$\{STACK_NAME\} is \$\{stack_status:-unavailable\}\. Refusing to create a change set\."\r?\n\s+exit 1/,
  );

  function decision(status: string): "update" | "refuse" {
    expect(statusCase).not.toBeNull();
    const accepted = statusCase?.[1].split("|") ?? [];
    return accepted.includes(status) ? "update" : "refuse";
  }

  it("accepts a completed import and the existing stable statuses", () => {
    expect(decision("IMPORT_COMPLETE")).toBe("update");
    expect(decision("CREATE_COMPLETE")).toBe("update");
    expect(decision("UPDATE_COMPLETE")).toBe("update");
    expect(decision("UPDATE_ROLLBACK_COMPLETE")).toBe("update");
  });

  it("rejects in-progress, rollback, and unexpected statuses", () => {
    for (const status of [
      "UPDATE_IN_PROGRESS",
      "UPDATE_ROLLBACK_IN_PROGRESS",
      "ROLLBACK_IN_PROGRESS",
      "IMPORT_IN_PROGRESS",
      "IMPORT_ROLLBACK_IN_PROGRESS",
      "IMPORT_ROLLBACK_COMPLETE",
      "UPDATE_FAILED",
      "ROLLBACK_COMPLETE",
      "DELETE_IN_PROGRESS",
      "",
    ]) {
      expect(decision(status)).toBe("refuse");
    }
  });

  it("fails safely when the stack is missing or its existence is unknown", () => {
    expect(deployScript).toContain('if [ "$ALLOW_CREATE" != "true" ]; then');
    expect(deployScript).toContain('echo "Stack ${STACK_NAME} does not exist. Refusing to create it."');
    expect(deployScript).toContain("exit 1");
    expect(deployScript).toContain(
      'echo "Could not determine whether stack ${STACK_NAME} exists. No change set was created."',
    );
    expect(deployScript.indexOf('change_mode="update"')).toBeLessThan(
      deployScript.indexOf('change_mode="create"'),
    );
  });
});
