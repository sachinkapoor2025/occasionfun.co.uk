# OccasionFun email marketing — demo deployment readiness

Phase 1 can be deployed to the verified demo stack only from the isolated template. The repository’s normal demo deploy path does not select that template. Campaign sending is not part of this build.

No stack was deployed. No change set was created, executed, or deleted.

## Executive summary

The live stack `occasionfun-co-uk-contact` is the demo contact stack: parameter `Environment` is `demo`, the leads table is `occasionfun-co-uk-leads`, and the contact endpoint is `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact`. Its last update is `2026-11-27T09:42:38Z`, so the later change set `samcli-deploy1795862325` has not been applied.

`infra/contact-api/template.demo-marketing.yaml` still lints, still contains the marketing resources, and still omits the five analytics activity resources and their two routes. Local marketing, IAM, deployment, and template tests passed again, as did the three TypeScript checks.

The Windows and CI deploy commands package `.aws-sam/build/template.yaml`. That is the full working-tree build, which includes the analytics activity resources. Using those commands would not deploy the isolated template.

Phase 1 can save SMTP settings, senders, an allowlist, and a test email. It does not create campaigns or send bulk mail.

## Architecture and resource inventory

Account `796174527529`, region `eu-west-2`. There is no `samconfig.toml`.

The isolated template adds, under `DeployAdminApi`:

| Logical ID | Name | Role |
| --- | --- | --- |
| `MarketingSettingsTable` | `occasionfun-co-uk-demo-marketing-settings` | Public SMTP settings. No password attribute. Retain / Retain. PITR on. |
| `MarketingCredentialTable` | `occasionfun-co-uk-demo-marketing-credentials` | Password item. Retain / Retain. PITR off. |
| `MarketingRateLimitTable` | `occasionfun-co-uk-demo-marketing-rate-limits` | Test-send counters. Retain / Retain. |
| `MarketingMailLogGroup` | `/aws/lambda/occasionfun-co-uk-demo-marketing-mail` | 30-day retention. Default delete. |
| `MarketingMailRole` | `occasionfun-co-uk-demo-marketing-mail` | Log writes, `GetItem` on credentials, `GetItem` and `PutItem` on rate limits. |
| `MarketingMailFunction` | `occasionfun-co-uk-demo-marketing-mail` | `mail.handler`. Environment is the credential and rate tables only. |
| Marketing route permissions | Admin HTTP API paths | Invoke `AdminApiFunction` for the six marketing routes. |
| `MarketingMailInvokePermission` | — | Principal is `AdminApiRole`, not API Gateway. |

`AdminApiRole` gains `marketing-settings`, `marketing-credential-write` (`PutItem` only), and `marketing-mail-invoke`. `AdminApiFunction` is `handler.api` and receives the three marketing environment variables. `AdminHttpApi` (`0yjlr5feea` on the live stack) is where the marketing routes are defined. They inherit `AdminAccessTokenAuthorizer`.

Contact resources stay `occasionfun-co-uk-contact`, `occasionfun-co-uk-contact-retry`, and `occasionfun-co-uk-leads`. Existing analytics routes `/analytics/collect`, `/analytics/measure`, and `/analytics/summary` remain. `/analytics/visitors` and `/analytics/page-views` are absent from the isolated template and from `infra/contact-api/.aws-sam/build-marketing/template.yaml`.

The built isolated package contains `AdminApiFunction/handler.js` and `MarketingMailFunction/mail.js`.

## Demo versus production

| | Demo, verified on the live stack | Production, from `scripts/deployment-targets.mjs` only |
| --- | --- | --- |
| Stack | `occasionfun-co-uk-contact` | `occasionfun-co-uk-prod-contact` |
| Environment parameter | `demo` | `prod` |
| Leads table | `occasionfun-co-uk-leads` | `occasionfun-co-uk-prod-leads` |
| Contact endpoint | `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact` | `https://k20xd6a2pd.execute-api.eu-west-2.amazonaws.com/contact` |
| Execution role | `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo` | `arn:aws:iam::796174527529:role/occasionfun-cloudformation-production` |
| Admin phase | `api` | Must not be set |
| Analytics parameter | `enabled` | Must not be set |
| Allow create | `false` | `true` |

The live stack outputs match `scripts/deployment-targets.mjs`: pool `eu-west-2_Pw5MnHIuu`, client `2coqaaar11pbtkrmqb7geprem9`, admin API `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com`. The stack name was not treated as proof on its own.

