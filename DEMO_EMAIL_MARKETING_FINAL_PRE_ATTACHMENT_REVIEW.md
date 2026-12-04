# Email Marketing Phase 1 — final pre-attachment review

## 1. Verdict

**READY WITH CONDITIONS**

The local Demo execution policy matches the recovered live baseline. The marketing managed policy matches the reviewed five-statement scope. The template keeps marketing Demo-only, retains all three tables, and splits credential access between the admin role and the mail role. No deployment script attaches the marketing policy.

This is not approval to attach the policy, deploy, or sign off Phase 1. Live AWS was not read in this review.

## 2. Files inspected

- `infra/iam/DEMO_EMAIL_MARKETING_LIVE_INLINE_POLICY_RAW.json`
- `infra/iam/occasionfun-cloudformation-demo-execution-policy.json`
- `infra/iam/occasionfun-cloudformation-demo-marketing-policy.json`
- `infra/iam/occasionfun-cloudformation-demo-analytics-tables-policy.json`
- `infra/contact-api/template.yaml`
- `scripts/render-contact-template.mjs`
- `scripts/assert-safe-change-set.mjs`
- `scripts/deploy-contact-stack.sh`
- `scripts/deploy-contact-stack-windows.mjs`
- `scripts/import-demo-analytics-tables.sh`
- `.github` workflows, searched for policy attachment
- `infra/admin/src/marketing-routes.ts`
- `infra/admin/src/marketing-policy.ts`
- `infra/admin/src/marketing-mail-handler.ts`
- `tests/marketing-iam.test.ts`
- `tests/demo-iam-reconciliation.test.ts`
- `tests/demo-cloudformation-execution-policy.test.ts`
- `tests/marketing-boundary.test.ts`
- `tests/deployment-safety.test.ts`
- `tests/admin-identity-template.test.ts`
- `infra/contact-api` test suite

## 3. IAM policy reconciliation

Verified locally by parsing the JSON files. Not verified against live IAM in this review.

| Check | Result |
| --- | --- |
| Execution policy equals the live `PolicyDocument` | Yes. 26 statements, 8,759 compact characters. Role `occasionfun-cloudformation-demo`. Policy `OccasionFunCloudFormationDemoExecutionPolicy`. |
| Analytics-measure `lambda:CreateFunction` | Still allowed by `DemoAnalyticsMeasureFunction` on `arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-analytics-measure`. The inline policy has no `lambda:CreateFunction` Deny. |
| Lifecycle Denies | Not present. |
| Extra production log-stream Deny | Not present. The live production `Action: "*"` list is unchanged and does not include `log-group:/aws/lambda/occasionfun-co-uk-prod-*:*`. |
| Marketing statements | `DemoMarketingTables`, `DemoMarketingMailRole`, `DemoMarketingMailPassRole`, `DemoMarketingMailFunction`, `DemoMarketingMailLogs`. |
| Scope | Three demo table ARNs, the mail role, `iam:PassRole` for that role only when passed to `lambda.amazonaws.com`, the mail function, and its log group. |
| Wildcards | None in the marketing policy. |
| Production ARNs | None in the marketing policy. |
| Data-plane and `DeleteTable` | Not granted by the marketing policy. |
| Rollback and deletion | `iam:DeleteRole`, `iam:DeleteRolePolicy`, `lambda:DeleteFunction`, and `logs:DeleteLogGroup` remain, each limited to the marketing mail resource. The three tables are retained in the template, so this policy does not need `dynamodb:DeleteTable`. |

The marketing log resource is only:

`arn:aws:logs:eu-west-2:796174527529:log-group:/aws/lambda/occasionfun-co-uk-demo-marketing-mail`

## 4. SAM resources and lifecycle

Verified from `infra/contact-api/template.yaml`. All of these resources are inside `# BEGIN DEMO MARKETING RESOURCES` and are conditioned on `DeployAdminApi`.

| Resource | Physical name | Retention |
| --- | --- | --- |
| `MarketingSettingsTable` | `occasionfun-co-uk-demo-marketing-settings` | `DeletionPolicy: Retain`, `UpdateReplacePolicy: Retain` |
| `MarketingCredentialTable` | `occasionfun-co-uk-demo-marketing-credentials` | Both Retain |
| `MarketingRateLimitTable` | `occasionfun-co-uk-demo-marketing-rate-limits` | Both Retain |
| `MarketingMailLogGroup` | `/aws/lambda/occasionfun-co-uk-demo-marketing-mail` | Default delete. Retention 30 days. |
| `MarketingMailRole` | `occasionfun-co-uk-demo-marketing-mail` | Default delete. |
| `MarketingMailFunction` | `occasionfun-co-uk-demo-marketing-mail` | Default delete. Role is `MarketingMailRole`. |
| `MarketingMailInvokePermission` | permission on that function | Principal is `AdminApiRole`. |

The log group, role, and function names match the managed policy ARNs.

## 5. Credential and data-plane boundary

