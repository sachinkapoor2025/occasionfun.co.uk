import { readFileSync, writeFileSync } from "node:fs";
import { SMTP_SECRET_ARN } from "./deployment-targets.mjs";

const REGIONS = [
  ["BEGIN DEMO CHAT RESOURCES", "END DEMO CHAT RESOURCES"],
  ["BEGIN DEMO ADMIN RESOURCES", "END DEMO ADMIN RESOURCES"],
  ["BEGIN DEMO ANALYTICS RESOURCES", "END DEMO ANALYTICS RESOURCES"],
  ["BEGIN DEMO MARKETING RESOURCES", "END DEMO MARKETING RESOURCES"],
];

const NAME_REPLACEMENTS = [
  ["occasionfun-co-uk-demo-marketing-send-dlq", "occasionfun-co-uk-prod-marketing-send-dlq"],
  ["occasionfun-co-uk-chat-email-dlq", "occasionfun-co-uk-prod-chat-email-dlq"],
  ["occasionfun-co-uk-chat-email", "occasionfun-co-uk-prod-chat-email"],
  ["occasionfun-co-uk-chat-dispatch", "occasionfun-co-uk-prod-chat-dispatch"],
  ["occasionfun-co-uk-chat-idle", "occasionfun-co-uk-prod-chat-idle"],
  ["occasionfun-co-uk-demo-", "occasionfun-co-uk-prod-"],
];

function lineEnding(template) {
  return template.includes("\r\n") ? "\r\n" : "\n";
}

function extractRegion(template, beginLabel, endLabel) {
  const begin = template.indexOf(`# ${beginLabel}`);
  const end = template.indexOf(`# ${endLabel}`);
  if (begin === -1 || end === -1 || end <= begin) {
    throw new Error(`Platform template could not find ${beginLabel}.`);
  }
  const marker = template.indexOf("\n", begin);
  return template.slice(marker + 1, end);
}

/**
 * Cognito resources copied from demo use DeletionPolicy Delete so a failed
 * first creation can roll them back. Production keeps that rollback behaviour
 * until the stack exists, then protects the pool.
 *
 * DeletionPolicy RetainExceptOnCreate deletes these resources when the stack
 * operation that created them rolls back. After that operation succeeds,
 * stack deletion and removal from the template retain them.
 * UpdateReplacePolicy stays Retain, which preserves a pool that a later update
 * replaces. DeletionProtection stays INACTIVE for CognitoLifecycle=initial so
 * Cognito accepts the creation rollback. The deploy script uses initial only
 * while the platform stack is missing. Every update uses established, which
 * sets DeletionProtection ACTIVE and does not turn it off again.
 */
function applyCognitoLifecycle(body) {
  return body.replaceAll(
    "    DeletionPolicy: Delete",
    "    DeletionPolicy: RetainExceptOnCreate",
  ).replaceAll(
    "DeletionProtection: !If [IsAdminApiPhase, ACTIVE, INACTIVE]",
    "DeletionProtection: !If [CognitoEstablished, ACTIVE, INACTIVE]",
  );
}

const PLATFORM_DATA_TABLES = [
  "MarketingCampaignTable",
  "TrafficStatsTable",
  "MarketingSettingsTable",
  "VisitorsTable",
  "MarketingDirectoryTable",
  "MarketingRateLimitTable",
  "PageViewsTable",
  "MarketingCredentialTable",
];

/**
 * DynamoDB rejects DeleteTable while DeletionProtectionEnabled is true, so
 * RetainExceptOnCreate cannot remove a table during the first-create rollback
 * unless protection is off. CognitoLifecycle=initial leaves it off. The same
 * established update that protects Cognito then sets it true. An established
 * update never selects false. UpdateReplacePolicy stays Retain.
 */
function applyTableLifecycle(body) {
  let next = body;
  for (const logicalId of PLATFORM_DATA_TABLES) {
    const marker = `  ${logicalId}:`;
    const start = next.indexOf(marker);
    if (start === -1) throw new Error(`Platform template is missing ${logicalId}.`);
    const boundary = next.slice(start + marker.length).search(/\n {2}[A-Za-z]/);
    const end = boundary === -1 ? next.length : start + marker.length + boundary;
    const block = next.slice(start, end);
    if (!block.includes("Type: AWS::DynamoDB::Table") || !block.includes("    DeletionPolicy: Retain")) {
      throw new Error(`${logicalId} is not a retained DynamoDB table.`);
    }
    const updated = block.replace("    DeletionPolicy: Retain", "    DeletionPolicy: RetainExceptOnCreate");
    next = `${next.slice(0, start)}${updated}${next.slice(end)}`;
  }
  return next.replaceAll(
    "BillingMode: PAY_PER_REQUEST",
    "BillingMode: PAY_PER_REQUEST\n      DeletionProtectionEnabled: !If [CognitoEstablished, true, false]",
  );
}

