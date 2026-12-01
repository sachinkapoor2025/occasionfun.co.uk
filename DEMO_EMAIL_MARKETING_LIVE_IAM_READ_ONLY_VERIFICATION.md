# Email Marketing — live IAM read-only verification

Inspection time: 2026-11-28 10:05 UTC.

No AWS resource or policy was modified. The marketing policy was not created or attached. No change set was created and nothing was deployed.

## 1. Caller and account

`aws sts get-caller-identity` returned account `796174527529`.

The caller is the assumed role `AWSReservedSSO_AdministratorAccess_34a9613e80846402`. That is the expected account, so the inspection continued. No profile was switched and no other role was assumed.

## 2. Demo role

| Item | Live value |
| --- | --- |
| ARN | `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo` |
| Path | `/` |
| Trust | `cloudformation.amazonaws.com` may call `sts:AssumeRole` |
| Permissions boundary | None. `get-role` did not return a `PermissionsBoundary`. |
| Last used | 2026-11-27 12:55 UTC, region `eu-west-2` |

### Attached managed policies

| Name | ARN |
| --- | --- |
| `OccasionFunDemoApiGatewayTaggingPolicy` | `arn:aws:iam::796174527529:policy/OccasionFunDemoApiGatewayTaggingPolicy` |
| `OccasionFunDemoAnalyticsReportDeployPolicy` | `arn:aws:iam::796174527529:policy/OccasionFunDemoAnalyticsReportDeployPolicy` |
| `OccasionFunDemoApiGatewayImportPolicy` | `arn:aws:iam::796174527529:policy/OccasionFunDemoApiGatewayImportPolicy` |
| `OccasionFunDemoAnalyticsTablesPolicy` | `arn:aws:iam::796174527529:policy/OccasionFunDemoAnalyticsTablesPolicy` |
| `OccasionFunDemoApiGatewayStageTaggingPolicy` | `arn:aws:iam::796174527529:policy/OccasionFunDemoApiGatewayStageTaggingPolicy` |

No AWS-managed policy is attached.

### Inline policy

One inline policy: `OccasionFunCloudFormationDemoExecutionPolicy`.

Its document has 26 statements and 8,759 non-whitespace characters. It matches both of these local files exactly:

- `infra/iam/occasionfun-cloudformation-demo-execution-policy.json`
- the `PolicyDocument` inside `infra/iam/DEMO_EMAIL_MARKETING_LIVE_INLINE_POLICY_RAW.json`

It contains no `marketing` string. It has no `lambda:CreateFunction` Deny. It still denies `dynamodb:DeleteTable` on `*`.

`OccasionFunDemoAnalyticsTablesPolicy` version `v2` still allows `lambda:CreateFunction` on `arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-measure`. Because the inline policy does not deny that action, the managed Allow remains effective.

## 3. Marketing managed policy

`OccasionFunDemoMarketingPolicy` does not exist.

`iam list-policies --scope Local` returned 15 customer-managed policies. None has `Marketing` or `marketing` in its name. The local JSON file does not set an IAM policy name. `OccasionFunDemoMarketingPolicy` was only the name proposed for a future create. It has not been created, so there is no ARN and no default version.

The default document of every customer-managed policy was read. None contains `marketing` or `occasionfun-co-uk-demo-marketing`. There is no other policy granting the marketing infrastructure permissions in the local marketing file.

`get-policy` and `get-policy-version` were not called, because there is no marketing policy ARN.

## 4. Attachment status

| Question | Answer |
| --- | --- |
| Attached to `occasionfun-cloudformation-demo`? | No. |
| Attached to `occasionfun-cloudformation-production`? | No. That role has no managed policies. |
| Attached to any other role? | No. The policy does not exist. |
| Another policy with the same marketing permissions? | No customer-managed document contains those marketing ARNs. |

Attachment was taken from `list-attached-role-policies`, not inferred from the local file.

## 5. Production role

| Item | Live value |
| --- | --- |
| ARN | `arn:aws:iam::796174527529:role/occasionfun-cloudformation-production` |
| Path | `/` |
| Trust | `cloudformation.amazonaws.com` may call `sts:AssumeRole`. Statement id `CloudFormationAssume`. |
| Permissions boundary | None. `get-role` did not return a `PermissionsBoundary`. |
| Attached managed policies | None |
| Inline policy | `OccasionFunProductionCloudFormationExecution` only |

The production inline document has 10 statements and 3,522 non-whitespace characters. It does not contain `marketing`, `occasionfun-co-uk-demo`, or `occasionfun-co-uk-demo-marketing-mail`. It does not grant `dynamodb:GetItem`.

Its statements allow S3 reads, Lambda lifecycle, `iam:PassRole`, IAM role administration, DynamoDB table administration, log-group administration, EventBridge rule administration, API Gateway methods, the Serverless change-set transform, and API Gateway tagging. Each statement has its own resource list. None of those resources is a demo marketing ARN.

No marketing managed policy is attached. No marketing inline permission is present. No demo marketing resource ARN is present.

## 6. Discrepancies

1. The marketing policy proposed as `OccasionFunDemoMarketingPolicy` is not in the account. The local file is ready, but it is not live.
2. The demo inline policy matches the recovered baseline. No marketing permission has been added to it.
3. The production role does not contain a demo marketing permission.
4. `aws iam list-policies --only-attached false` was rejected by this AWS CLI as an unknown option. The same search was completed with `--no-only-attached`, which lists every local customer-managed policy, attached or not.

## 7. Read-only commands

- `aws sts get-caller-identity --output json`
- `aws iam get-role` for both execution roles
- `aws iam list-attached-role-policies` for both roles
- `aws iam list-role-policies` for both roles
- `aws iam get-role-policy` for `OccasionFunCloudFormationDemoExecutionPolicy`
- `aws iam get-role-policy` for `OccasionFunProductionCloudFormationExecution`
- `aws iam list-policies --scope Local --no-only-attached`
- `aws iam get-policy-version` for the default version of each of those 15 customer-managed policies
- `aws iam get-policy-version` for `OccasionFunDemoAnalyticsTablesPolicy` version `v2`, limited to the measure-function statement

No create, attach, detach, put, or delete command was run. No CloudFormation command was run.

## 8. Confirmation

No AWS resource or policy was modified. No policy was created or attached. No deployment or change set was created.
