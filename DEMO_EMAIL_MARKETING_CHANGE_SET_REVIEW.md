# OccasionFun email marketing — demo change set review

The demo change set was created and was not executed. It also proposes analytics activity resources that are outside Email Marketing Phase 1.

**Verdict: NOT READY**

## Commands executed

Account check:

`aws sts get-caller-identity`

Existing change sets:

`aws cloudformation list-change-sets --stack-name occasionfun-co-uk-contact --region eu-west-2`

Local package, matching the demo pipeline:

`node scripts/render-contact-template.mjs --environment demo --output infra/contact-api/template.demo.yaml`

`sam build --template template.demo.yaml` in `infra/contact-api`

Change set creation, through the Windows runner, which always passes `--no-execute-changeset` and does not call `execute-change-set`:

`node scripts/deploy-contact-stack-windows.mjs --environment demo --stack-name occasionfun-co-uk-contact --parameters-file <temp CI parameters> --allow-create false --expected-table occasionfun-co-uk-leads --expected-contact-function occasionfun-co-uk-contact --expected-retry-function occasionfun-co-uk-contact-retry --expected-contact-log-group /aws/lambda/occasionfun-co-uk-contact --expected-retry-log-group /aws/lambda/occasionfun-co-uk-contact-retry --expected-api-id 0e6zpkvbkj --expected-endpoint https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact --expected-report-sha256 21b6c9f8d10b385db8c5dccc6af03488e0897164bf3b84c4b87c118ef0bb868a --no-execute`

Follow-up reads:

`aws cloudformation describe-change-set` for the new change set

`aws cloudformation describe-stacks --stack-name occasionfun-co-uk-contact --region eu-west-2`

`aws cloudformation execute-change-set` was not run. No production stack command was run.

## Deployment inputs

Taken from `.github/workflows/ci-cd.yml` job `deploy-demo` and `scripts/deploy-contact-stack-windows.mjs`.

| Input | Value |
| --- | --- |
| Account | `796174527529` |
| Region | `eu-west-2` |
| Stack | `occasionfun-co-uk-contact` |
| Execution role | `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo` |
| Template | `infra/contact-api/template.demo.yaml`, then `infra/contact-api/.aws-sam/build/template.yaml` |
| Capabilities | `CAPABILITY_IAM`, `CAPABILITY_NAMED_IAM`, `CAPABILITY_AUTO_EXPAND` |
| Artifact prefix | `demo` |
| Artifact bucket | `aws-sam-cli-managed-default-samclisourcebucket-pjopzssdwf27` |
| Create stack | false |
| Parameters | `Environment=demo`, existing contact SMTP secret ARN, the four demo origins, `AdminDeploymentPhase=api`, `AnalyticsDeployment=enabled` |

`demo-api-parameters.yaml` was not used. It omits `AnalyticsDeployment`, which the demo config check requires.

The on-disk `template.demo.yaml` did not contain the marketing resources before this run. It was re-rendered from the current `template.yaml` and rebuilt. Both generated files are gitignored. Application source and IAM policies were not edited.

The built package contains `AdminApiFunction/handler.js` and `MarketingMailFunction/mail.js`. The built handlers are `handler.api` and `mail.handler`. Marketing physical names are the demo names. The built template has no production table, function, or role assignment. Comments in the template still mention the production stack name as documentation.

Caller for this session: assumed role `AWSReservedSSO_AdministratorAccess_34a9613e80846402`.

## Earlier change set

One older change set was already on the demo stack: `samcli-deploy1795784104`, created `2026-11-27T12:55:05Z`, status `FAILED`, execution `UNAVAILABLE`, reason `No updates are to be performed.` That set is not this review. A new set was created.

## Change set metadata

| Field | Value |
| --- | --- |
| Name | `samcli-deploy1795862325` |
| ARN | `arn:aws:cloudformation:eu-west-2:796174527529:changeSet/samcli-deploy1795862325/ceaeb798-5e46-4eb7-a022-3ea05d7cff0c` |
| Stack | `occasionfun-co-uk-contact` |
| Stack id | `arn:aws:cloudformation:eu-west-2:796174527529:stack/occasionfun-co-uk-contact/503c4400-dd13-11f1-9a2f-021120e74c97` |
| Change set status | `CREATE_COMPLETE` |
| Execution status | `AVAILABLE` |
| Created | `2026-11-28T10:38:47Z` |
| Changes | 23 |
| Stack status after creation | `UPDATE_COMPLETE` |
| Stack last updated | `2026-11-27T09:42:38Z` |

The change set is executable. It has changes. It has not been executed. The stack's last update is earlier than the change set.

## Resource changes

No resource is `Remove`. No `Replacement` is `True` or `Conditional`. Every modify has `RequiresRecreation: Never`.

### Add