/**
 * Production platform resources copied from the demo regions.
 * The leads table is a parameter, not a resource. Measurement stays off.
 */
export function renderPlatformTemplate(template) {
  const ending = lineEnding(template);
  let body = REGIONS.map(([begin, end]) => extractRegion(template, begin, end)).join("");
  body = body.replace(/^    Condition: .+(?:\r?\n)/gm, "");
  body = applyTableLifecycle(applyCognitoLifecycle(body));
  body = body.replaceAll('NOTIFICATION_SUBJECT_PREFIX: "[DEMO]"', 'NOTIFICATION_SUBJECT_PREFIX: "[PROD]"');
  body = body.replaceAll("!GetAtt LeadsTable.Arn", "!Ref LeadsTableArn");
  body = body.replaceAll("${LeadsTable.Arn}", "${LeadsTableArn}");
  body = body.replaceAll(/!Ref LeadsTable(?!Arn|Name)/g, "!Ref LeadsTableName");
  body = body.replace(
    `        AllowOrigins:${ending}          - https://demo.d2oib89bmco9su.amplifyapp.com${ending}          - https://d2oib89bmco9su.amplifyapp.com${ending}`,
    `        AllowOrigins:${ending}          - https://occasionfun.co.uk${ending}          - https://www.occasionfun.co.uk${ending}`,
  );
  body = body.replaceAll("          - https://demo.d2oib89bmco9su.amplifyapp.com\n", "");
  body = body.replaceAll("          - https://d2oib89bmco9su.amplifyapp.com\n", "");
  body = body.replaceAll("          - https://demo.d2oib89bmco9su.amplifyapp.com\r\n", "");
  body = body.replaceAll("          - https://d2oib89bmco9su.amplifyapp.com\r\n", "");
  for (const [from, to] of NAME_REPLACEMENTS) body = body.replaceAll(from, to);
  body = body.replaceAll(
    "AGGREGATE_MEASUREMENT_ENABLED: !Ref AggregateMeasurementEnabled",
    'AGGREGATE_MEASUREMENT_ENABLED: "false"',
  );
  body = body.replaceAll(
    "MEASURE_TRUSTED_API_ID: !Ref MeasureTrustedApiId",
    'MEASURE_TRUSTED_API_ID: ""',
  );

  const rendered = `AWSTemplateFormatVersion: "2010-09-09"
Transform: AWS::Serverless-2016-10-31
Description: >
  OccasionFun production platform. Cognito, admin, analytics, marketing and
  chatbot workers. This stack does not own the leads table. Registration does
  not grant the admin group. Add the first admin from the Cognito console
  after the pool exists. Country measurement stays disabled.

Rules:
  LondonOnly:
    Assertions:
      - Assert: !Equals [!Ref "AWS::Region", "eu-west-2"]
        AssertDescription: Deploy this stack only in eu-west-2 (London).

Parameters:
  Environment:
    Type: String
    Default: prod
    AllowedValues:
      - prod
  LeadsTableName:
    Type: String
    Default: occasionfun-co-uk-prod-leads
    AllowedPattern: "^occasionfun-co-uk-prod-leads$"
  LeadsTableArn:
    Type: String
    AllowedPattern: "^arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-prod-leads$"
  SmtpSecretArn:
    Type: String
    Default: ${SMTP_SECRET_ARN}
    AllowedPattern: "^arn:aws:secretsmanager:eu-west-2:796174527529:secret:occasionfun-co-uk/contact/smtp-.+$"
    Description: Existing production contact SMTP secret. This stack does not create a secret.
  CognitoLifecycle:
    Type: String
    Default: established
    AllowedValues:
      - initial
      - established
    Description: >
      initial is only for the first creation of a missing platform stack.
      established keeps Cognito deletion protection active for every update.

Conditions:
  CognitoEstablished: !Equals [!Ref CognitoLifecycle, established]

Globals:
  Function:
    Runtime: nodejs24.x
    Architectures:
      - arm64
    Timeout: 30
    MemorySize: 256

Resources:
${body}
Outputs:
  UserPoolId:
    Value: !Ref AdminUserPool
  UserPoolClientId:
    Value: !Ref AdminUserPoolClient
  AdminApiBaseUrl:
    Value: !Sub https://\${AdminHttpApi}.execute-api.\${AWS::Region}.amazonaws.com
  AnalyticsCollectUrl:
    Value: !Sub https://\${AnalyticsHttpApi}.execute-api.\${AWS::Region}.amazonaws.com/analytics/collect
  ChatEmailQueueUrl:
    Value: !Ref ChatEmailQueue
  MarketingPublicApiUrl:
    Value: !GetAtt MarketingPublicHttpApi.ApiEndpoint
`;
  assertPlatformTemplate(rendered);
  return rendered;
}

