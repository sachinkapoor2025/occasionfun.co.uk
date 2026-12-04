# OccasionFun email marketing — Stage 1 source audit

Local source audit of the Phase 1 email marketing implementation. No application file, IAM policy, or test was changed. No AWS command, change set, package, or deploy was run. Live AWS behaviour is not marked PASS from source inspection.

## 1. Executive summary

The Phase 1 application code implements the reviewed demo settings, credential split, connection test, test email, sender editing, and allowlist storage. Local tests and typechecks passed. The demo CloudFormation execution document matches the recovered 26-statement baseline, and the marketing managed policy still has the five reviewed statements.

A demo deployment of that code would still be incomplete. `scripts/stage-admin-bundle.mjs` copies only `handler.js` into `infra/contact-api/admin-dist`. The marketing mail function is declared as `mail.handler` from that same directory. The admin build writes `infra/admin/dist/mail.js`, and the staging step leaves it behind. The demo CI job uses that staging step and checks for `admin-dist/handler.js` only.

**Verdict: NOT READY**

## 2. Working-tree status

Branch: `demo`. Nothing was staged or committed.

Marketing implementation, currently untracked:

- `infra/admin/src/marketing-credential.ts`
- `infra/admin/src/marketing-gateway.ts`
- `infra/admin/src/marketing-input.ts`
- `infra/admin/src/marketing-mail.ts`
- `infra/admin/src/marketing-mail-entry.ts`
- `infra/admin/src/marketing-mail-handler.ts`
- `infra/admin/src/marketing-policy.ts`
- `infra/admin/src/marketing-rate.ts`
- `infra/admin/src/marketing-rate-store.ts`
- `infra/admin/src/marketing-routes.ts`
- `infra/admin/src/marketing-store.ts`
- `infra/admin/test/marketing.test.ts`
- `infra/admin/test/marketing-mail.test.ts`
- `src/components/admin/panel/MarketingBoard.tsx`
- `src/lib/admin/marketing-api.ts`
- `tests/admin-marketing.test.tsx`
- `tests/marketing-boundary.test.ts`
- `tests/marketing-iam.test.ts`
- `tests/demo-iam-reconciliation.test.ts`
- `tests/demo-cloudformation-execution-policy.test.ts`
- `infra/iam/`

Marketing changes inside already tracked files:

- `infra/contact-api/template.yaml` — marketing resources, and also unrelated analytics and admin changes
- `infra/admin/src/routes.ts`, `infra/admin/package.json`, `infra/admin/package-lock.json`
- `src/components/admin/panel/AdminPanel.tsx`, `src/components/admin/panel/modules.ts`
- `scripts/render-contact-template.mjs`, `scripts/assert-safe-change-set.mjs`
- `tests/deployment-safety.test.ts`, `tests/admin-identity-template.test.ts`, `tests/admin-api-protection.test.ts`
- `infra/contact-api/test/template-environment.test.ts`

`infra/admin/dist/` is an untracked local build directory. It was not treated as deployed code.

Unrelated dirty work remains in cookies, privacy, analytics, visitors, Amplify env scripting, and the CI workflow. Those files were left untouched.

No marketing source file is missing from the tree. The missing piece is the deploy staging of the mail bundle, described below.

## 3. Infrastructure findings

All marketing resources are inside `# BEGIN DEMO MARKETING RESOURCES` / `# END DEMO MARKETING RESOURCES`, conditioned on `DeployAdminApi`.

| Resource | Physical name | Retention | Encryption and recovery |
| --- | --- | --- | --- |
| `MarketingSettingsTable` | `occasionfun-co-uk-demo-marketing-settings` | `DeletionPolicy` and `UpdateReplacePolicy` Retain | SSE on, PITR on, TTL `expiresAt` |
| `MarketingCredentialTable` | `occasionfun-co-uk-demo-marketing-credentials` | Retain / Retain | SSE on, PITR off, no TTL |
| `MarketingRateLimitTable` | `occasionfun-co-uk-demo-marketing-rate-limits` | Retain / Retain | SSE on, PITR off, TTL `expiresAt` |
| `MarketingMailLogGroup` | `/aws/lambda/occasionfun-co-uk-demo-marketing-mail` | default delete | retention 30 days |
| `MarketingMailRole` | `occasionfun-co-uk-demo-marketing-mail` | default delete | trust `lambda.amazonaws.com` |
| `MarketingMailFunction` | `occasionfun-co-uk-demo-marketing-mail` | default delete | `mail.handler`, nodejs24, arm64, 256 MB, timeout 8 |