| Principal | Local result |
| --- | --- |
| Demo CloudFormation role, via the marketing policy | Table, role, function, and log-group control plane only. No `GetItem` or `PutItem`. |
| Admin API role, `marketing-credential-write` | `dynamodb:PutItem` on the credential table. That statement does not include `GetItem`. |
| Marketing mail role, `marketing-credential-read` | `dynamodb:GetItem` on the credential table. |
| Marketing mail role, `marketing-rate-limits` | `GetItem` and `PutItem` on the rate-limit table. |
| Marketing mail role | No leads table and no Secrets Manager. The function environment has the two marketing table names and not `LEADS_TABLE_NAME` or `SMTP_SECRET`. |
| Marketing mail Lambda | Test-send and connection-test handler. The fixed body says it is not a campaign. |
| Production execution role | No marketing policy reference in the production deploy path. |

Credentials stay on the credential table, separate from the settings table. Phase 1 does not call `campaignRecipientAllowed`. `campaignSending` is only a status value returned with the allowlist. No campaign-send route was found.

## 6. Demo and Production separation

`scripts/render-contact-template.mjs` removes the demo marketing region for production and rejects leftover marketing names, including `MarketingRateLimitTable`. The production render test expects no marketing logical IDs and no `DeletionPolicy` left behind.

Demo deploy selects `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo`. Production deploy selects `arn:aws:iam::796174527529:role/occasionfun-cloudformation-production`. Each script rejects the other role before AWS is called.

Marketing resource names use `occasionfun-co-uk-demo-`. They do not use production names.

## 7. Deployment scripts

No script references `occasionfun-cloudformation-demo-marketing-policy.json`, `attach-role-policy`, or `create-policy`. The GitHub workflows do not either.

There is no attachment step. The intended target is only `occasionfun-cloudformation-demo`. Nothing in the scripts can attach this file to the production role, because they never attach it at all.

`scripts/import-demo-analytics-tables.sh` uses the demo role for analytics import and stops if the production role is supplied. It does not mention the marketing policy.

## 8. Tests and type checks

All of these completed with exit code 0.

| Command | Result |
| --- | --- |
| `npx vitest run tests/marketing-iam.test.ts tests/demo-iam-reconciliation.test.ts tests/demo-cloudformation-execution-policy.test.ts tests/marketing-boundary.test.ts tests/deployment-safety.test.ts tests/admin-identity-template.test.ts` | 6 files passed, 70 tests passed |
| `npx vitest run` in `infra/contact-api` | 4 files passed, 41 tests passed |
| `npm run typecheck` at the repository root | `tsc --noEmit` passed |
| `npm run typecheck` in `infra/admin` | `tsc --noEmit` passed |

No browser session and no live AWS call were part of this review.

## 9. Outstanding risks

1. The marketing managed policy is not known to be attached. The earlier read-only audit found no such policy in the account. This review did not repeat that lookup.
2. Until it is attached to the demo execution role, a demo stack update cannot create the marketing role, function, or log group. The inline policy does not allow those ARNs.
3. `logs:DescribeLogGroups` is not in the marketing policy. The authorization reference does not give it a resource-level ARN. It was left out so the policy would not gain `Resource: "*"`. A future log-group read could fail for that reason.
4. Retained tables survive stack deletion. This role still cannot delete them.
5. A replacement that needs the same physical table name can fail while the retained table exists.
6. This review does not sign off the admin UI, SMTP delivery, or a deployed stack.

## 10. Proposed Demo-only attachment plan

Do not run this plan until it is explicitly approved. It is not an application deployment.

| Item | Value |
| --- | --- |
| Account | `796174527529` |
| Region | `eu-west-2` for the resources. IAM itself is global. |
| Role | `occasionfun-cloudformation-demo` |
| Policy document | `infra/iam/occasionfun-cloudformation-demo-marketing-policy.json` |
| Scope | Demo only |
| Excluded role | `occasionfun-cloudformation-production` |
| ARN | Not in the repository. Record the ARN returned when the policy is created. |

Proposed policy name, for the operator to confirm: `OccasionFunDemoMarketingPolicy`. That name is not already assigned by this repository.

Preconditions:

- The caller is in account `796174527529`.
- A read-only check shows the inline policy on `occasionfun-cloudformation-demo` still matches the local execution file.
- A read-only check shows no existing marketing managed policy, and shows the production role’s attached policies before any change.
- The local JSON is the reviewed file, with five statements and no wildcard.

Steps, not to be run from this review:

1. Create one customer-managed policy from that JSON if it does not exist.
2. Record the returned ARN.
3. Read the policy’s default version and confirm it matches the local file and the same account.
4. Attach that ARN only to `occasionfun-cloudformation-demo`.
5. Read both roles’ attached policies. The demo role should list the new ARN. The production role’s attachment list should be unchanged.
6. Stop. Do not create a change set and do not deploy the application in the same operation.

Rollback:

- Detach the new policy from `occasionfun-cloudformation-demo` only.
- Read the production role again and confirm it was not attached there.
- Leave the customer-managed policy in place until a separate decision deletes it. Deleting it is not part of the first rollback.

## 11. What was not done

No AWS CLI or SDK command was run. No IAM policy was created, updated, attached, or detached. No change set was created. Nothing was deployed. Production was not modified. Application code, templates, IAM policies, scripts, and tests were not edited.

## 12. Files changed

Created only `DEMO_EMAIL_MARKETING_FINAL_PRE_ATTACHMENT_REVIEW.md`.
