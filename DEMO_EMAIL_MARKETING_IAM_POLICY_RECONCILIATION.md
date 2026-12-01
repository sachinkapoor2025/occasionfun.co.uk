# Demo Email Marketing IAM policy reconciliation

Local reconciliation only. No AWS command was run. No live policy was replaced or attached. Phase 1 is not approved.

The local Demo execution policy now matches the recovered live document. Option A’s lifecycle Denies were not copied. The extra production log-stream ARN was not added.

## 1. Live baseline validation

Source: `infra/iam/DEMO_EMAIL_MARKETING_LIVE_INLINE_POLICY_RAW.json`.

| Check | Result |
| --- | --- |
| JSON | Parsed |
| `RoleName` | `occasionfun-cloudformation-demo` |
| `PolicyName` | `OccasionFunCloudFormationDemoExecutionPolicy` |
| Statements | 26 |
| Compact `PolicyDocument` size | 8,759 characters, using `JSON.stringify(document).replace(/\s/g, "").length` |
| Account in the ARNs | `796174527529` |
| Region in the regional ARNs | `eu-west-2` |

The wrapper is 8,883 compact characters because it also contains `RoleName` and `PolicyName`. The 8,759 figure is the `PolicyDocument` only. There is no canonicalisation gap.

## 2. Statement comparison

Before this reconciliation, the local execution file was the Option A document: 29 statements and 10,128 characters. It was compared with the 26 live statements by statement content, not by position.

25 live statements are present unchanged in that Option A file. None of those 25 grant a new permission or remove an existing one.

Two real differences, both introduced by Option A and absent from live:

| Difference | Live | Option A | Permission effect |
| --- | --- | --- | --- |
| Production `Action: "*"` Deny | Nine resources. The log entry is `log-group:/aws/lambda/occasionfun-co-uk-prod-*` | Same nine, plus `log-group:/aws/lambda/occasionfun-co-uk-prod-*:*` | Option A denies an additional log-stream shape. It does not remove a live Deny. |
| Lifecycle Denies | None | Three new Denies for `iam:CreateRole`/`DeleteRole`, `lambda:CreateFunction`/`DeleteFunction`, and `logs:CreateLogGroup`/`DeleteLogGroup` | Option A blocks those actions for every resource except four exact names. The measure function is not one of them. |

No statement has a `Sid` or `NotAction`. Conditions that exist on both sides are unchanged: Cognito calls require `aws:RequestedRegion` `eu-west-2`, and `iam:PassRole` requires `iam:PassedToService` `lambda.amazonaws.com`.

The live statements, in order, are:

1. Allow `iam:GetRole`, `PassRole`, `TagRole`, `UntagRole`, and role-policy reads and writes on the two contact roles. `PassRole` is limited to Lambda.
2. Allow Lambda read, code, configuration, permission, and tag actions on the contact and contact-retry functions. `CreateFunction` is not included.
3. Allow log-group and log-stream management for the contact and contact-retry log groups.
4. Allow API Gateway read and mutation of the contact API `0e6zpkvbkj` and its children.
5. Allow describe, update, tag, TTL, and backup actions on `occasionfun-co-uk-leads`. `CreateTable` and `DeleteTable` are absent.
6. Allow tag actions on the contact retry EventBridge rule.
7. Deny secret mutation, `cloudformation:DeleteStack`, `dynamodb:DeleteTable`, `events:DeleteRule`, and S3 delete/put on `*`.
8. Deny `*` on the production stack, production leads table, `occasionfun-co-uk-prod-*` functions, production Lambda log groups, the contact SMTP secret, and the four website bucket ARNs.
9. Allow `cloudformation:CreateChangeSet` on the Serverless transform.
10. Allow `cognito-idp:CreateUserPool` in `eu-west-2`.
11. Allow Cognito pool, client, group, tag, and MFA reads and deletes on user pools in `eu-west-2`.
12. Deny `apigateway:DELETE` except `arn:aws:apigateway:eu-west-2::/apis/*`.
13. Deny `apigateway:DELETE` on API `0e6zpkvbkj`.
14. Deny API Gateway methods on five other API IDs.
15. Allow `cognito-idp:UpdateUserPool` on pool `eu-west-2_Pw5MnHIuu` in `eu-west-2`.
16. Allow role lifecycle on the admin authorizer and admin API roles.
17. Allow role lifecycle on the analytics-ingest role.
18. Allow `iam:PassRole` of those three roles to Lambda.
19. Allow Lambda lifecycle, including `CreateFunction`, on the authorizer, admin API, and analytics-ingest functions.
20. Allow log-group lifecycle for those three functions, including their `:log-stream:` ARNs.
21. Allow `apigateway:POST` on `/apis` in `eu-west-2`.
22. Allow API Gateway methods on `/apis/*` in `eu-west-2`.