| Logical ID | Type |
| --- | --- |
| `MarketingSettingsTable` | `AWS::DynamoDB::Table` |
| `MarketingCredentialTable` | `AWS::DynamoDB::Table` |
| `MarketingRateLimitTable` | `AWS::DynamoDB::Table` |
| `MarketingMailLogGroup` | `AWS::Logs::LogGroup` |
| `MarketingMailRole` | `AWS::IAM::Role` |
| `MarketingMailFunction` | `AWS::Lambda::Function` |
| `MarketingMailInvokePermission` | `AWS::Lambda::Permission` |
| `MarketingSettingsGetPermission` | `AWS::Lambda::Permission` |
| `MarketingSettingsPostPermission` | `AWS::Lambda::Permission` |
| `MarketingConnectionTestPermission` | `AWS::Lambda::Permission` |
| `MarketingTestEmailPermission` | `AWS::Lambda::Permission` |
| `MarketingSendersPostPermission` | `AWS::Lambda::Permission` |
| `MarketingSenderPostPermission` | `AWS::Lambda::Permission` |
| `MarketingAllowlistPostPermission` | `AWS::Lambda::Permission` |
| `AnalyticsActivityLogGroup` | `AWS::Logs::LogGroup` |
| `AnalyticsActivityRole` | `AWS::IAM::Role` |
| `AnalyticsActivityFunction` | `AWS::Lambda::Function` |
| `AnalyticsActivityFunctionGetVisitorsPermission` | `AWS::Lambda::Permission` |
| `AnalyticsActivityFunctionGetPageViewsPermission` | `AWS::Lambda::Permission` |

The five analytics activity resources are in the current working-tree template. They are not Email Marketing Phase 1 resources. Execution would create them.

### Modify, replacement false

| Logical ID | Type | Physical ID | Property changes |
| --- | --- | --- | --- |
| `AdminApiFunction` | `AWS::Lambda::Function` | `occasionfun-co-uk-demo-admin-api` | `Code`, `Description`, `Environment`, `Role`. Environment references the three marketing resources. Role follows `AdminApiRole.Arn`. |
| `AdminApiRole` | `AWS::IAM::Role` | `occasionfun-co-uk-demo-admin-api` | `Policies` only, caused by the marketing settings table, credential table, and mail function. |
| `AdminAuthorizerFunction` | `AWS::Lambda::Function` | `occasionfun-co-uk-demo-admin-authorizer` | `Code` only. The authorizer shares `admin-dist/` with the admin API, so the rebuilt bundle updates it in place. |
| `AdminHttpApi` | `AWS::ApiGatewayV2::Api` | `0yjlr5feea` | `Body` only, caused by the admin API, authorizer, and `AnalyticsActivityFunction`. |

`AdminHttpApi` is the admin API, not the contact API `0e6zpkvbkj`.

## IAM and existing services

`AdminApiRole` policy documents change in place. The change details do not include `AssumeRolePolicyDocument` or a permissions boundary.

`MarketingMailRole` and `AnalyticsActivityRole` are new stack roles. The demo CloudFormation execution role and `OccasionFunDemoMarketingPolicy` were not modified.

These existing resources do not appear in the change set:

- `LeadsTable`
- `ContactFunction`
- `ContactRetryFunction`
- contact log groups
- contact HTTP API `0e6zpkvbkj`
- contact SMTP secret

The admin API code, its role policies, the authorizer code, and the admin HTTP API definition would change in place.

## Production isolation

The change-set document contains no `prod-contact`, `prod-leads`, or `occasionfun-cloudformation-production` string. The SAM command used the demo stack and the demo execution role. The production stack was not described or updated.

## logs:DescribeLogGroups

Change-set creation succeeded. The change set does not mention `logs:DescribeLogGroups`, and CloudFormation did not return a permission error for it. That does not prove the action is needed or unneeded when the change set is executed. No policy was added.

## Risks

- Execution would create the analytics activity function, role, log group, and its two API permissions together with the marketing resources.
- Admin API code and environment would update in place. The authorizer code would update because it shares the admin bundle. The admin HTTP API body would update. CloudFormation marks these as never requiring recreation.
- No contact resource is replaced or removed.
- Whether log-group creation later calls `logs:DescribeLogGroups` was not tested.

## Safety confirmation

- Change set stack: `occasionfun-co-uk-contact`
- Account: `796174527529`
- Region: `eu-west-2`
- Execution status: `AVAILABLE`
- Stack status: `UPDATE_COMPLETE`, last updated `2026-11-27T09:42:38Z`
- No production stack was targeted
- No IAM policy or role outside this unexecuted change set was changed
- The change set remains unexecuted

## Verdict

**NOT READY**

The change set is a valid, unexecuted demo change set, and it does not replace or delete existing resources. It is not ready for execution approval because it also adds the analytics activity resources from the current working tree. Those resources need a separate decision before this change set is executed.

No commit, push, or deployment was performed.