export function assertPlatformTemplate(template) {
  const errors = [];
  const required = [
    "FunctionName: occasionfun-co-uk-prod-chat-idle",
    "FunctionName: occasionfun-co-uk-prod-chat-dispatch",
    "FunctionName: occasionfun-co-uk-prod-chat-email",
    "QueueName: occasionfun-co-uk-prod-chat-email",
    "UserPoolName: occasionfun-co-uk-prod-users",
    "ClientName: occasionfun-co-uk-prod-admin-web",
    "GroupName: admin",
    "FunctionName: occasionfun-co-uk-prod-admin-api",
    "FunctionName: occasionfun-co-uk-prod-analytics-ingest",
    "FunctionName: occasionfun-co-uk-prod-analytics-measure",
    'AGGREGATE_MEASUREMENT_ENABLED: "false"',
    'MEASURE_TRUSTED_API_ID: ""',
    "TableName: occasionfun-co-uk-prod-visitors",
    "TableName: occasionfun-co-uk-prod-page-views",
    "TableName: occasionfun-co-uk-prod-traffic-stats",
    "TableName: occasionfun-co-uk-prod-marketing-settings",
    "TableName: occasionfun-co-uk-prod-marketing-credentials",
    "DeletionProtection: !If [CognitoEstablished, ACTIVE, INACTIVE]",
    "DeletionProtectionEnabled: !If [CognitoEstablished, true, false]",
    "DeletionPolicy: RetainExceptOnCreate",
    "UpdateReplacePolicy: Retain",
    "CognitoLifecycle:",
    "AllowAdminCreateUserOnly: false",
    "SMTP_SECRET_ARN: !Ref SmtpSecretArn",
    "!Ref LeadsTableName",
    "!Ref LeadsTableArn",
    "https://occasionfun.co.uk",
    "https://www.occasionfun.co.uk",
  ];
  for (const token of required) {
    if (!template.includes(token)) errors.push(`Platform template is missing ${token}.`);
  }
  const forbidden = [
    "occasionfun-co-uk-demo-",
    "occasionfun-co-uk-chat-idle",
    "occasionfun-co-uk-chat-email",
    "occasionfun-co-uk-leads",
    "eu-west-2_Pw5MnHIuu",
    "2coqaaar11pbtkrmqb7geprem9",
    "0e6zpkvbkj",
    "0yjlr5feea",
    "aemswyltyc",
    "ccye2r23v3",
    "demo.d2oib89bmco9su",
    "d2oib89bmco9su.amplifyapp.com",
    "BEGIN DEMO",
    "LeadsTable:",
    'AGGREGATE_MEASUREMENT_ENABLED: "true"',
    "DeletionPolicy: Delete",
    "DeletionProtectionEnabled: true",
    "Condition: Deploy",
    'NOTIFICATION_SUBJECT_PREFIX: "[DEMO]"',
  ];
  for (const token of forbidden) {
    if (template.includes(token)) errors.push(`Platform template contains ${token}.`);
  }
  if ((template.match(/AGGREGATE_MEASUREMENT_ENABLED:/g) ?? []).length !== 1) {
    errors.push("Platform template must set aggregate measurement exactly once.");
  }
  if ((template.match(/DeletionProtectionEnabled: !If \[CognitoEstablished, true, false\]/g) ?? []).length !== 8) {
    errors.push("Platform template must set conditional deletion protection on all eight tables.");
  }
  if (errors.length > 0) throw new Error(errors.join("\n"));
}

function readOption(argv, name) {
  const index = argv.indexOf(name);
  const value = index === -1 ? "" : argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`Pass ${name}.`);
  return value;
}

const invokedDirectly = process.argv[1]?.endsWith("render-platform-template.mjs");
if (invokedDirectly) {
  const output = readOption(process.argv, "--output");
  const source = new URL("../infra/contact-api/template.yaml", import.meta.url);
  writeFileSync(output, renderPlatformTemplate(readFileSync(source, "utf8")));
}
