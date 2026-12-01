# OccasionFun demo marketing policy — creation report

Created and left unattached. No role, inline policy, stack, or application resource was changed.

## Account and caller

`aws sts get-caller-identity` returned account `796174527529`.

The caller is the assumed role `AWSReservedSSO_AdministratorAccess_34a9613e80846402`. The account matched, so the pre-checks continued.

## Pre-checks

`infra/iam/occasionfun-cloudformation-demo-marketing-policy.json` parsed as JSON. Its statements are:

- `DemoMarketingTables`
- `DemoMarketingMailRole`
- `DemoMarketingMailPassRole`
- `DemoMarketingMailFunction`
- `DemoMarketingMailLogs`

The document does not grant `dynamodb:DeleteTable`, `dynamodb:GetItem`, `dynamodb:PutItem`, or `dynamodb:DeleteItem`. It has no `*` and no production ARN. `iam:PassRole` is limited to `arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-marketing-mail` when passed to `lambda.amazonaws.com`. The log resource is the marketing mail log group only.

`aws iam get-policy` for `arn:aws:iam::796174527529:policy/OccasionFunDemoMarketingPolicy` returned `NoSuchEntity` before creation. The policy was not updated or replaced.

## Creation

| Item | Value |
| --- | --- |
| Policy name | `OccasionFunDemoMarketingPolicy` |
| ARN | `arn:aws:iam::796174527529:policy/OccasionFunDemoMarketingPolicy` |
| Policy ID | `ANPA3SX5TFQU7JYNHE6G7` |
| Default version | `v1` |
| Created | 2026-11-28 10:11:35 UTC |
| Result | Created |

The create call used the local file unchanged.

## Verification

`aws iam get-policy` returned the same ARN, name, and default version `v1`, with `AttachmentCount` 0.

`aws iam get-policy-version` for `v1` returned `IsDefaultVersion: true`. Its document compares equal to the local JSON, including the same five statement names and the same actions, resources, and PassRole condition.

`aws iam list-entities-for-policy` returned no roles, users, or groups. The policy is not attached.

## Commands

- `aws sts get-caller-identity --output json`
- `aws iam get-policy --policy-arn arn:aws:iam::796174527529:policy/OccasionFunDemoMarketingPolicy --output json` before creation
- `aws iam create-policy --policy-name OccasionFunDemoMarketingPolicy --policy-document file://infra/iam/occasionfun-cloudformation-demo-marketing-policy.json --output json`
- `aws iam get-policy` for that ARN after creation
- `aws iam get-policy-version` for version `v1`
- `aws iam list-entities-for-policy` for that ARN

## Confirmation

No other AWS resource or policy was modified. The policy was not attached to any role. Neither CloudFormation execution role was changed. No inline policy was changed. No table, function, or log group was created. No change set was created and nothing was deployed.
