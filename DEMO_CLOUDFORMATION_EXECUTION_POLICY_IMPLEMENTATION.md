# Demo CloudFormation execution policy — Option A implementation

Local file change only. The live role was not read or updated. The marketing managed policy was not attached. No change set was created and nothing was deployed.

## 1. Files changed

- `infra/iam/occasionfun-cloudformation-demo-execution-policy.json`
- `tests/demo-cloudformation-execution-policy.test.ts`
- `DEMO_CLOUDFORMATION_EXECUTION_POLICY_IMPLEMENTATION.md` (this report)

Not changed: the marketing managed policy, the analytics managed policy, the contact template, both deploy scripts, application code, and production configuration.

## 2. Before and after

The inline policy still has 29 statements. The three lifecycle Deny statements are the only statements edited.

| Statement | Before | After |
| --- | --- | --- |
| `iam:CreateRole`, `iam:DeleteRole` Deny | Exceptions for admin-authorizer, admin-api, analytics-ingest | Same three, plus the marketing mail role |
| `lambda:CreateFunction`, `lambda:DeleteFunction` Deny | Exceptions for those three functions | Same three, plus the marketing mail function |
| `logs:CreateLogGroup`, `logs:DeleteLogGroup` Deny | Three log groups and three `:log-stream:` ARNs | Four log groups. No stream ARN |
| Inline Allow statements | Unchanged | Unchanged. They do not Allow the marketing role or function |
| Production `Action: "*"` Deny | Unchanged | Unchanged |
| `dynamodb:DeleteTable` Deny on `*` | Unchanged | Unchanged |

The marketing Allows stay in `infra/iam/occasionfun-cloudformation-demo-marketing-policy.json`. This task did not attach that policy.

## 3. ARNs added and removed

Added to the existing Deny exceptions:

- `arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-marketing-mail`
- `arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-marketing-mail`
- `arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-marketing-mail`

These names are `RoleName`, `FunctionName`, and `LogGroupName` on `MarketingMailRole`, `MarketingMailFunction`, and `MarketingMailLogGroup` in `infra/contact-api/template.yaml`.

Removed from the log Deny `NotResource` only:

- `arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-admin-authorizer:log-stream:`
- `arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-admin-api:log-stream:`
- `arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-analytics-ingest:log-stream:`

The same three stream ARNs remain on the inline Allow for logs. That Allow also includes retention and tag actions, so its stream entries were not removed.

## 4. Deny action lists inspected

Verified in the file before the edit:

| Effect | Actions | Decision |
| --- | --- | --- |
| Deny | `iam:CreateRole`, `iam:DeleteRole` | Added the marketing role ARN only |
| Deny | `lambda:CreateFunction`, `lambda:DeleteFunction` | Added the marketing function ARN only |
| Deny | `logs:CreateLogGroup`, `logs:DeleteLogGroup` | Group-level actions only. Added the marketing log group and removed the three stream exceptions |
| Deny | `Action: "*"` on production resources | Not edited |
| Deny | `dynamodb:DeleteTable` and secret mutation on `*` | Not edited |

No stream-level action (`logs:CreateLogStream`, `logs:PutLogEvents`, `logs:DeleteLogStream`, or a stream tag action) is on the log Deny. The stop condition for stream-level actions did not apply.

## 5. Why the stream exceptions were removed

`logs:CreateLogGroup` and `logs:DeleteLogGroup` authorize against a log group. A `:log-stream:` ARN is not the resource those two actions use. Removing it from `NotResource` does not add a log group this role can create. The three existing log-group ARNs stay on the exception list, and the marketing log group is the only new one.

The marketing log-stream ARN was not added.

## 6. Analytics restrictions preserved

The inline document still does not contain `occasionfun-co-uk-demo-analytics-measure`, `dynamodb:CreateTable`, or the visitors, page-views, or traffic-stats table ARNs.

`lambda:CreateFunction` remains denied for every function that is not admin-authorizer, admin-api, analytics-ingest, or marketing-mail. The measure function is not in that list. Its CreateFunction Allow stays only in `occasionfun-cloudformation-demo-analytics-tables-policy.json`, and the inline Deny still overrides that Allow.

The analytics-ingest role, function, and log group stay in the exception lists. Their Allow statements were not widened.

## 7. Production isolation

The production Deny is still `Action: "*"` on:

- `arn:aws:cloudformation:eu-west-2:796174527529:stack/occasionfun-co-uk-prod-contact/*`
- `arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-prod-leads`
- `arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-prod-*`
- the two production log-group patterns
- `arn:aws:secretsmanager:eu-west-2:796174527529:secret:occasionfun-co-uk/contact/smtp-*`
- the four website bucket resources

The three new exception lists contain no `*` and no `occasionfun-co-uk-prod`. The inline policy has no marketing data-plane action and no credential-table ARN.

`tests/deployment-safety.test.ts` still requires the demo execution role for demo and rejects that role for production. Both deploy scripts still contain no `attach-role-policy`.

## 8. Character count

Method: `JSON.stringify(policy).replace(/\s/g, "").length`, the same function as `iamCharacters` in the policy test. The file parses as JSON.

| Measure | Characters |
| --- | --- |
| Before | 10,201 |
| After | 10,128 |
| Quota used by the test | 10,240 |
| Headroom in this document | 112 |

This matches the reviewed estimate. The count is this file alone. It does not prove the live role’s aggregate inline-policy usage. Live attachments were not inspected.

## 9. Tests

`npx vitest run tests/demo-cloudformation-execution-policy.test.ts tests/marketing-iam.test.ts tests/deployment-safety.test.ts`

Result: 3 files passed, 56 tests passed, 0 failed.

The execution-policy file now has 9 tests, including `exempts only the demo marketing mail role, function, and log group`. The stored authorization hash changed from `023c9443e5795074ac8ae0789c0ce7aa75647884bb587d7ff6389b47efc22f5f` to `e760efc8c46bab57d8294a7d270fc4195767b37f13dcc85d3722c1b264daa350`. The new digest is taken after the analytics-ingest additions and the three marketing exception ARNs are removed, so it records the stream-exception removal and still fails if any other statement changes. The marketing ARNs are asserted by exact list equality, not by the hash.

No existing assertion was deleted. Expectations that named the old exception lists were updated to the new exact lists.

## 10. What was not done

No AWS CLI or SDK command was run. No live IAM role or policy was read. The marketing managed policy was not attached. No AWS resource was created, updated, or deleted. No change set was created. Demo and production were not deployed. No SMTP credential was stored.

## 11. Remaining live verification

These are still open. This file change does not make a deploy ready, and it is not Phase 1 sign-off.

1. Confirm the live inline policy on `occasionfun-cloudformation-demo` is this document, and that its name is still `OccasionFunCloudFormationDemoExecutionPolicy`.
2. Confirm no other inline policy is attached. The 10,240 quota is the sum of every inline policy on the role. This file’s 112 characters of headroom do not prove that sum.
3. Attach `occasionfun-cloudformation-demo-marketing-policy.json` to the demo role only, as a separate approved step. Until that Allow is attached, the new ARNs are no longer explicitly denied, and they are still not allowed by this inline policy.
4. Do not attach that managed policy to `occasionfun-cloudformation-production`.
5. After both the inline replacement and the managed attachment, create a demo change set with `--no-execute` and review it before any execution.
