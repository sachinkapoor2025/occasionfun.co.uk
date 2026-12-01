# OccasionFun demo marketing policy — attachment report

The marketing policy was attached to the demo CloudFormation role only. No deployment or application resource was changed.

## Caller and account

`aws sts get-caller-identity` returned account `796174527529`.

The caller is the assumed role `AWSReservedSSO_AdministratorAccess_34a9613e80846402`.

## Policy and role

| Item | Value |
| --- | --- |
| Policy | `OccasionFunDemoMarketingPolicy` |
| ARN | `arn:aws:iam::796174527529:policy/OccasionFunDemoMarketingPolicy` |
| Default version | `v1` |
| Target role | `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo` |

Before the attach, version `v1` was the default and its document matched `infra/iam/occasionfun-cloudformation-demo-marketing-policy.json`. The five statements are `DemoMarketingTables`, `DemoMarketingMailRole`, `DemoMarketingMailPassRole`, `DemoMarketingMailFunction`, and `DemoMarketingMailLogs`.

The policy was not already attached to the demo role. The production role existed and had no managed policies.

## Attachment

Command:

```text
aws iam attach-role-policy --role-name occasionfun-cloudformation-demo --policy-arn arn:aws:iam::796174527529:policy/OccasionFunDemoMarketingPolicy
```

Result: exit code 0. The command returned no body, which is the normal result for this call.

## Demo role managed policies

Before:

- `OccasionFunDemoApiGatewayTaggingPolicy`
- `OccasionFunDemoAnalyticsReportDeployPolicy`
- `OccasionFunDemoApiGatewayImportPolicy`
- `OccasionFunDemoAnalyticsTablesPolicy`
- `OccasionFunDemoApiGatewayStageTaggingPolicy`

After, the same five, plus:

- `OccasionFunDemoMarketingPolicy` at `arn:aws:iam::796174527529:policy/OccasionFunDemoMarketingPolicy`

## Production role managed policies

Before: none.

After: none.

## Other checks

`get-policy` still reports default version `v1`. `AttachmentCount` is 1. `get-policy-version` for `v1` still matches the local JSON and is still the default version.

The demo inline policy `OccasionFunCloudFormationDemoExecutionPolicy` is unchanged: 26 statements, and it still matches the local execution policy file. It was read before and after the attach.

`list-entities-for-policy` returns one role, `occasionfun-cloudformation-demo`. It returns no users and no groups.

## Commands

- `aws sts get-caller-identity`
- `aws iam get-policy` for `OccasionFunDemoMarketingPolicy`
- `aws iam get-policy-version` for version `v1`, before and after
- `aws iam get-role` for both execution roles
- `aws iam list-attached-role-policies` for both roles, before and after
- `aws iam get-role-policy` for `OccasionFunCloudFormationDemoExecutionPolicy`, before and after
- `aws iam attach-role-policy` for the demo role and the marketing policy ARN
- `aws iam list-entities-for-policy` for the marketing policy ARN

## Confirmation

No other write was performed. The production role was not changed. No inline policy was changed. No policy or role was created, updated, or deleted. No trust policy or permissions boundary was changed. No change set was created and nothing was deployed. No DynamoDB table, Lambda function, API Gateway, or log group was changed.