Settings items do not set `expiresAt`, so the settings TTL does not delete settings, senders, or the allowlist. Audit and test rows do set it. Rate rows set it.

Security requirements:

1. **PASS.** `AdminApiRole` policy `marketing-credential-write` allows only `dynamodb:PutItem` on the credential table. The writer module sends `PutCommand` and imports no read command.
2. **PASS.** `MarketingMailRole` policy `marketing-credential-read` allows `dynamodb:GetItem` on that table. The mail handler reads `CREDENTIAL` / `CURRENT`.
3. **PASS.** The mail role policies name its log group, the credential table, and the rate table. The mail function environment sets only `MARKETING_CREDENTIAL_TABLE_NAME` and `MARKETING_RATE_TABLE_NAME`. Contact SMTP remains on the contact functions through `SMTP_SECRET_ARN`.
4. **PASS.** `saveSettings` writes host, port, username, and `passwordSet`. A settings item that already contains `password` is stripped and rewritten without it. Responses pass through `publicSettings` and a secret scan.
5. **PASS.** An omitted or empty password is `null`. The route skips `putPassword` when a password is already stored.
6. **PASS.** A supplied password is `PutItem` on `pk=CREDENTIAL`, `sk=CURRENT`, which replaces the current item.
7. **PASS.** Marketing source introduces no Secrets Manager client, secret ARN, or secret resource. The existing contact secret stays on the contact functions.
8. **PASS in source, WARNING for live DynamoDB.** `reserveTestSend` commits the admin and recipient counters in one `TransactWriteCommand`, each `Put` conditioned on the expected version or `attribute_not_exists`. Tests use the in-memory store. AWS was not called.
9. **PASS.** The three tables match the reviewed retention configuration above.
10. **PASS.** Names and ARNs are the demo literals. Production rendering removes the marketing region rather than renaming it.

API Gateway routes `/marketing/settings`, `/marketing/settings/test-connection`, `/marketing/settings/test-email`, `/marketing/senders`, `/marketing/senders/{senderId}`, and `/marketing/allowlist` use `AdminAccessTokenAuthorizer` and invoke `AdminApiFunction`. There is no campaign-send route. The mail function is not given an API Gateway permission. `MarketingMailInvokePermission` names the admin role as principal, and the admin role has `lambda:InvokeFunction` on the mail function.

Admin API environment: `MARKETING_TABLE_NAME`, `MARKETING_CREDENTIAL_TABLE_NAME`, `MARKETING_MAIL_FUNCTION_NAME`. It also still has `LEADS_TABLE_NAME` for the existing enquiry routes. The mail function does not.

**BLOCKER — mail bundle is not staged.** `infra/admin/package.json` builds `dist/handler.js` and `dist/mail.js`. `stageAdminBundle` copies `handler.js` only, then deletes and recreates `admin-dist`. Both Lambda resources use `CodeUri: admin-dist/`. After the CI steps `npm run build --prefix infra/admin` and `node scripts/stage-admin-bundle.mjs`, the package for `mail.handler` does not contain `mail.js`. The demo package check asserts `admin-dist/handler.js` and does not assert `mail.js`.

## 4. Backend findings