The production stack was not described in this audit. Production rendering removes the marketing region. The isolated template’s production strings are comments and the contact secret’s allowed ARN pattern, not production resource assignments. `occasionfun-co-uk-prod-leads` is not in the isolated build.

Artifact bucket: the established command uses `--resolve-s3` and `--s3-prefix demo`. The earlier unexecuted demo change set used `aws-sam-cli-managed-default-samclisourcebucket-pjopzssdwf27`. This audit did not upload a new artifact.

Parameters the demo command must pass, matching the live stack:

```text
Environment: demo
SmtpSecretArn: arn:aws:secretsmanager:eu-west-2:796174527529:secret:occasionfun-co-uk/contact/smtp-32Px2G
AllowedOrigins: "https://occasionfun.co.uk,https://www.occasionfun.co.uk,https://d2oib89bmco9su.amplifyapp.com,https://demo.d2oib89bmco9su.amplifyapp.com"
AdminDeploymentPhase: api
AnalyticsDeployment: enabled
```

`demo-api-parameters.yaml` omits `AnalyticsDeployment` and must not be used.

## IAM and security

| Finding | Class |
| --- | --- |
| `MarketingMailRole` can read only the marketing credential item and can read and write only the rate table. It has no leads action and no `secretsmanager:GetSecretValue`. `infra/contact-api/template.demo-marketing.yaml`, `MarketingMailRole`. | VERIFIED |
| `AdminApiRole` policy `marketing-credential-write` is `dynamodb:PutItem` on the credential table. The writer module sends `PutCommand` only. `infra/admin/src/marketing-credential.ts`. | VERIFIED |
| Contact functions still receive `SMTP_SECRET_ARN`. The marketing mail function does not. The secret value is not in the template. | VERIFIED |
| Marketing routes are on `AdminHttpApi` with root security `AdminAccessTokenAuthorizer`. The contact HTTP API definition has no `/marketing/` path. `MarketingMailInvokePermission` does not grant `apigateway.amazonaws.com`. | VERIFIED |
| Responses that would contain the submitted password are replaced with HTTP 500. CloudWatch `logEvent` records route, status, and error name, not the body. Mail failures log `safeErrorName` only. `infra/admin/src/marketing-routes.ts`, `infra/admin/src/http.ts`, `infra/admin/src/marketing-mail-handler.ts`. | VERIFIED |
| SMTP is the mailbox the admin saves. There is no SES identity and no fixed From domain. A test uses the saved sender. That is the Phase 1 design, not a provider lock. | LOW |
| Admin audit and test rows store the recipient address and return it to the signed-in admin. They are not written to the mail function’s error log. | MEDIUM |
| `MarketingMailRole` allows `GetItem` and `PutItem` for rate limits. The store uses `TransactWriteItems`. AWS documents transaction checks as the underlying actions. This has not been invoked in the account. `infra/admin/src/marketing-rate-store.ts`. | MEDIUM |
| `logs:DescribeLogGroups` is not in the marketing execution policy. Change-set creation for the earlier mixed template succeeded. Execution of the isolated template has not been attempted. | HIGH |
| Credential replacement and the settings write are two calls. A failed settings write after a successful password write can leave the new password against the previous host until a later save. | MEDIUM |

No IAM policy file was changed.

## Deployment isolation

| Finding | Class |
| --- | --- |
| `scripts/deploy-contact-stack-windows.mjs` and `.github/workflows/ci-cd.yml` deploy `infra/contact-api/.aws-sam/build/template.yaml`. They do not read `template.demo-marketing.yaml` or `.aws-sam/build-marketing`. The full build includes the analytics activity resources. | BLOCKER |
| The Windows runner rejects a non-demo environment and always passes `--no-execute-changeset`. It still selects the full build, so `--no-execute` alone does not isolate marketing. | BLOCKER |
| CI job `deploy-production` is separate, uses the production role and `occasionfun-co-uk-prod-contact`, and was not run. | VERIFIED |
| Isolated template and build keep `/analytics/summary`, `/analytics/collect`, and `/analytics/measure`, and omit `AnalyticsActivityFunction`, `AnalyticsActivityRole`, `AnalyticsActivityLogGroup`, and the two activity permissions and routes. | VERIFIED |
| Live stack status is `UPDATE_COMPLETE` with last update `2026-11-27T09:42:38Z`. That is before `samcli-deploy1795862325`. This audit did not describe or change that change set again. | VERIFIED |