Statements 23–26 do not exist. The earlier index mismatch was the three inserted Denies shifting later statements. The later statements themselves were the same.

After this reconciliation, `occasionfun-cloudformation-demo-execution-policy.json` parses equal to the live `PolicyDocument`.

## 3. Analytics-measure permission

`OccasionFunDemoAnalyticsTablesPolicy` statement `DemoAnalyticsMeasureFunction` Allows `lambda:CreateFunction` on:

`arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-measure`

The live inline policy has no `lambda:CreateFunction` Deny and does not name that function. The production `Action: "*"` Deny matches `occasionfun-co-uk-prod-*`, not this demo function. The managed Allow therefore stays effective.

Option A’s `CreateFunction` Deny did not exempt the measure function. An explicit Deny would have overridden the managed Allow. That Deny was not copied.

The same inline Allow still includes `CreateFunction` for:

- `occasionfun-co-uk-demo-admin-authorizer`
- `occasionfun-co-uk-demo-admin-api`
- `occasionfun-co-uk-demo-analytics-ingest`

The analytics managed policy file was not edited.

## 4. Existing permissions preserved

The reconciled file is the live document, so these live permissions stay:

- Contact and contact-retry function updates, without `CreateFunction` on those two names.
- `PassRole` for the two contact roles, the admin roles, and the ingest role, each limited to Lambda.
- API `0e6zpkvbkj`, including the explicit delete Deny on that API.
- Leads-table configuration, without `DeleteTable`. `DeleteTable` remains denied on `*`.
- Contact log groups.
- The contact retry EventBridge rule.
- Cognito pool, client, group, and MFA actions, still region-scoped.
- Admin authorizer, admin API, and analytics ingest role, function, and log lifecycle.
- API Gateway create and update on `/apis` and `/apis/*` in `eu-west-2`, with the existing Denies on the five unrelated API IDs.

No permission was removed because it was unrelated to marketing.

## 5. Lifecycle Deny assessment

These Denies are not in the reconciled policy.

| Deny | Why someone might add it | What it would change | Needed for Phase 1 |
| --- | --- | --- | --- |
| `iam:CreateRole` / `DeleteRole` | Stops the execution role from creating roles other than a named list | Blocks every role except the exceptions. The live Allows already name the contact, admin, and ingest roles. A new marketing role is not allowed until the separate marketing policy is attached. | No. The marketing Allow can name that one role without a new Deny. |
| `lambda:CreateFunction` / `DeleteFunction` | Stops creation of unnamed functions | Overrides `DemoAnalyticsMeasureFunction` unless the measure ARN is an exception. Also blocks the marketing function until it is excepted. The live Allow already names the three demo functions. | No. Adding it without a measure exception breaks the current analytics deploy. |
| `logs:CreateLogGroup` / `DeleteLogGroup` | Stops unnamed log groups | Same pattern. The live Allow already names the contact, admin, and ingest log groups. The measure log Allow is in the analytics managed policy and would also be overridden. | No. |

A future Deny is a separate security change. It needs an exception for every function, role, and log group that an attached managed policy is supposed to create, including analytics-measure. That change is not part of this reconciliation.

## 6. Production isolation

The live production Deny remains, with these resources:

- `arn:aws:cloudformation:eu-west-2:796174527529:stack/occasionfun-co-uk-prod-contact/*`
- `arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-prod-leads`
- `arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-prod-*`
- `arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-prod-*`
- `arn:aws:secretsmanager:eu-west-2:796174527529:secret:occasionfun-co-uk/contact/smtp-*`
- `arn:aws:s3:::occasionfun.co.uk` and `arn:aws:s3:::occasionfun.co.uk/*`
- `arn:aws:s3:::www.occasionfun.co.uk` and `arn:aws:s3:::www.occasionfun.co.uk/*`