| Check | Result |
| --- | --- |
| Cognito access token and `admin` group | **PASS.** `CognitoJwtVerifier` requires group `admin`. Allow returns `hasAdmin: "true"`. |
| HTTP 403 for an authenticated non-admin | **PASS in source.** A missing group returns `isAuthorized: false`, which HTTP API maps to 403. The API handler also returns 403 when `hasAdmin` is present and not `"true"`. A missing claim returns 401. Live API Gateway was not called. |
| Input validation | **PASS.** Host, ports 465 and 587, username, password length, sender id, allowlist size 50, and exact key sets are checked. Unknown keys are rejected. |
| SMTP isolation | **PASS.** The admin route invokes the mail function. A test send reads the stored password inside the mail function. A send payload that includes `password` is rejected. |
| Connection test | **PASS.** `action: "verify"` calls Nodemailer `verify` and does not call `reserveTestSend`. |
| Test email | **PASS.** Any syntactically valid recipient is accepted. The allowlist helper is not called. The message text says it is not a campaign. |
| SMTP-accepted meaning | **PASS.** Status becomes `smtp-accepted` only after a successful test send. A connection test does not change it. Older `verificationStatus: verified` is read as `smtp-accepted` and is not treated as domain ownership. |
| Sender email change | **PASS.** A changed `fromEmail` sets `smtpTestStatus` to `untested` and clears `smtpAcceptedAt`. A name-only edit keeps the status. |
| SMTP error redaction | **PASS in source.** Failures return `rejected` or `smtp_failed`. Logs keep a safe error name. Payloads containing `password`, `message`, or `response` are dropped. A unit test uses a provider string that contains the password and asserts it is absent from the result and the info log. |
| Rate limits | **PASS in source.** Defaults are 5 per admin and 3 per recipient in a rolling 15 minutes, reserved together. |
| Failed test send consumes the reservation | **PASS in source, WARNING for tests.** `reserveTestSend` runs before `mail.send`. A thrown send is caught and returned as `rejected` without rolling the reservation back. No test asserts that a failed send still occupies the slot. |
| Connection tests and quota | **PASS.** Covered by `does not count a connection test`. |
| Test sends and campaign analytics | **PASS for Phase 1.** A test row is `pk=TEST`. There is no campaign metrics writer. |
| Campaign sending endpoint | **PASS.** `matchMarketing` recognises only the six settings, sender, and allowlist actions. `campaignRecipientAllowed` is not called by a handler. |

`campaignSending` only describes the saved list: empty is `blocked`, otherwise `restricted`. It does not send mail.

Nodemailer timeouts are 4 seconds. The mail function timeout is 8 seconds and the admin function timeout is 15 seconds. API Gateway integration timeout is 15 seconds.

**WARNING.** Credential replacement and the settings write are two calls. A failed credential write returns 503 before settings are saved. A successful credential write followed by a failed settings write can leave the new password stored against the previous host and username until a later save succeeds.

Marketing source files do not reference Secrets Manager.

## 5. Frontend findings

`AdminGate` uses `restoreSession`, which treats a token without the Cognito `admin` group as `unapproved` and does not open the panel. When the API is configured, a health response of `forbidden` also blocks the panel. Marketing calls send the access token and treat 401 and 403 as unauthorised.

| Check | Result |
| --- | --- |
| Admin-only use | **PASS in source.** The panel gate and the API authoriser both require the admin group. `currentAccessToken` itself does not re-check the group; the gate and the API do. |
| Password never returned | **PASS.** The client rejects an overview or settings object that contains `password`. The password field is `type="password"` and is cleared after a successful save. |
| Blank password keeps the stored password | **PASS.** A blank field omits `password` from the POST. The success text says the saved password was kept. |
| New password replaces it | **PASS.** A typed password is posted and the success text says it was replaced. |
| SMTP accepted wording | **PASS.** The board says SMTP accepted means the server accepted a test message, and that this is not ownership, SPF, DKIM, or provider verification. The status label is `SMTP accepted` or `Not tested`. |
| Sender editing | **PASS.** Edit posts `fromName` and `fromEmail` only. The client rejects a sender object that contains `verificationStatus`. |
| Email change clears accepted status | **PASS in the API.** The UI states that changing the email clears the status. The reset itself is server-side. |
| Test email to any valid address | **PASS.** The recipient field is not filtered by the allowlist. The copy says a test can go to any address. |
| Rate-limit errors | **PASS in source.** HTTP 429 and error `rate_limited` render “Too many test messages were sent. Wait 15 minutes and try again.” The frontend test file does not exercise that message. |
| No premature campaign controls | **PASS.** The allowlist form saves addresses. Its copy says campaign sending is not implemented. There is no campaign send control. |

The marketing UI is local and untracked. This audit did not build or publish the site.

## 6. IAM findings

Local comparison only. No AWS call was made in this audit. The earlier attachment to `occasionfun-cloudformation-demo` was not rechecked here.