## Rollback and recovery

CloudFormation rolls a failed stack update back unless rollback is disabled. The deploy scripts do not disable it. No Lambda alias or published version is set, so a code update replaces the function’s current code in place. A failed update restores the previous template, including the previous admin API body.

Marketing tables use `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain`. A rollback or stack delete leaves those tables. They do not replace `LeadsTable`. New retained tables can remain after a rolled-back first deploy; that is leftover empty infrastructure, not loss of existing leads.

If the mail function is created and the admin API update then fails, rollback deletes the new function and log group and leaves the retained tables. The admin API returns to its previous definition, so the new routes disappear. A later deploy can adopt the retained table names.

If the stack update succeeds and SMTP delivery fails, the data is intact. The test-send reservation is kept, the API returns `smtp_failed` or `rejected`, and no campaign retry worker exists. Recovery is to correct the mailbox settings and send another test. Connection tests do not consume the quota.

## Functional checklist

| Item | In this build | Automated coverage | Still required in demo |
| --- | --- | --- | --- |
| Admin authentication and group `admin` | Implemented | Authorizer and route tests | Live sign-in as admin and as a non-admin |
| Campaign creation | Not implemented | None | Not testable |
| Campaign editing and validation | Not implemented | None | Not testable |
| Recipient selection for a campaign | Allowlist is stored only. `campaignRecipientAllowed` is not called | Policy unit tests | Confirm the UI says sending is not implemented |
| SMTP credential and sender configuration | Implemented | Route tests | Save, blank-password keep, and replace against the demo API |
| Test email | Implemented to any valid address | Mail handler tests | One real SMTP test from the demo admin |
| Bulk sending safeguards | Not implemented | None | Not testable |
| Failure and retry | Test-send failure is returned and the slot stays consumed. No retry queue | Failed-send unit test | One refused SMTP attempt |
| Duplicate-send prevention | 5 per admin and 3 per recipient in 15 minutes for test sends only | In-memory rate tests | Not proven against DynamoDB |
| Audit and delivery status | Settings audit and `smtp-accepted` after a successful test | Route tests | Read the audit after a live test |
| API errors | 400, 401, 403, 429, 502, 503 | Route tests | Live 401 and 403 |
| Admin UI | `MarketingBoard.tsx` is local and uncommitted | Two component tests | Browser test after a demo frontend publish. Not done |

## Critical blockers

1. The checked-in demo deploy path does not use the isolated template. Running it would propose the analytics activity resources as well.
2. Campaign creation, campaign editing, bulk send, and campaign recipient enforcement are not in Phase 1. A demo deploy cannot be used to test those.
3. The marketing screen is not on the hosted demo site. `MarketingBoard.tsx` is an uncommitted local file. This audit did not publish Amplify.

## Resolvable issues

- Point a future change-set command at `infra/contact-api/.aws-sam/build-marketing/template.yaml` and keep the demo stack, demo role, and demo parameters. Do that only after approval. Re-run `node scripts/render-demo-marketing-template.mjs` and `sam build --template template.demo-marketing.yaml --build-dir .aws-sam/build-marketing` first.
- Publish the demo frontend separately before browser testing.
- Treat `logs:DescribeLogGroups` and the transactional rate-limit permission as execution checks. Do not add a `*` resource unless a failed change set shows the missing action.

## Recommended command

Do not run this now. It is the shape of a later, approved, unexecuted change set. It is not what `deploy-contact-stack-windows.mjs` or the CI demo job runs.

```text
sam deploy ^
  --template-file infra/contact-api/.aws-sam/build-marketing/template.yaml ^
  --stack-name occasionfun-co-uk-contact ^
  --region eu-west-2 ^
  --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM CAPABILITY_AUTO_EXPAND ^
  --resolve-s3 ^
  --s3-prefix demo ^
  --no-execute-changeset ^
  --no-confirm-changeset ^
  --parameter-overrides file://<demo-parameters-matching-the-live-stack> ^
  --role-arn arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo
```

That command bypasses `assert-safe-change-set.mjs`. After approval, the resulting change set still has to be inspected before any `execute-change-set`.

## What has not been deployed

The marketing tables, mail function, admin route changes, and marketing UI have not been deployed. `samcli-deploy1795862325` remains the earlier unexecuted change set. Production was not updated. No IAM policy was attached or edited in this audit.
