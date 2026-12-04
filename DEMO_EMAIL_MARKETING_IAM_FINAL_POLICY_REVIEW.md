# Demo Email Marketing IAM managed policy — final review

Local review only. The managed policy was not created or attached in AWS. The reconciled Demo execution policy was not edited. Nothing was deployed. Phase 1 is not approved.

## 1. Original issue

`DemoMarketingMailLogs` allowed six log-group actions and also listed this resource:

`arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-marketing-mail:log-stream:`

That value is not a log-group ARN, and it is not a complete log-stream ARN. The statement does not grant stream actions. The extra resource did not authorize the CloudFormation log group, and it did not match the resource type of the actions that were granted.

## 2. SAM resources inspected

Verified from `infra/contact-api/template.yaml`.

| Logical ID | Type | Physical name | Lifecycle in the template |
| --- | --- | --- | --- |
| `MarketingSettingsTable` | `AWS::DynamoDB::Table` | `occasionfun-co-uk-demo-marketing-settings` | `DeletionPolicy: Retain`, `UpdateReplacePolicy: Retain`. PITR on. TTL `expiresAt`. SSE enabled, no customer KMS key. |
| `MarketingCredentialTable` | `AWS::DynamoDB::Table` | `occasionfun-co-uk-demo-marketing-credentials` | Retain on delete and replace. PITR off. No TTL. SSE enabled, no customer KMS key. |
| `MarketingRateLimitTable` | `AWS::DynamoDB::Table` | `occasionfun-co-uk-demo-marketing-rate-limits` | No deletion policy, so CloudFormation’s default is Delete. PITR off. TTL `expiresAt`. SSE enabled, no customer KMS key. |
| `MarketingMailLogGroup` | `AWS::Logs::LogGroup` | `/aws/lambda/occasionfun-co-uk-demo-marketing-mail` | Retention 30 days. No tags. No deletion policy, so default Delete. |
| `MarketingMailRole` | `AWS::IAM::Role` | `occasionfun-co-uk-demo-marketing-mail` | Trust is `lambda.amazonaws.com`. Three inline policies: log stream write, credential `GetItem`, rate-limit `GetItem` and `PutItem`. No deletion policy, so default Delete. |
| `MarketingMailFunction` | `AWS::Serverless::Function` | `occasionfun-co-uk-demo-marketing-mail` | Uses that role. No tags in `Globals` or on the function. No deletion policy, so default Delete. |
| `MarketingMailInvokePermission` | `AWS::Lambda::Permission` | resource policy on that function | Principal is `AdminApiRole`. |
| `AdminApiRole` policy `marketing-credential-write` | inline on the admin role | credential table | `dynamodb:PutItem` only. |

API Gateway permissions in the same region target `AdminApiFunction`, which the existing execution policy already manages. They do not require a new marketing statement.

## 3. Permission-by-permission assessment

Resource-level support is from the AWS service authorization reference, not from a live IAM simulation.

### DemoMarketingTables

Used by the three `AWS::DynamoDB::Table` resources.

| Action | Why it is there | Resource scope |
| --- | --- | --- |
| `dynamodb:CreateTable` | Create. Resource type is the table. | The three table ARNs only. |
| `dynamodb:DescribeTable`, `DescribeContinuousBackups`, `DescribeTimeToLive` | Read the table during create, update, and drift. Resource type is the table. | Same three ARNs. |
| `dynamodb:UpdateTable` | Billing, keys, and SSE updates. | Same three ARNs. |
| `dynamodb:UpdateContinuousBackups` | The PITR property on each table. | Same three ARNs. |
| `dynamodb:UpdateTimeToLive` | TTL on the settings and rate-limit tables. | Same three ARNs. The credential table has no TTL; the extra table ARN does not let this role read items. |
| `dynamodb:ListTagsOfResource`, `TagResource` | Tag read and write on a table. The template sets no tags. These calls are the table resource’s tag operations and cannot read items. | Same three ARNs. |

Not granted, and not added: `GetItem`, `PutItem`, `DeleteItem`, `DeleteTable`. `DeleteTable` is also explicitly denied on `*` by the reconciled inline execution policy. No index ARNs are present. The tables define no GSIs.

### DemoMarketingMailRole

Used by `MarketingMailRole`.

| Action | Why it is there |
| --- | --- |
| `iam:CreateRole` | Create the role and its trust policy. |
| `iam:GetRole`, `GetRolePolicy`, `ListRolePolicies` | Read the role and its three inline policies during update and rollback. |
| `iam:PutRolePolicy` | Write the three inline policies. |
| `iam:DeleteRolePolicy` | Remove an inline policy on update, and remove inline policies before the role can be deleted. |
| `iam:DeleteRole` | Roll back a failed create, and delete the role on stack deletion. The template does not retain the role. |

The only resource is `arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-marketing-mail`. There is no `AttachRolePolicy`, `CreatePolicy`, or `PassRole` in this statement.

### DemoMarketingMailPassRole

CloudFormation must pass the new role when it creates `MarketingMailFunction`.

`iam:PassRole` is only that role, and only when `iam:PassedToService` is `lambda.amazonaws.com`.

### DemoMarketingMailFunction

Used by `MarketingMailFunction` and `MarketingMailInvokePermission`.

| Action | Why it is there |
| --- | --- |
| `lambda:CreateFunction` | Create. |
| `lambda:GetFunction`, `GetFunctionConfiguration` | Read during update and rollback. |
| `lambda:UpdateFunctionCode`, `UpdateFunctionConfiguration` | Code and configuration updates. |
| `lambda:DeleteFunction` | Roll back a failed create, and delete the function. The template does not retain it. |
| `lambda:GetPolicy`, `AddPermission`, `RemovePermission` | Create, update, and delete `MarketingMailInvokePermission`. |
| `lambda:ListTags`, `TagResource`, `UntagResource` | The Lambda resource’s tag operations. The template sets no function tags. The actions cannot target another function. |