| Check | Result |
| --- | --- |
| Demo execution policy matches the recovered baseline | **PASS.** `occasionfun-cloudformation-demo-execution-policy.json` has 26 statements and 8,759 compact characters, and `JSON.stringify` equals `PolicyDocument` in `DEMO_EMAIL_MARKETING_LIVE_INLINE_POLICY_RAW.json`. |
| Marketing policy statements | **PASS.** Exactly `DemoMarketingTables`, `DemoMarketingMailRole`, `DemoMarketingMailPassRole`, `DemoMarketingMailFunction`, `DemoMarketingMailLogs`. |
| Demo scope | **PASS.** Resources are the three demo marketing tables, `occasionfun-co-uk-demo-marketing-mail` role and function, and that function’s log group, all in `eu-west-2` account `796174527529`. |
| PassRole | **PASS.** `iam:PassRole` is limited to that role and `iam:PassedToService` `lambda.amazonaws.com`. |
| No `DeleteTable` grant | **PASS.** The marketing policy has no data-plane action and no `dynamodb:DeleteTable`. The execution document still has a `Deny` whose action list includes `dynamodb:DeleteTable`. |
| No credential data-plane on the execution role | **PASS.** The marketing managed policy’s actions are table administration, the mail role lifecycle, PassRole, the mail function lifecycle, and the log-group lifecycle. |
| Analytics measure preserved | **PASS.** The execution document has no `lambda:CreateFunction` deny. `occasionfun-cloudformation-demo-analytics-tables-policy.json` still allows `lambda:CreateFunction` on `occasionfun-co-uk-demo-analytics-measure`. |
| No production resource in the marketing policy | **PASS.** The document contains no `prod` name and no `*` resource. The log resource is the log group ARN, without a `:log-stream:` suffix. |

**WARNING.** `logs:DescribeLogGroups` is absent. That action has no resource-level ARN. CloudFormation may call it while creating `MarketingMailLogGroup`. This audit did not create a change set, so that call was not observed. Do not add `Resource: "*"` without a separate review.

The analytics policy file still contains a `:log-stream:` resource on the measure log group. It was not edited.

## 7. Demo and production isolation

Demo rendering keeps the marketing region. Production rendering removes the admin region, the analytics region, and the marketing region, then fails if a marketing table, function, role, or environment name remains. Marketing additions are allowed by `assert-safe-change-set.mjs` only when the environment is `demo`.

`scripts/deploy-contact-stack.sh` pins demo to `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo` and production to `arn:aws:iam::796174527529:role/occasionfun-cloudformation-production`. Each environment rejects the other role. The Windows script has the same pair of checks. `scripts/import-demo-analytics-tables.sh` uses the demo role and stops if the production role is supplied. It is an analytics import script, not a marketing deploy.

Commands and workflows that can deploy production, none of which were run:

- GitHub Actions job `deploy-production` in `.github/workflows/ci-cd.yml`, only on a push to `main` when `vars.PRODUCTION_DEPLOYMENTS_ENABLED` is `true`, using the `production` environment.
- That job runs `bash scripts/deploy-contact-stack.sh --environment prod --stack-name occasionfun-co-uk-prod-contact --role-arn arn:aws:iam::796174527529:role/occasionfun-cloudformation-production`.
- The same script, or `scripts/deploy-contact-stack-windows.mjs`, if someone passes `--environment prod`.
- An unguarded `sam deploy` of `template.production.yaml` outside those scripts.

The production job prints that Amplify, site publish, and DNS are left unchanged.

A push to branch `demo` runs job `deploy-demo`, which builds `template.demo.yaml`, stages the admin bundle, runs `sam build`, and calls `deploy-contact-stack.sh` for stack `occasionfun-co-uk-contact`. It then publishes the demo Amplify branch. The current marketing changes are uncommitted, so a push of the existing commits would not include them. Committing the template and pushing `demo` would start that deploy.

## 8. Automated test results

All of these passed. No test was edited.