### Separate decision, not applied

Option A also denied:

`arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-prod-*:*`

That ARN covers log streams under production Lambda log groups. The live ARN without `:*` covers the log groups. Stream ARNs are a different resource shape, so the extra ARN would tighten the production Deny. It was not added. The production execution role was not edited. Approval is required before that ARN is added to the demo inline policy.

## 7. Marketing managed policy

`infra/iam/occasionfun-cloudformation-demo-marketing-policy.json` was not edited. It is not part of the inline execution policy.

| Statement | Principal that needs it | Why |
| --- | --- | --- |
| `DemoMarketingTables` | `occasionfun-cloudformation-demo`, when this policy is later attached | Create and configure the three demo marketing tables. No `GetItem`, `PutItem`, or `DeleteTable`. |
| `DemoMarketingMailRole` | Same execution role | Create the one role `occasionfun-co-uk-demo-marketing-mail`. |
| `DemoMarketingMailPassRole` | Same execution role | Pass that role only to `lambda.amazonaws.com`. |
| `DemoMarketingMailFunction` | Same execution role | Create and update the one function of that name. |
| `DemoMarketingMailLogs` | Same execution role | Create that function’s log group. |

It does not grant production resources, the leads table, the contact SMTP secret, CloudFormation administration, or the marketing password. `GetItem` and `PutItem` are absent. Those data-plane actions belong on the function roles in the template, not on the CloudFormation role:

- `AdminApiRole` policy `marketing-credential-write` allows `dynamodb:PutItem` on the credential table and does not allow `GetItem`.
- `MarketingMailRole` policy `marketing-credential-read` allows `dynamodb:GetItem` on the credential table only.
- `MarketingMailRole` policy `marketing-rate-limits` allows `GetItem` and `PutItem` on the rate-limit table only.
- The mail role does not reference the leads table or Secrets Manager.

The intended principal is only `occasionfun-cloudformation-demo`. It must not be attached to `occasionfun-cloudformation-production`. The deploy scripts do not reference the file. The policy does not exist in AWS, from the earlier read-only audit, and this task did not create it.

## 8. Local change made

`infra/iam/occasionfun-cloudformation-demo-execution-policy.json` was replaced with the live `PolicyDocument`. That removes the three Option A Denies and the extra production log-stream ARN. It does not add a marketing Allow. Marketing deployment remains a separate policy.

No other infrastructure file was changed for this reconciliation.

## 9. Tests

`npx vitest run tests/demo-cloudformation-execution-policy.test.ts tests/demo-iam-reconciliation.test.ts tests/marketing-iam.test.ts tests/marketing-boundary.test.ts tests/deployment-safety.test.ts`

Result: 5 files passed, 64 tests passed, 0 failed.

The new reconciliation tests check the parsed live response against the local document, the four `CreateFunction` targets, the production Deny list, contact and API Gateway statements, the separate marketing policy, and the template role split. No browser or live AWS check was run.

## 10. Files changed in this reconciliation

- `infra/iam/occasionfun-cloudformation-demo-execution-policy.json`
- `tests/demo-cloudformation-execution-policy.test.ts`
- `tests/demo-iam-reconciliation.test.ts`
- `tests/marketing-boundary.test.ts`
- `DEMO_EMAIL_MARKETING_IAM_POLICY_RECONCILIATION.md`

`infra/iam/DEMO_EMAIL_MARKETING_LIVE_INLINE_POLICY_RAW.json` was the supplied baseline and was not rewritten. Unrelated working-tree changes were left in place. Nothing was staged or committed.

## 11. Remaining decisions

1. Do not put this document to AWS as a change. It matches the live policy already. A put would be a no-op only after the operator confirms the live policy is still this export.
2. Creating and attaching the marketing managed policy to `occasionfun-cloudformation-demo` is still a separate approval. It is not authorised here.
3. Adding lifecycle Denies later requires an explicit exception for `occasionfun-co-uk-demo-analytics-measure` and for every other resource an attached policy must still create.
4. Adding `log-group:/aws/lambda/occasionfun-co-uk-prod-*:*` to the production Deny is a separate approval. It is not in the reconciled file.

## 12. Review status

The local execution policy is ready for review as a match of the recovered live policy. Email Marketing Phase 1 is not approved, and nothing has been deployed.