The only resource is `arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-marketing-mail`.

### DemoMarketingMailLogs

Used by `MarketingMailLogGroup`.

| Action | Resource type in the authorization reference | Why it is there |
| --- | --- | --- |
| `logs:CreateLogGroup` | `log-group` | Create the group. |
| `logs:DeleteLogGroup` | `log-group` | Roll back a failed create, and delete the group. The template does not retain it. |
| `logs:PutRetentionPolicy` | `log-group` | `RetentionInDays: 30`. |
| `logs:ListTagsForResource`, `TagResource`, `UntagResource` | `log-group`, not `log-stream` | Tag operations on that group. The template sets no log-group tags. |

`logs:DescribeLogGroups` is not granted. The authorization reference gives it no resource type, so a scoped ARN would not satisfy it, and `Resource: "*"` is not added.

## 4. CloudWatch Logs ARN conclusion

Verified from the service authorization reference for Amazon CloudWatch Logs:

- Log group ARN: `arn:${Partition}:logs:${Region}:${Account}:log-group:${LogGroupName}`
- Log stream ARN: `arn:${Partition}:logs:${Region}:${Account}:log-group:${LogGroupName}:log-stream:${LogStreamName}`

Every action in `DemoMarketingMailLogs` authorizes against a log group. None lists `log-stream`. `CreateLogStream` and `PutLogEvents` are the stream actions, and they are not in this policy. The mail function’s own role, not the CloudFormation role, receives those two actions in the template.

The `:log-stream:` value has no stream name, so it is not the stream ARN from the reference either. It was removed. It was not replaced with a wildcard.

The remaining resource is:

`arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-marketing-mail`

## 5. Deletion permissions kept

| Permission | Kept | Reason from the template |
| --- | --- | --- |
| `iam:DeleteRolePolicy` | Yes | Inline policies must be removed before the role is deleted, and an inline-policy update uses this action. |
| `iam:DeleteRole` | Yes | The role has no retain policy. Rollback and stack deletion delete it. |
| `lambda:DeleteFunction` | Yes | The function has no retain policy. Rollback and stack deletion delete it. |
| `logs:DeleteLogGroup` | Yes | The log group has no retain policy. Rollback and stack deletion delete it. |
| `dynamodb:DeleteTable` | No | The settings and credential tables are retained. The rate-limit table is not, but this policy must not grant `DeleteTable`, and the inline execution policy denies it on `*`. |

## 6. Final policy change

One change in `infra/iam/occasionfun-cloudformation-demo-marketing-policy.json`: `DemoMarketingMailLogs` now has the log-group ARN only.

The five statement IDs are unchanged. No data-plane action was added. The execution policy file was not modified.

## 7. Security boundary

| Principal | What it can do | What this change does not give it |
| --- | --- | --- |
| `occasionfun-cloudformation-demo`, after the managed policy is attached | Manage the three demo tables, the one mail role, pass that role to Lambda, and manage the one function and its log group. | Item reads or writes, `DeleteTable`, the leads table, the contact SMTP secret, production ARNs, other functions, other roles. |
| Admin API role | `PutItem` on the credential table, from the template. | `GetItem` on that table. This policy does not change the admin role. |
| Marketing mail role | `GetItem` on the credential table, and `GetItem` plus `PutItem` on the rate-limit table, from the template. | Leads, the contact SMTP secret, and this CloudFormation policy. |

The managed policy is still not referenced by the deploy scripts. It is still not attached. Live attachment was not rechecked in this task.

## 8. Tests

`npx vitest run tests/marketing-iam.test.ts tests/demo-iam-reconciliation.test.ts tests/demo-cloudformation-execution-policy.test.ts tests/marketing-boundary.test.ts tests/deployment-safety.test.ts`

Result: 5 files passed, 65 tests passed, 0 failed.

The marketing policy test checks the five statements, the exact log-group ARN, the absence of `:log-stream:` and `*`, `PassRole` with the Lambda condition, the retained delete actions, and the absence of `GetItem`, `PutItem`, `DeleteItem`, and `DeleteTable`. It also checks that the execution policy still parses equal to the live 26-statement document and that the analytics-measure `CreateFunction` Allow is still present.

## 9. Files changed

- `infra/iam/occasionfun-cloudformation-demo-marketing-policy.json`
- `tests/marketing-iam.test.ts`
- `DEMO_EMAIL_MARKETING_IAM_FINAL_POLICY_REVIEW.md`

`infra/iam/occasionfun-cloudformation-demo-execution-policy.json` was not changed.

## 10. Remaining risks

Not verified against live AWS, and not deployed.

1. The managed policy is still not in the account. Attaching it to `occasionfun-cloudformation-demo` only is a separate approval. It must not be attached to the production role.
2. `MarketingRateLimitTable` uses the default delete behaviour, while `dynamodb:DeleteTable` stays denied. Deleting the stack can fail on that table until an operator retains it or accepts a separate deletion design. This review did not add `DeleteTable` and did not change the template.
3. `logs:DescribeLogGroups` is not granted because it has no resource-level ARN. If a future log-group read fails for that reason, the fix is a separate review. It is not a wildcard added here.
4. The analytics managed policy still contains a `:log-stream:` resource on the same style of log statement. That file was not part of this change.

## What was verified

| Item | Basis |
| --- | --- |
| Template resource types, names, retain policies, and role policies | Local source |
| Log action resource types and ARN formats | AWS service authorization reference for Amazon CloudWatch Logs |
| Policy JSON, statement scope, and the unchanged execution baseline | Tests run in this session |
| Live attachment, a real stack operation, or production role contents | Not verified |