| Command | Result |
| --- | --- |
| `npx vitest run tests/marketing-iam.test.ts tests/marketing-boundary.test.ts tests/demo-iam-reconciliation.test.ts tests/demo-cloudformation-execution-policy.test.ts tests/deployment-safety.test.ts tests/admin-marketing.test.tsx tests/admin-identity-template.test.ts tests/admin-api-protection.test.ts tests/admin-bundle-stage.test.ts` | 9 files, 79 tests passed |
| `npm test` in `infra/admin` | 5 files, 83 tests passed |
| `npx vitest run` in `infra/contact-api` | 4 files, 41 tests passed |
| `npm run typecheck` at the repository root | passed |
| `npm run typecheck` in `infra/admin` | passed |
| `npm run typecheck` in `infra/contact-api` | passed |

Admin marketing tests cover password replacement, blank-password retention, connection verification without an admin read, test send outside the allowlist, sender-email status reset, rate-limit audit, absence of a campaign route, and 401/403 claim handling. Mail tests cover the 5 and 3 limits, concurrent reservation, connection tests not consuming quota, and redaction.

`tests/admin-bundle-stage.test.ts` asserts that `handler.js` is copied and that the contact bundle is unchanged. It does not require `mail.js`, so the passing suite does not detect the packaging gap.

## 9. File-by-file notes

- `infra/admin/src/marketing-mail-entry.ts` — exports `handler`, which is the `mail.handler` entry. It returns `rejected` when either table name is missing.
- `infra/admin/src/marketing-mail.ts` — Nodemailer transport with TLS on 587, implicit TLS on 465, and file and URL access disabled.
- `infra/admin/src/marketing-rate-store.ts` — conditional transactional puts. This is the live atomic path; tests substitute memory.
- `infra/admin/src/marketing-policy.ts` — allowlist helper for a future delivery path. Phase 1 does not call it.
- `scripts/stage-admin-bundle.mjs` — copies `handler.js` only. This is the deployment blocker.
- `infra/contact-api/template.yaml` — marketing resources are demo-scoped and separated from the contact secret. The mail function and the admin function share `admin-dist/`.
- `infra/iam/occasionfun-cloudformation-demo-execution-policy.json` — unchanged relative to the recovered live document.
- `infra/iam/occasionfun-cloudformation-demo-marketing-policy.json` — five reviewed statements, demo ARNs only.

## 10. Blockers and warnings

**BLOCKER**

- The marketing mail Lambda source exists and builds to `dist/mail.js`, but demo packaging copies only `handler.js`. A demo stack update would publish `occasionfun-co-uk-demo-marketing-mail` without its handler file. Connection tests and test emails would fail at invoke.

**WARNINGS**

- `logs:DescribeLogGroups` is not granted. A future change set might fail on the mail log group. That was not executed here.
- DynamoDB transaction permissions were not invoked in AWS. The code uses conditional `Put` inside `TransactWriteItems`, and the mail role allows `GetItem` and `PutItem` on the rate table.
- No test proves that a failed SMTP send keeps the reserved rate-limit slot, although the handler reserves before send and does not roll back.
- Credential write and settings write are not one transaction.
- Frontend rate-limit copy is implemented and not covered by `tests/admin-marketing.test.tsx`.
- SMTP delivery, API Gateway authoriser responses, and the attached IAM policy were not exercised live in this audit.

**NOT IMPLEMENTED — outside Phase 1**

- Campaign sending, campaign analytics, unsubscribe, contact import, templates, and a delivery worker.
- Enforcement of `campaignRecipientAllowed` on a send path. The helper and the stored status exist for a later phase.

## 11. Remediation

1. Extend `stageAdminBundle` so `infra/contact-api/admin-dist/mail.js` is copied from `infra/admin/dist/mail.js` together with `handler.js`.
2. Add a staging test that fails when `mail.js` is absent, and add the same check to the demo CI package confirmation, including the SAM build output for `MarketingMailFunction`.
3. Add a mail-handler test where `send` throws and a later reservation sees the consumed slot.
4. Leave the execution policy, the marketing policy, trust policies, and the production role unchanged.
5. If a later change set fails because CloudFormation calls `logs:DescribeLogGroups`, stop and review that permission separately. Do not add a `*` resource during packaging work.
6. Do not commit or push branch `demo` until the mail bundle is staged. A push to `demo` starts `deploy-demo`.

## 12. Final verdict

**NOT READY**

The application behaviour reviewed for Phase 1 is present in source and covered by the local suites above. Demo deployment is incomplete until the mail bundle is staged with the admin bundle. No deployment was performed, and this audit does not sign off live AWS behaviour.
