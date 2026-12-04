# PHASE 1 EMAIL MARKETING SECURITY REVIEW

Audit only. No application file was changed, no test was executed, and no AWS or CloudFormation command was run for this review. Live account state, live IAM attachments, and a deployed Demo UI were not observed. Statuses below are from the repository as it exists in the working tree.

Recommendation: do not sign off Phase 1 for use with a real SMTP password, and do not start Phase 2, until the required corrections in section 14 are accepted or fixed. Demo/production template isolation and separation from the contact SMTP secret do pass on the evidence in this repository.

## 1. Executive Summary

Phase 1 stores marketing SMTP settings, including the password, as a normal item in a Demo-only DynamoDB table. The API does not return that password. Table SSE is enabled, but that only encrypts bytes at rest. Any principal with `dynamodb:GetItem` receives the password in plaintext. In this template the only such principal is the existing demo admin API role, which also reads the leads table.

"Verified" means Nodemailer accepted one test message. It does not prove the sender owns the address or that the domain has SPF, DKIM, or provider verification.

`campaignRecipientAllowed` exists and its unit behaviour matches the agreed rule, including "empty allowlist blocks every campaign recipient". No request handler calls it. There is no campaign-send route. The allowlist currently changes a status string, not a send decision.

Test email can go to any valid address. That matches the agreed rule. There is no application rate limit. The shared admin API throttle is burst 20 and rate 10.

The marketing table, routes, and permissions sit in demo-only template regions that the production renderer removes. The separate customer-managed IAM policy is not referenced by the deploy scripts or CI. This review cannot say whether anyone has attached it in AWS.

## 2. Files Reviewed

Phase 1 sources, read in full:

- `infra/admin/src/marketing-policy.ts`
- `infra/admin/src/marketing-input.ts`
- `infra/admin/src/marketing-store.ts`
- `infra/admin/src/marketing-mail.ts`
- `infra/admin/src/marketing-routes.ts`
- `infra/admin/test/marketing.test.ts`
- `src/lib/admin/marketing-api.ts`
- `src/components/admin/panel/MarketingBoard.tsx`
- `tests/admin-marketing.test.tsx`
- `tests/marketing-iam.test.ts`
- `infra/iam/occasionfun-cloudformation-demo-marketing-policy.json`

Related architecture, relevant sections:

- `infra/admin/src/routes.ts`
- `infra/admin/src/http.ts`
- `infra/admin/src/authorize.ts` (authorizer context established from the existing admin pattern; marketing does not re-check the JWT)
- `infra/contact-api/template.yaml`
- `scripts/render-contact-template.mjs`
- `scripts/assert-safe-change-set.mjs`
- `scripts/deploy-contact-stack-windows.mjs`
- `infra/iam/occasionfun-cloudformation-demo-execution-policy.json` was not edited by Phase 1 and was not re-hashed in this audit
- `src/components/admin/panel/AdminPanel.tsx`
- `src/components/admin/panel/modules.ts`
- `src/lib/admin/api.ts` is the enquiry client. Marketing uses `src/lib/admin/marketing-api.ts`. This audit did not treat `api.ts` as a marketing client.
- `.github/workflows/ci-cd.yml`

Also checked by search: no marketing module references `SMTP_SECRET_ARN`, the leads table, or `campaignRecipientAllowed` outside the policy file and its unit test.

Not verified locally: the live demo stack, whether the customer-managed policy is attached, whether an SMTP password has been saved, and the admin UI in a browser. This audit did not re-run the unit tests.

## 3. SMTP Password Security

### A1. Where the password is stored

Status: PASS for "separate DynamoDB item". FAIL if the expectation is a secret store.

The password is the `password` attribute on item `pk=SETTINGS`, `sk=CURRENT` in table `occasionfun-co-uk-demo-marketing-settings`.

`infra/admin/src/marketing-store.ts` lines 180-193 write it with `PutItem`. `settingsFrom` lines 110-130 read it back as a string. `publicSettings` lines 132-146 omit it and return `passwordSet: settings.password.length > 0`.

### A2. Encrypted at rest

Status: PARTIAL.

`infra/contact-api/template.yaml` lines 1209-1210:

```yaml
      SSESpecification:
        SSEEnabled: true
```

There is no `SSEType` and no KMS key. In CloudFormation that is DynamoDB-owned AES-256 encryption of the stored item. It is not field-level encryption and not a customer-managed key. DynamoDB still returns the attribute in plaintext to a caller allowed `dynamodb:GetItem`. Point-in-time recovery is enabled (lines 1207-1208), so a replaced password remains recoverable from backups for the PITR window. This audit did not inspect live backups.

Effective control is IAM, not encryption. The data-plane policy is only on `AdminApiRole` (`RoleName: occasionfun-co-uk-demo-admin-api`, template lines 358-404). That role's `marketing-settings` policy allows `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, and `Query` on `MarketingSettingsTable.Arn` only. The same role's `existing-leads-enquiries` policy can query and update the leads table. No other function policy in this template references `MarketingSettingsTable`.

Account principals outside this template were not inspected. A live IAM user with `dynamodb:GetItem` on that table would also see the password. That cannot be confirmed or ruled out from the repository.

### A3. Which Lambdas can read or write the table

Status: PASS for the template scope.

Only `AdminApiFunction` (`occasionfun-co-uk-demo-admin-api`) has a role policy on the table. The seven marketing `AWS::Lambda::Permission` resources allow API Gateway to invoke that same function. They do not grant DynamoDB access.

### A4. Can an API response expose the password

Status: PASS in the handler that was read, with one caveat.

`publicSettings` does not copy `password`. `safeResult` in `marketing-routes.ts` lines 101-108 stringifies the body and, if any stored or supplied secret of length 8 or more appears in that JSON, logs `secret_in_response` and returns 500 without the body. The client also rejects a body or settings object that contains a `password` key (`marketing-api.ts` lines 114 and 133).

Caveat: `safeResult` looks for a substring. A password that happens to be contained in the host or username can force a false 500. A password shorter than 8 characters cannot be stored by `passwordValue`, so the length check matches the validator.

### A5. Logs, exceptions, audit, tests, error responses

Status: PARTIAL.

Handled SMTP failures use `safeErrorName` (`marketing-input.ts` lines 93-96), which returns only an identifier matching `^[A-Za-z][A-Za-z0-9_]{0,40}$`. `logEvent` (`http.ts` lines 26-54) writes request id, route, status, and optional error name or code. It does not accept a body. Audit targets are `password_replaced`, `password_kept`, the host, or the recipient, not the password (`marketing-routes.ts` settings and test handlers). The unit test fixture is the literal `mailbox-secret-value` and asserts it is absent from the HTTP body and from audit JSON.

Unhandled exceptions are rethrown by `routes.ts`. This audit did not prove that an AWS SDK error could not include the item, including the password, in the Lambda runtime log. Nodemailer is created without a `logger` or `debug` flag (`marketing-mail.ts` lines 23-38). The password is passed only as `auth.pass`.

### A6. Blank password keeps the existing password

Status: PASS.

`passwordValue` returns `null` for `undefined` or `""` (`marketing-input.ts` lines 37-38). The settings handler uses `input.password ?? current?.password ?? ""` (`marketing-routes.ts` lines 188-190). If both are missing it returns 400 `invalid_settings` and does not write. The client omits `password` when the field is empty (`marketing-api.ts` lines 210-212).

A whitespace-only string of length 8 or more is a replacement, not a keep. That is a gap, not a leak.

### A7. Replacing the password

Status: PARTIAL.

The code path replaces the stored password when `input.password` is a string. The unit test covers "omitted password is kept". It does not send a second, different password and assert the stored value changed. This audit did not execute the test.

### A8. Another route

Status: PASS inside this codebase.

Enquiry handlers do not call the marketing store. Marketing handlers do not read `LEADS_TABLE_NAME`. Direct Lambda invoke is a separate issue: `adminAccess` (`routes.ts` lines 98-102) trusts `authorizer.lambda.hasAdmin === "true"` and does not verify the JWT again. The function resource policy allows API Gateway on the named routes. This repository does not show which other IAM principals can call `lambda:InvokeFunction` on `occasionfun-co-uk-demo-admin-api`. A direct invoke that forges that context would be treated as an administrator. That trust model existed before marketing. Marketing raises its impact because this function can now read the password and send mail.

### A9. Separate from the contact SMTP secret

Status: PASS.

Contact functions reference `SMTP_SECRET_ARN` (`template.yaml` around lines 158 and 195). `AdminApiFunction` environment sets `MARKETING_TABLE_NAME` and does not set `SMTP_SECRET_ARN`. Marketing mail uses the settings object. No marketing source imports the contact secret.

## 4. Sender Verification

### B1. How a sender becomes verified

Status: PASS as a description of the code. The meaning is SMTP acceptance, not ownership.

`POST /marketing/senders` creates `verificationStatus: "unverified"` (`marketing-routes.ts` sender-create). `POST /marketing/settings/test-email`, after `mail.send` resolves, writes `verificationStatus: "verified"` and `verifiedAt` (lines 297-303).

### B2. Does a successful test email mark it verified

Status: PASS. Yes. That is the only writer of `verified` found in the marketing sources.

### B3. Does SMTP acceptance prove ownership or authorisation

Status: FAIL.

`transport.verify` and `sendMail` prove the configured mailbox login was accepted and the server accepted a message with that From header. They do not prove the From address is owned by OccasionFun or authorised for that mailbox. A mailbox can often send with a From address it does not own.

### B4. SPF, DKIM, domain, or provider verification

Status: NOT IMPLEMENTED.

No DNS lookup, no SES identity, no DKIM or SPF check, and no provider verification API exist in the marketing sources.

### B5. Changing the sender email

Status: PASS in the API. PARTIAL in the UI.

`sender-post` sets `verified` back to `unverified` when `fromEmail` changes (`marketing-routes.ts` lines 360-366). The screen has Add and Remove only (`MarketingBoard.tsx` lines 252-277). An administrator cannot change the email from the current UI. The API can.

### B6. Manual verification

Status: PASS.

`readSenderInput` allows only `fromName` and `fromEmail`, or `remove` alone (`marketing-input.ts` lines 56-68). `verificationStatus` is not an accepted key. There is no route that sets verified without a successful test send.

### B7. Can a campaign select an unverified sender

Status: NOT IMPLEMENTED.

There is no campaign route and no sender selector for a campaign. Nothing in Phase 1 forces a future worker to read `verificationStatus`. An unverified sender cannot be selected today because campaign sending does not exist.

The UI label "Verified" (`MarketingBoard.tsx` line 238) and the success copy "Sender saved. Send a test message to verify it." overstate what the flag means.

## 5. Test Email Security

Agreed rule, confirmed in code: a test may go to any valid address. The allowlist is not applied.

### C1. Any valid address

Status: PASS.

`test-email` (`marketing-routes.ts` lines 253-316) does not call `campaignRecipientAllowed`. The unit test sends to `anyone@example.net` with an empty allowlist and expects success, then expects `campaignRecipientAllowed([], "anyone@example.net")` to stay false.

### C2. Recipient validated

Status: PASS.

`readTestEmailInput` requires `to` to pass `isEmailAddress` and `senderId` to be a UUID (`marketing-input.ts` lines 83-90).

### C3. Sender validated

Status: PASS.

The handler loads the sender and returns 400 `invalid_settings` if it is missing. The From name is restricted at save time to exclude quotes and angle brackets (`marketing-input.ts` line 66), which blocks the obvious header injection in the display name.

### C4. Rate limiting

Status: PARTIAL.

`template.yaml` lines 772-774 set `ThrottlingBurstLimit: 20` and `ThrottlingRateLimit: 10` on the whole admin API, not on this route. There is no per-admin, per-recipient, or per-sender counter in the marketing code.

### C5. Repeated requests

Status: FAIL for abuse prevention.

An authorised administrator can call the route until the shared API throttle responds. Each success sends one SMTP message. A compromised admin session can use the saved mailbox as a relay to arbitrary recipients, up to that throttle.

### C6. Audited

Status: PASS.

Success and failure write an audit item with action `test-email`, outcome, and `target` set to the recipient. They also write a `TEST` item. GET settings does not return TEST items (`marketing-store.ts` `listAudit` / `listSenders` query `pk` of `AUDIT` and `SENDER` only).

### C7. Passwords and SMTP response details

Status: PARTIAL.

The handled path returns `safeErrorName` only. The password is not written to the audit item. This audit did not capture a live Nodemailer error, so it cannot prove a provider's response text never reaches CloudWatch if the exception is thrown outside that catch.

### C8. Excluded from campaign analytics

Status: PASS for Phase 1.

There is no campaign analytics module. The test record uses `pk: "TEST"` and is not part of the settings response. The unit test expects `body.tests` to be undefined.

### C9. Can a test trigger a campaign send

Status: PASS.

`mail.send` sends the one message passed to it. Subject is fixed as `[DEMO] OccasionFun marketing test`. There is no campaign worker, queue, or EventBridge rule for marketing in the template region that was read.

## 6. Campaign Allowlist Enforcement

### D1. Location

`campaignRecipientAllowed` is `infra/admin/src/marketing-policy.ts` lines 25-29.

### D2. Behaviour

Status: PASS for the function. The following is what the function does, confirmed by reading it. The unit test covers empty, case-insensitive match, and non-match. It does not cover an invalid address or duplicate entries.

| Case | Result |
| --- | --- |
| Empty allowlist | `false` for every recipient |
| Address present after trim and lowercasing | `true` |
| Address absent | `false` |
| Upper or lower case | compared after `toLowerCase` |
| Invalid address | `false` because `isEmailAddress` fails |
| Duplicate entries | `some()` still returns true once; the write path dedupes (`marketing-input.ts` lines 71-79) |

`campaignSending` returns `blocked` when the list is empty and `restricted` otherwise. That string is what GET settings returns. It is not a send gate.

### D3. Backend enforcement

Status: PARTIAL.

The function is not called from `marketing-routes.ts` or any other handler. Search hits are the definition, the unit test, and the comment. Empty allowlist therefore blocks nothing that sends, because nothing in Phase 1 sends a campaign.

### D4. Future bypass

Status: FAIL as a guarantee.

A future route or worker can send without calling the function. There is no shared send helper that refuses when the function returns false.

### D5. Unauthorised modification

Status: PASS for the HTTP path.

`POST /marketing/allowlist` is behind the same authorizer and `hasAdmin` check as the other marketing routes. Direct Lambda invoke is the caveat in A8.

### D6. Validation and audit

Status: PARTIAL.

The body must be `{ emails: string[] }`, at most 50, each a valid address. Duplicates are collapsed and addresses are lowercased. Invalid input returns 400 and does not write. The audit target is the count, for example `3`, not the before and after addresses (`marketing-routes.ts` allowlist handler).

### D7. Frontend-only check

Status: PASS.

The UI copy explains the rule (`MarketingBoard.tsx` lines 210-214). It does not decide delivery. There is no campaign send button.

## 7. API Authentication and Validation

Every marketing route is dispatched from `routes.ts` after `adminAccess`. Missing `hasAdmin` returns 401. Any other value returns 403 (lines 98-102 and the auth block above the handlers). OpenAPI sets `AdminAccessTokenAuthorizer` on each marketing path (`template.yaml` lines 652-681 and the following sender and allowlist paths). Authorizer result TTL is 0 (line 771). CORS on the admin API allows `GET, POST, PATCH, OPTIONS` (line 594). Contact API methods stay `POST` and `OPTIONS`.

`marketingApi` returns 400 `invalid_settings` for a bad body, 503 `marketing_unavailable` when the table name is missing, and uses `safeResult` on success. GET settings does not write an audit record. POST handlers do.

| Route | Auth | Validation | Sensitive fields | Audit |
| --- | --- | --- | --- | --- |
| GET `/marketing/settings` | Authorizer plus `hasAdmin` | None beyond auth | `passwordSet` only; username is returned | No write |
| POST `/marketing/settings` | Same | `readSmtpInput` | Password omitted | `password_replaced` or `password_kept` |
| POST `/marketing/settings/test-connection` | Same | `readSmtpInput`; does not save | Password omitted; `connected: true` added | host, not password |
| POST `/marketing/settings/test-email` | Same | `readTestEmailInput`; sender must exist | Recipient is in the audit target | `test-email` |
| POST `/marketing/senders` | Same | name and email; starts unverified; max 20 | No password | `sender-create` |
| POST `/marketing/senders/{senderId}` | Same | UUID path; update or remove | No password | `sender-update` or `sender-remove` |
| POST `/marketing/allowlist` | Same | `readAllowlistInput` | Addresses are returned because they are the allowlist | count only |

No `POST /marketing/campaigns` route exists. The unit test calls that path and expects 404. That expectation is in source. It was not re-run for this audit.

Username, sender addresses, allowlist addresses, and audit actor `sub` values are returned to any administrator. That is intentional and still sensitive.

## 8. DynamoDB and IAM

### F1. Table

Status: PASS for identification.

Logical ID `MarketingSettingsTable`, name `occasionfun-co-uk-demo-marketing-settings`, inside `# BEGIN DEMO MARKETING RESOURCES` (`template.yaml` lines 1186-1213). Condition `DeployAdminApi`. `DeletionPolicy` and `UpdateReplacePolicy` are `Retain`. Keys `pk` and `sk`, both strings. Billing `PAY_PER_REQUEST`.

### F2. Encryption, billing, TTL, PITR

Status: PARTIAL. See A2.

TTL attribute is `expiresAt`, enabled. Settings, senders, and the allowlist do not set `expiresAt`, so they do not expire. Audit and TEST items set `expiresAt` to about 365 days (`marketing-store.ts` `addAudit` / `addTest`).

### F3 and F4. Lambdas, actions, ARNs

Status: PASS for the template.

`AdminApiRole` policy `marketing-settings` (lines 393-404): `dynamodb:GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query` on `!GetAtt MarketingSettingsTable.Arn`. No index ARN. `DeleteItem` is used for sender removal, so it is broader than a settings-only writer needs. There is no `Scan` and no `secretsmanager` action on this role.

### F5. Broader than necessary

Status: PARTIAL.

`Query` and `DeleteItem` are used. `UpdateItem` is allowed and the store uses `PutItem` for the writes that were read. `UpdateItem` is unused by the marketing store. The role still has leads access, which is pre-existing and now shares a process that also holds the marketing password in memory during a request.

### F6. Contact SMTP secret

Status: PASS in this template.

The marketing policy and the admin role do not include `secretsmanager:GetSecretValue`. Contact functions keep that action on the contact secret.

### F7. Leads table

Status: PASS for marketing code. The shared role can still read and update leads. Marketing TypeScript does not query it.

### F8. Customer-managed policy

Status: PASS for what the file permits.

`infra/iam/occasionfun-cloudformation-demo-marketing-policy.json` has one statement, `DemoMarketingSettingsTable`. It allows `CreateTable`, describe calls, `UpdateTable`, backup and TTL updates, `ListTagsOfResource`, and `TagResource` on `arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-demo-marketing-settings` only. It does not allow `DeleteTable`, data-plane `GetItem` or `PutItem`, Secrets Manager, the leads table, SQS, or a production table.

### F9. Not attached to the production role

Status: PARTIAL. Confirmed only in the repository.

No workflow or deploy script references this file. CI builds and tests `infra/admin` and renders the production template. It does not call `iam:AttachRolePolicy` for this document. The production role name does not appear in the file. Whether the policy is attached in account `796174527529` was not checked, because this audit did not call AWS.

## 9. Demo/Production Deployment Safety

### G1. Demo-only region

Status: PASS.

The table and the seven invoke permissions are between `# BEGIN DEMO MARKETING RESOURCES` and `# END DEMO MARKETING RESOURCES`. `MARKETING_TABLE_NAME`, the OpenAPI paths, and the admin role policy sit inside the existing demo admin region, which the production renderer also removes.

### G2. Production renderer

Status: PASS in source.

`scripts/render-contact-template.mjs` lines 182-186 delete that region. Lines 233-236 then reject a production render that still contains `MarketingSettingsTable`, `occasionfun-co-uk-demo-marketing-settings`, `MARKETING_TABLE_NAME`, or `/marketing/settings`. `tests/deployment-safety.test.ts` and `infra/contact-api/test/template-environment.test.ts` assert this. They were not re-run in this audit.

### G3. Change-set checker

Status: PASS in source.

`MARKETING_UPDATE_ADDITIONS` (`scripts/assert-safe-change-set.mjs` lines 67-76) lists the table and seven permissions. `marketingAdditionsAllowed` returns true only when `environment === "demo"` (lines 86-88 and 106-108). An omitted environment or production does not allow those adds.

### G4. Windows script

Status: PASS for "uses the checker and does not execute".

`scripts/deploy-contact-stack-windows.mjs` lines 655-669 call `inspectChangeSet` with `environment: "demo"` and, on failure, delete the unexecuted change set. The script still does not execute the change set. `reviewAnalyticsReportChangeSet` remains defined and is not on this path. This audit did not run the script.

### G5. Anything that could enter production

Status: PASS for the current markers.

A resource placed outside both the demo admin region and the demo marketing region would survive rendering. The marketing resources that were read are inside those regions. The contact `SmtpSecretArn` output remains for both environments. That is pre-existing and is not a marketing credential.

### G6. No AWS command for this audit

Status: PASS.

This review used file reads and `git status`, `git diff --stat`, `git diff --check`. It did not call AWS, CloudFormation, or the deploy scripts.

## 10. Frontend Review

### H1. Navigation

Status: PASS.

`src/components/admin/panel/modules.ts` lines 50-52 label the item "Email Marketing" with summary "Marketing SMTP, sender identities, and the demo campaign allowlist." `AdminPanel.tsx` line 159 renders `Marketing` for that id. Lines 328-342 show `MarketingBoard` only when health is `ok` and an unauthorised callback exists. Otherwise the panel says the API is not available.

### H2. Load and save

Status: PASS in source. The browser flow was not exercised.

Load calls `fetchMarketingSettings` (`MarketingBoard.tsx` lines 53-67). Save posts host, port, username, and the password only when the field is non-empty (lines 117-128).

### H3. Password field

Status: PASS.

The input is `type="password"` with `autoComplete="new-password"` (lines 169-177). A successful overview clears it (`setPassword("")` at line 84). The placeholder says a saved password stays unless replaced (line 175).

### H4. Senders

Status: PARTIAL.

Add and remove are implemented. There is no edit form. The sentence "Changing the email clears verification" describes API behaviour the screen does not offer.

### H5. Connection test and test email

Status: PASS in source.

Connection test posts the form, including a typed password when present, and tells the user no message was sent (lines 185-197). Test email posts `to` and `senderId` only (lines 280-311). It does not post the password.

### H6. Allowlist

Status: PASS in source.

A textarea, one address per line, posts through `saveMarketingAllowlist`. Copy distinguishes an empty list (blocked) from a non-empty list (future campaign sending).

### H7. Loading, error, success

Status: PARTIAL.

Loading and a generic load error are shown (lines 136-138). Save, test, and allowlist failures use the API error through `problemMessage`. The initial load error does not show the server error code. Success copy is set after `result.status === "ok"`.

### H8. Password after save

Status: PASS in the client that was read.

The field is cleared. The client does not write the password to `localStorage`. `readOverview` and `readSettings` drop a response that contains `password`. The typed value remains in React state until a successful overview. It is sent on the HTTPS request, which is required to save it.

### H9. Misleading wording

Status: FAIL for the verification label.

"Verified" means a test send was accepted. The allowlist sentences correctly say campaign sending is not built yet. "Sender saved. Send a test message to verify it." should not be read as domain or ownership verification.

The component test checks the blank password field, the placeholder, the blocked-allowlist sentence, and that `mailbox-secret-value` is not displayed. It does not click Save, Test connection, Add sender, or Send test email.

## 11. Test Coverage and Missing Tests

This audit did not run the tests. The following is what the source asserts.

Runtime behaviour that is tested in `infra/admin/test/marketing.test.ts`:

- Empty allowlist: `campaignRecipientAllowed` is false.
- Case-insensitive match and a non-matching address.
- Password is stored on the Dynamo item and absent from the HTTP body.
- Omitted password is kept.
- Test email to `anyone@example.net` succeeds with an empty allowlist, marks the sender verified, does not return `tests`, stores a TEST row, and still leaves that address blocked for a campaign.
- `POST /marketing/campaigns` returns 404.
- Missing `hasAdmin` returns 401.
- Audit JSON does not contain the fixture password.

`tests/admin-marketing.test.tsx` renders the board with a mocked API. It does not submit forms.

`tests/marketing-iam.test.ts` reads the JSON policy file and checks actions and the table ARN. That is a file-content test, not a live IAM evaluation.

`tests/deployment-safety.test.ts` calls `findUnsafeChanges` and checks that marketing additions are allowed only for `environment: "demo"`. `template-environment.test.ts` renders the production template and expects the marketing names to be absent. Those are runtime checks of the renderer and the checker, not string searches alone. They were not re-executed here.

Not tested:

- A second, different password replaces the first.
- `hasAdmin: "false"` returns 403 on a marketing route.
- Whitespace-only password.
- Invalid recipient, oversize body, or unknown JSON keys.
- A client-supplied `verificationStatus` is rejected.
- Changing `fromEmail` clears verification.
- Nodemailer `error.message` is not returned or logged.
- Application rate limit. None exists, so there is no test.
- Invalid email and duplicate allowlist entries through `campaignRecipientAllowed` or the route.
- The frontend save, connection-test, and test-email clicks.
- Live attachment of the customer-managed policy.

The test-email bypass of the allowlist is a real handler test with a fake mailer. Campaign blocking is a direct function call, not a route, because no campaign route exists.

## 12. Git Change Summary

Commands run: `git status --short`, `git diff --stat`, `git diff --check`. `git diff --check` exited 0 with no output.

`git diff` against HEAD is not a Phase 1 diff. The working tree already contained other uncommitted work. This review does not attribute those files to Phase 1.

Phase 1 files created in this working tree (untracked, so they have no diff against HEAD):

- `infra/admin/src/marketing-policy.ts`
- `infra/admin/src/marketing-input.ts`
- `infra/admin/src/marketing-store.ts`
- `infra/admin/src/marketing-mail.ts`
- `infra/admin/src/marketing-routes.ts`
- `infra/admin/test/marketing.test.ts`
- `src/lib/admin/marketing-api.ts`
- `src/components/admin/panel/MarketingBoard.tsx`
- `tests/admin-marketing.test.tsx`
- `tests/marketing-iam.test.ts`
- `infra/iam/occasionfun-cloudformation-demo-marketing-policy.json`

`infra/iam/` is untracked as a directory. Other files in that directory are not Phase 1 marketing code. This review did not treat them as part of the marketing implementation.

Phase 1 also edited tracked files that may contain earlier uncommitted edits in the same diff:

- `infra/admin/src/routes.ts`
- `infra/admin/package.json`
- `infra/admin/package-lock.json`
- `infra/contact-api/template.yaml` (the diff against HEAD is 289 lines and includes earlier uncommitted template work as well as the marketing region)
- `infra/contact-api/test/template-environment.test.ts`
- `scripts/render-contact-template.mjs`
- `scripts/assert-safe-change-set.mjs`
- `scripts/deploy-contact-stack-windows.mjs`
- `src/components/admin/panel/AdminPanel.tsx`
- `src/components/admin/panel/modules.ts`
- `tests/admin-api-protection.test.ts`
- `tests/admin-identity-template.test.ts`
- `tests/deployment-safety.test.ts`

`infra/admin/dist/` is untracked. A local esbuild during implementation rewrote `handler.js`. It is not source of record.

Unrelated modified files, not attributed to Phase 1: `.github/workflows/ci-cd.yml`, `.gitignore`, `DEPLOYMENT.md`, `infra/analytics/package.json`, `infra/contact-api/test/analytics-template.test.ts`, `scripts/amplify-public-env.mjs`, `scripts/assert-demo-analytics-template.mjs`, `scripts/deployment-targets.mjs`, `scripts/stage-analytics-bundle.mjs`, `src/app/cookies/page.tsx`, `src/app/layout.tsx`, `src/app/privacy/page.tsx`, `src/components/admin/panel/AggregateBoard.tsx`, `src/components/cookies/CookieBanner.tsx`, `src/content/policies.ts`, `src/lib/admin/api.ts`, `src/lib/analytics/index.ts`, `tests/admin-aggregate.test.tsx`, `tests/demo-analytics-template.test.ts`.

Unrelated untracked work includes analytics activity sources, visitor UI, consent and cookie files, docs, and `demo-api-parameters.yaml`.

Nothing was staged, committed, reset, or reverted.

`git diff --stat` summary for the whole dirty tree: 32 files changed, 1203 insertions, 159 deletions. That total mixes Phase 1 with the unrelated work above.

## 13. Critical Findings

1. The marketing SMTP password is a plaintext DynamoDB attribute. SSE protects the disk copy. `GetItem` returns the password to `occasionfun-co-uk-demo-admin-api`. PITR keeps older values.
2. "Verified" is set because `sendMail` resolved. It is not sender or domain authentication. The UI presents it as verification.
3. `campaignRecipientAllowed` is not called by any handler. Empty allowlist does not block a send, because campaign sending is not implemented. A later worker can ignore the function.
4. Test sends have no application cap. Any admin session can send to any valid address until the shared 10 requests/second admin throttle.
5. The customer-managed policy is the right shape for creating the table and is not attached by this repository. A future demo deploy will fail until an operator attaches it to the demo CloudFormation role only. Live attachment is unknown.
6. The admin Lambda trusts `hasAdmin` from the authorizer context. Marketing makes a forged direct invoke more serious. This was not newly introduced, and it is not proven reachable from the template alone.

## 14. Required Corrections

These are recommendations. This audit did not change code.

1. Accept in writing, or change, the decision that the password is a DynamoDB attribute readable by the demo admin role, including PITR. Table SSE is not a substitute for a secret store. Do not save a real mailbox password until that decision is explicit.
2. Rename or qualify the verified state so an administrator cannot read it as ownership, SPF, DKIM, or provider verification. Do not let Phase 2 treat the flag as permission to send a campaign.
3. Before any campaign send exists, put `campaignRecipientAllowed` inside the only send function and test that an empty list and an unlisted address cannot be sent. A comment and a status string are not enforcement.
4. Add a server-side cap on test sends per admin and per recipient before a real password is stored.
5. Add tests for password replacement, 403, email-change reset, rejected `verificationStatus`, invalid allowlist entries, and the absence of SMTP error text in the response.
6. Either add sender edit to the UI or remove the sentence that says changing the email clears verification.
7. Attach `occasionfun-cloudformation-demo-marketing-policy.json` only to the demo CloudFormation role, by an operator, before a demo deploy. Do not attach it to the production role. Confirm that in AWS separately. This audit did not do so.

## 15. Phase 1 Sign-off Recommendation

Do not sign off Phase 1.

The settings API, the password omission from responses, the contact-secret separation, and the demo/production template split are in good shape on the evidence in this repository. Those passes are not enough to approve storing a live credential or to start campaign sending.

Phase 2 should wait until findings 1, 2, and 3 in section 13 are either corrected or explicitly accepted, and until finding 4 has a server-side cap if a real mailbox will be used.

This audit did not deploy, did not call AWS, did not open the Demo admin UI, and did not re-run tests.

## CHATGPT REVIEW DATA

The complete current contents of the nine requested files follow in separate fenced blocks. They were copied from the working tree during this audit. Excerpts for the remaining files are in sections 3 to 10 with file paths and line numbers. Those files were not pasted in full because they also contain contact, analytics, and admin code that is outside Phase 1.

### marketing-policy.ts

```ts
/**
 * Demo campaign sending rule. Phase 1 stores the allowlist and enforces this
 * decision in code. No campaign sender is wired yet. Test messages do not use it.
 */

export type CampaignSending = "blocked" | "restricted";

const EMAIL =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function normaliseEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isEmailAddress(value: string): boolean {
  const email = normaliseEmail(value);
  return email.length <= 200 && !/[\r\n]/.test(email) && EMAIL.test(email);
}

export function campaignSending(emails: readonly string[]): CampaignSending {
  return emails.length === 0 ? "blocked" : "restricted";
}

/** An empty allowlist blocks every campaign recipient. A listed address is allowed. */
export function campaignRecipientAllowed(emails: readonly string[], recipient: string): boolean {
  if (emails.length === 0) return false;
  const target = normaliseEmail(recipient);
  if (!isEmailAddress(target)) return false;
  return emails.some((email) => normaliseEmail(email) === target);
}
```

### marketing-input.ts

```ts
import { isEmailAddress, normaliseEmail } from "./marketing-policy";

const HOST =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const SENDER_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const USERNAME = /^[^\s\r\n]{1,200}$/;

export const SMTP_PORTS = [465, 587] as const;
export type SmtpPort = (typeof SMTP_PORTS)[number];

export type SmtpInput = {
  host: string;
  port: SmtpPort;
  username: string;
  /** Null means the request did not supply a replacement password. */
  password: string | null;
};

export function isSenderId(value: string): boolean {
  return SENDER_ID.test(value);
}

export function readObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function exactKeys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(record).every((key) => allowed.includes(key));
}

function portValue(value: unknown): SmtpPort | null {
  return value === 465 || value === 587 ? value : null;
}

function passwordValue(value: unknown): string | null | "invalid" {
  if (value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length < 8 || value.length > 200 || /[\r\n]/.test(value)) {
    return "invalid";
  }
  return value;
}

export function readSmtpInput(record: Record<string, unknown>): SmtpInput | null {
  if (!exactKeys(record, ["host", "port", "username", "password"])) return null;
  if (typeof record.host !== "string" || typeof record.username !== "string") return null;
  const host = record.host.trim().toLowerCase();
  const username = record.username.trim();
  const port = portValue(record.port);
  const password = passwordValue(record.password);
  if (!HOST.test(host) || !USERNAME.test(username) || !port || password === "invalid") return null;
  return { host, port, username, password };
}

export function readSenderInput(
  record: Record<string, unknown>,
): { fromName: string; fromEmail: string } | "remove" | null {
  if (record.remove === true) {
    return exactKeys(record, ["remove"]) ? "remove" : null;
  }
  if (!exactKeys(record, ["fromName", "fromEmail"])) return null;
  if (typeof record.fromName !== "string" || typeof record.fromEmail !== "string") return null;
  const fromName = record.fromName.trim();
  const fromEmail = normaliseEmail(record.fromEmail);
  if (fromName.length < 1 || fromName.length > 80 || /[\r\n"<>]/.test(fromName)) return null;
  if (!isEmailAddress(fromEmail)) return null;
  return { fromName, fromEmail };
}

export function readAllowlistInput(record: Record<string, unknown>): string[] | null {
  if (!exactKeys(record, ["emails"]) || !Array.isArray(record.emails)) return null;
  if (record.emails.length > 50) return null;
  const emails: string[] = [];
  for (const entry of record.emails) {
    if (typeof entry !== "string" || !isEmailAddress(entry)) return null;
    const email = normaliseEmail(entry);
    if (!emails.includes(email)) emails.push(email);
  }
  return emails;
}

export function readTestEmailInput(
  record: Record<string, unknown>,
): { to: string; senderId: string } | null {
  if (!exactKeys(record, ["to", "senderId"])) return null;
  if (typeof record.to !== "string" || typeof record.senderId !== "string") return null;
  const to = normaliseEmail(record.to);
  if (!isEmailAddress(to) || !isSenderId(record.senderId)) return null;
  return { to, senderId: record.senderId.toLowerCase() };
}

export function safeErrorName(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  return /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(name) ? name : "Error";
}
```

### marketing-store.ts

```ts
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";
import type { SmtpPort } from "./marketing-input";

/** Audit and test-send rows expire. Settings, senders, and the allowlist do not. */
export const MARKETING_RETENTION_SECONDS = 365 * 24 * 60 * 60;
const SENDER_PAGE = 25;
const AUDIT_PAGE = 20;

export type StoredSettings = {
  host: string;
  port: SmtpPort;
  username: string;
  password: string;
  updatedAt: string;
  updatedBy: string;
};

export type PublicSettings = {
  configured: boolean;
  host: string | null;
  port: SmtpPort | null;
  username: string | null;
  passwordSet: boolean;
  updatedAt: string | null;
};

export type Sender = {
  id: string;
  fromName: string;
  fromEmail: string;
  verificationStatus: "unverified" | "verified";
  verifiedAt: string | null;
  updatedAt: string;
};

export type AuditEntry = {
  at: string;
  action: string;
  outcome: "ok" | "failed";
  actorSub: string;
  target?: string;
};

export type TestSend = {
  id: string;
  to: string;
  senderId: string;
  outcome: "sent" | "failed";
  createdAt: string;
};

export type MarketingStore = {
  getSettings(): Promise<StoredSettings | null>;
  saveSettings(settings: StoredSettings): Promise<void>;
  listSenders(): Promise<Sender[]>;
  getSender(id: string): Promise<Sender | null>;
  saveSender(sender: Sender): Promise<void>;
  deleteSender(id: string): Promise<boolean>;
  getAllowlist(): Promise<string[]>;
  saveAllowlist(emails: string[], updatedAt: string, updatedBy: string): Promise<void>;
  addAudit(entry: AuditEntry): Promise<void>;
  listAudit(): Promise<AuditEntry[]>;
  addTest(entry: TestSend): Promise<void>;
};

export function publicSettings(settings: StoredSettings | null): PublicSettings {
  if (!settings) {
    return {
      configured: false,
      host: null,
      port: null,
      username: null,
      passwordSet: false,
      updatedAt: null,
    };
  }
  return {
    configured: true,
    host: settings.host,
    port: settings.port,
    username: settings.username,
    passwordSet: settings.password.length > 0,
    updatedAt: settings.updatedAt,
  };
}

type DynamoResult = {
  Item?: Record<string, unknown>;
  Items?: Record<string, unknown>[];
};

export type MarketingDynamo = {
  get(input: Record<string, unknown>): Promise<DynamoResult>;
  put(input: Record<string, unknown>): Promise<unknown>;
  query(input: Record<string, unknown>): Promise<DynamoResult>;
  delete(input: Record<string, unknown>): Promise<unknown>;
};

function isPort(value: unknown): value is SmtpPort {
  return value === 465 || value === 587;
}

function settingsFrom(item: Record<string, unknown> | undefined): StoredSettings | null {
  if (!item) return null;
  if (
    item.pk !== "SETTINGS" ||
    typeof item.host !== "string" ||
    !isPort(item.port) ||
    typeof item.username !== "string" ||
    typeof item.password !== "string" ||
    typeof item.updatedAt !== "string" ||
    typeof item.updatedBy !== "string"
  ) {
    return null;
  }
  return {
    host: item.host,
    port: item.port,
    username: item.username,
    password: item.password,
    updatedAt: item.updatedAt,
    updatedBy: item.updatedBy,
  };
}

function senderFrom(item: Record<string, unknown> | undefined): Sender | null {
  if (!item || typeof item.sk !== "string") return null;
  if (
    typeof item.fromName !== "string" ||
    typeof item.fromEmail !== "string" ||
    (item.verificationStatus !== "unverified" && item.verificationStatus !== "verified") ||
    typeof item.updatedAt !== "string" ||
    !(item.verifiedAt === null || typeof item.verifiedAt === "string")
  ) {
    return null;
  }
  return {
    id: item.sk,
    fromName: item.fromName,
    fromEmail: item.fromEmail,
    verificationStatus: item.verificationStatus,
    verifiedAt: item.verifiedAt,
    updatedAt: item.updatedAt,
  };
}

function auditFrom(item: Record<string, unknown>): AuditEntry | null {
  if (typeof item.sk !== "string" || typeof item.action !== "string" || typeof item.actorSub !== "string") {
    return null;
  }
  if (item.outcome !== "ok" && item.outcome !== "failed") return null;
  const at = item.sk.slice(0, 24);
  return {
    at,
    action: item.action,
    outcome: item.outcome,
    actorSub: item.actorSub,
    ...(typeof item.target === "string" ? { target: item.target } : {}),
  };
}

export function marketingStore(tableName: string, dynamo: MarketingDynamo): MarketingStore {
  const key = (pk: string, sk: string) => ({
    TableName: tableName,
    Key: { pk, sk },
  });

  return {
    async getSettings() {
      const result = await dynamo.get(key("SETTINGS", "CURRENT"));
      return settingsFrom(result.Item);
    },
    async saveSettings(settings) {
      await dynamo.put({
        TableName: tableName,
        Item: {
          pk: "SETTINGS",
          sk: "CURRENT",
          host: settings.host,
          port: settings.port,
          username: settings.username,
          password: settings.password,
          updatedAt: settings.updatedAt,
          updatedBy: settings.updatedBy,
        },
      });
    },
    async listSenders() {
      const result = await dynamo.query({
        TableName: tableName,
        KeyConditionExpression: "#pk = :pk",
        ExpressionAttributeNames: { "#pk": "pk" },
        ExpressionAttributeValues: { ":pk": "SENDER" },
        Limit: SENDER_PAGE,
      });
      return (result.Items ?? []).map(senderFrom).filter((sender): sender is Sender => sender !== null);
    },
    async getSender(id) {
      const result = await dynamo.get(key("SENDER", id));
      return senderFrom(result.Item);
    },
    async saveSender(sender) {
      await dynamo.put({
        TableName: tableName,
        Item: {
          pk: "SENDER",
          sk: sender.id,
          fromName: sender.fromName,
          fromEmail: sender.fromEmail,
          verificationStatus: sender.verificationStatus,
          verifiedAt: sender.verifiedAt,
          updatedAt: sender.updatedAt,
        },
      });
    },
    async deleteSender(id) {
      try {
        await dynamo.delete({
          ...key("SENDER", id),
          ConditionExpression: "attribute_exists(pk)",
        });
        return true;
      } catch (error) {
        if (error instanceof Error && error.name === "ConditionalCheckFailedException") return false;
        throw error;
      }
    },
    async getAllowlist() {
      const result = await dynamo.get(key("ALLOWLIST", "CURRENT"));
      const emails = result.Item?.emails;
      if (!Array.isArray(emails)) return [];
      return emails.filter((email): email is string => typeof email === "string");
    },
    async saveAllowlist(emails, updatedAt, updatedBy) {
      await dynamo.put({
        TableName: tableName,
        Item: { pk: "ALLOWLIST", sk: "CURRENT", emails, updatedAt, updatedBy },
      });
    },
    async addAudit(entry) {
      const expiresAt = Math.floor(Date.parse(entry.at) / 1000) + MARKETING_RETENTION_SECONDS;
      await dynamo.put({
        TableName: tableName,
        Item: {
          pk: "AUDIT",
          sk: `${entry.at}#${crypto.randomUUID()}`,
          action: entry.action,
          outcome: entry.outcome,
          actorSub: entry.actorSub,
          ...(entry.target ? { target: entry.target } : {}),
          expiresAt,
        },
      });
    },
    async listAudit() {
      const result = await dynamo.query({
        TableName: tableName,
        KeyConditionExpression: "#pk = :pk",
        ExpressionAttributeNames: { "#pk": "pk" },
        ExpressionAttributeValues: { ":pk": "AUDIT" },
        ScanIndexForward: false,
        Limit: AUDIT_PAGE,
      });
      return (result.Items ?? []).map(auditFrom).filter((entry): entry is AuditEntry => entry !== null);
    },
    async addTest(entry) {
      const expiresAt = Math.floor(Date.parse(entry.createdAt) / 1000) + MARKETING_RETENTION_SECONDS;
      await dynamo.put({
        TableName: tableName,
        Item: {
          pk: "TEST",
          sk: entry.id,
          to: entry.to,
          senderId: entry.senderId,
          outcome: entry.outcome,
          createdAt: entry.createdAt,
          expiresAt,
        },
      });
    },
  };
}

export function createDynamoMarketingStore(tableName: string): MarketingStore {
  const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return marketingStore(tableName, {
    get: (input) => dynamo.send(new GetCommand(input as never)),
    put: (input) => dynamo.send(new PutCommand(input as never)),
    query: (input) => dynamo.send(new QueryCommand(input as never)),
    delete: (input) => dynamo.send(new DeleteCommand(input as never)),
  });
}
```

### marketing-mail.ts

```ts
import nodemailer from "nodemailer";
import type { SmtpPort } from "./marketing-input";

export type SmtpSettings = {
  host: string;
  port: SmtpPort;
  username: string;
  password: string;
};

export type OutboundMessage = {
  from: string;
  to: string;
  subject: string;
  text: string;
};

export type Mailer = {
  verify(settings: SmtpSettings): Promise<void>;
  send(settings: SmtpSettings, message: OutboundMessage): Promise<void>;
};

function transportFor(settings: SmtpSettings) {
  return nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.port === 465,
    auth: {
      user: settings.username,
      pass: settings.password,
    },
    connectionTimeout: 4000,
    greetingTimeout: 4000,
    socketTimeout: 4000,
    disableFileAccess: true,
    disableUrlAccess: true,
    requireTLS: settings.port === 587,
  });
}

export function createSmtpMailer(): Mailer {
  return {
    async verify(settings) {
      const transport = transportFor(settings);
      try {
        await transport.verify();
      } finally {
        transport.close();
      }
    },
    async send(settings, message) {
      const transport = transportFor(settings);
      try {
        await transport.sendMail(message);
      } finally {
        transport.close();
      }
    },
  };
}
```

### marketing-routes.ts

```ts
import { randomUUID } from "node:crypto";
import { jsonResult, logEvent, type HttpResult } from "./http";

export type MarketingEvent = {
  body?: string;
  isBase64Encoded?: boolean;
  pathParameters?: Record<string, string | undefined>;
  requestContext?: {
    authorizer?: { lambda?: { sub?: unknown } };
  };
};
import {
  readAllowlistInput,
  readObject,
  readSenderInput,
  readSmtpInput,
  readTestEmailInput,
  safeErrorName,
} from "./marketing-input";
import { createSmtpMailer, type Mailer, type SmtpSettings } from "./marketing-mail";
import { campaignSending } from "./marketing-policy";
import {
  createDynamoMarketingStore,
  publicSettings,
  type AuditEntry,
  type MarketingStore,
  type Sender,
  type StoredSettings,
} from "./marketing-store";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export class MarketingUnavailable extends Error {
  constructor() {
    super("marketing_unavailable");
    this.name = "MarketingUnavailable";
  }
}

export type MarketingDeps = {
  store: MarketingStore;
  mail: Mailer;
  now?: () => Date;
  newId?: () => string;
};

const SUBJECT = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_BODY = 16_384;
const MAX_SENDERS = 20;

type MarketingAction =
  | "settings-get"
  | "settings-post"
  | "connection-test"
  | "test-email"
  | "sender-create"
  | "sender-post"
  | "allowlist-post";

export function matchMarketing(key: string): MarketingAction | null {
  if (key === "GET /marketing/settings") return "settings-get";
  if (key === "POST /marketing/settings") return "settings-post";
  if (key === "POST /marketing/settings/test-connection") return "connection-test";
  if (key === "POST /marketing/settings/test-email") return "test-email";
  if (key === "POST /marketing/senders") return "sender-create";
  if (key === "POST /marketing/senders/{senderId}") return "sender-post";
  if (/^POST \/marketing\/senders\/[^/]+$/.test(key)) return "sender-post";
  if (key === "POST /marketing/allowlist") return "allowlist-post";
  return null;
}

export function marketingDeps(given?: MarketingDeps): MarketingDeps {
  if (given) return given;
  const table = process.env.MARKETING_TABLE_NAME?.trim();
  if (!table) throw new MarketingUnavailable();
  return { store: createDynamoMarketingStore(table), mail: createSmtpMailer() };
}

function actor(event: MarketingEvent): string {
  const sub = event.requestContext?.authorizer?.lambda?.sub;
  return typeof sub === "string" && SUBJECT.test(sub) ? sub : "unknown";
}

function senderId(event: MarketingEvent, key: string): string {
  const parameter = event.pathParameters?.senderId;
  if (typeof parameter === "string" && parameter.length > 0) return parameter.toLowerCase();
  const match = /^POST \/marketing\/senders\/([^/]+)$/.exec(key);
  return match?.[1]?.toLowerCase() ?? "";
}

function readBody(event: MarketingEvent): Record<string, unknown> | "invalid" | "too_large" {
  if (event.isBase64Encoded || !event.body) return "invalid";
  if (event.body.length > MAX_BODY) return "too_large";
  try {
    return readObject(JSON.parse(event.body)) ?? "invalid";
  } catch {
    return "invalid";
  }
}

function safeResult(statusCode: number, body: Json, requestId: string, secrets: string[]): HttpResult {
  const encoded = JSON.stringify(body);
  if (secrets.some((secret) => secret.length >= 8 && encoded.includes(secret))) {
    logEvent({ requestId, route: "marketing", status: 500, error: "secret_in_response" });
    return jsonResult(500, { ok: false, error: "unavailable", requestId });
  }
  return jsonResult(statusCode, body);
}

function smtpFrom(settings: StoredSettings): SmtpSettings {
  return {
    host: settings.host,
    port: settings.port,
    username: settings.username,
    password: settings.password,
  };
}

async function overview(store: MarketingStore, requestId: string, secrets: string[]): Promise<HttpResult> {
  const [settings, senders, emails, audit] = await Promise.all([
    store.getSettings(),
    store.listSenders(),
    store.getAllowlist(),
    store.listAudit(),
  ]);
  return safeResult(
    200,
    {
      ok: true,
      settings: publicSettings(settings),
      senders: senders.map(publicSender),
      allowlist: { emails, campaignSending: campaignSending(emails) },
      audit: audit.map(publicAudit),
      requestId,
    },
    requestId,
    secrets,
  );
}

function publicSender(sender: Sender): Json {
  return {
    id: sender.id,
    fromName: sender.fromName,
    fromEmail: sender.fromEmail,
    verificationStatus: sender.verificationStatus,
    verifiedAt: sender.verifiedAt,
    updatedAt: sender.updatedAt,
  };
}

function publicAudit(entry: AuditEntry): Json {
  return {
    at: entry.at,
    action: entry.action,
    outcome: entry.outcome,
    actorSub: entry.actorSub,
    ...(entry.target ? { target: entry.target } : {}),
  };
}

export async function marketingApi(
  event: MarketingEvent,
  key: string,
  deps: MarketingDeps,
  requestId: string,
): Promise<HttpResult> {
  const action = matchMarketing(key);
  if (!action) return jsonResult(404, { ok: false, error: "not_found", requestId });
  const now = (deps.now ?? (() => new Date()))();
  const newId = deps.newId ?? randomUUID;
  const who = actor(event);
  const stamp = now.toISOString();

  if (action === "settings-get") {
    const current = await deps.store.getSettings();
    return overview(deps.store, requestId, current ? [current.password] : []);
  }

  const body = readBody(event);
  if (body === "too_large") return jsonResult(413, { ok: false, error: "invalid_body", requestId });
  if (body === "invalid") return jsonResult(400, { ok: false, error: "invalid_body", requestId });

  if (action === "settings-post") {
    const input = readSmtpInput(body);
    if (!input) return jsonResult(400, { ok: false, error: "invalid_settings", requestId });
    const current = await deps.store.getSettings();
    const password = input.password ?? current?.password ?? "";
    if (!input.password && !current?.password) {
      return jsonResult(400, { ok: false, error: "invalid_settings", requestId });
    }
    const saved: StoredSettings = {
      host: input.host,
      port: input.port,
      username: input.username,
      password,
      updatedAt: stamp,
      updatedBy: who,
    };
    await deps.store.saveSettings(saved);
    await deps.store.addAudit({
      at: stamp,
      action: "settings_saved",
      outcome: "ok",
      actorSub: who,
      target: input.password ? "password_replaced" : "password_kept",
    });
    return overview(deps.store, requestId, [password]);
  }

  if (action === "connection-test") {
    const input = readSmtpInput(body);
    if (!input) return jsonResult(400, { ok: false, error: "invalid_settings", requestId });
    const current = await deps.store.getSettings();
    const password = input.password ?? current?.password ?? "";
    if (!password) return jsonResult(400, { ok: false, error: "smtp_unconfigured", requestId });
    const settings: SmtpSettings = {
      host: input.host,
      port: input.port,
      username: input.username,
      password,
    };
    try {
      await deps.mail.verify(settings);
    } catch (error) {
      await deps.store.addAudit({
        at: stamp,
        action: "connection_tested",
        outcome: "failed",
        actorSub: who,
        target: input.host,
      });
      return safeResult(
        502,
        { ok: false, error: "smtp_failed", errorName: safeErrorName(error), requestId },
        requestId,
        [password],
      );
    }
    await deps.store.addAudit({
      at: stamp,
      action: "connection_tested",
      outcome: "ok",
      actorSub: who,
      target: input.host,
    });
    const view = await overview(deps.store, requestId, [password]);
    if (view.statusCode !== 200) return view;
    const parsed = JSON.parse(view.body) as Record<string, Json>;
    return safeResult(200, { ...parsed, connected: true, requestId }, requestId, [password]);
  }

  if (action === "test-email") {
    const input = readTestEmailInput(body);
    if (!input) return jsonResult(400, { ok: false, error: "invalid_recipient", requestId });
    const current = await deps.store.getSettings();
    if (!current?.password) return jsonResult(400, { ok: false, error: "smtp_unconfigured", requestId });
    const sender = await deps.store.getSender(input.senderId);
    if (!sender) return jsonResult(404, { ok: false, error: "sender_not_found", requestId });
    const testId = newId();
    try {
      await deps.mail.send(smtpFrom(current), {
        from: `"${sender.fromName}" <${sender.fromEmail}>`,
        to: input.to,
        subject: "[DEMO] OccasionFun marketing test",
        text: "This is a test message from OccasionFun marketing settings. It is not a campaign.",
      });
    } catch (error) {
      await deps.store.addTest({
        id: testId,
        to: input.to,
        senderId: sender.id,
        outcome: "failed",
        createdAt: stamp,
      });
      await deps.store.addAudit({
        at: stamp,
        action: "test_email",
        outcome: "failed",
        actorSub: who,
        target: input.to,
      });
      return safeResult(
        502,
        { ok: false, error: "smtp_failed", errorName: safeErrorName(error), requestId },
        requestId,
        [current.password],
      );
    }
    await deps.store.addTest({
      id: testId,
      to: input.to,
      senderId: sender.id,
      outcome: "sent",
      createdAt: stamp,
    });
    if (sender.verificationStatus !== "verified") {
      await deps.store.saveSender({
        ...sender,
        verificationStatus: "verified",
        verifiedAt: stamp,
        updatedAt: stamp,
      });
    }
    await deps.store.addAudit({
      at: stamp,
      action: "test_email",
      outcome: "ok",
      actorSub: who,
      target: input.to,
    });
    const view = await overview(deps.store, requestId, [current.password]);
    if (view.statusCode !== 200) return view;
    const parsed = JSON.parse(view.body) as Record<string, Json>;
    return safeResult(200, { ...parsed, testId, requestId }, requestId, [current.password]);
  }

  if (action === "sender-create") {
    const input = readSenderInput(body);
    if (!input || input === "remove") return jsonResult(400, { ok: false, error: "invalid_sender", requestId });
    const existing = await deps.store.listSenders();
    if (existing.length >= MAX_SENDERS) return jsonResult(400, { ok: false, error: "invalid_sender", requestId });
    const sender: Sender = {
      id: newId().toLowerCase(),
      fromName: input.fromName,
      fromEmail: input.fromEmail,
      verificationStatus: "unverified",
      verifiedAt: null,
      updatedAt: stamp,
    };
    await deps.store.saveSender(sender);
    await deps.store.addAudit({
      at: stamp,
      action: "sender_created",
      outcome: "ok",
      actorSub: who,
      target: sender.id,
    });
    const current = await deps.store.getSettings();
    return overview(deps.store, requestId, current ? [current.password] : []);
  }

  if (action === "sender-post") {
    const id = senderId(event, key);
    const input = readSenderInput(body);
    if (!input) return jsonResult(400, { ok: false, error: "invalid_sender", requestId });
    const currentSender = await deps.store.getSender(id);
    if (!currentSender) return jsonResult(404, { ok: false, error: "sender_not_found", requestId });
    if (input === "remove") {
      const removed = await deps.store.deleteSender(id);
      if (!removed) return jsonResult(404, { ok: false, error: "sender_not_found", requestId });
      await deps.store.addAudit({
        at: stamp,
        action: "sender_removed",
        outcome: "ok",
        actorSub: who,
        target: id,
      });
    } else {
      const emailChanged = input.fromEmail !== currentSender.fromEmail;
      await deps.store.saveSender({
        ...currentSender,
        fromName: input.fromName,
        fromEmail: input.fromEmail,
        verificationStatus: emailChanged ? "unverified" : currentSender.verificationStatus,
        verifiedAt: emailChanged ? null : currentSender.verifiedAt,
        updatedAt: stamp,
      });
      await deps.store.addAudit({
        at: stamp,
        action: "sender_updated",
        outcome: "ok",
        actorSub: who,
        target: id,
      });
    }
    const current = await deps.store.getSettings();
    return overview(deps.store, requestId, current ? [current.password] : []);
  }

  const emails = readAllowlistInput(body);
  if (!emails) return jsonResult(400, { ok: false, error: "invalid_allowlist", requestId });
  await deps.store.saveAllowlist(emails, stamp, who);
  await deps.store.addAudit({
    at: stamp,
    action: "allowlist_saved",
    outcome: "ok",
    actorSub: who,
    target: String(emails.length),
  });
  const current = await deps.store.getSettings();
  return overview(deps.store, requestId, current ? [current.password] : []);
}
```

### marketing.test.ts

```ts
import { describe, expect, it, vi } from "vitest";
import { campaignRecipientAllowed, campaignSending } from "../src/marketing-policy";
import { marketingStore, publicSettings, type AuditEntry, type MarketingStore, type Sender, type StoredSettings, type TestSend } from "../src/marketing-store";
import type { Mailer } from "../src/marketing-mail";
import type { MarketingDeps } from "../src/marketing-routes";
import { api } from "../src/routes";

const SECRET = "mailbox-secret-value";
const SENDER = "11111111-1111-4111-8111-111111111111";

function configured() {
  vi.stubEnv("ENVIRONMENT", "demo");
  vi.stubEnv("COGNITO_REGION", "eu-west-2");
  vi.stubEnv("COGNITO_USER_POOL_ID", "eu-west-2_demoPool");
  vi.stubEnv("COGNITO_CLIENT_ID", "democlient");
}

function event(routeKey: string, extra: Record<string, unknown> = {}) {
  return {
    routeKey,
    requestContext: {
      requestId: "req-marketing",
      authorizer: { lambda: { hasAdmin: "true", sub: "admin-sub" } },
    },
    ...extra,
  };
}

function memory() {
  let settings: StoredSettings | null = null;
  const senders = new Map<string, Sender>();
  let emails: string[] = [];
  const audit: AuditEntry[] = [];
  const tests: TestSend[] = [];
  const store: MarketingStore = {
    getSettings: async () => settings,
    saveSettings: async (next) => {
      settings = next;
    },
    listSenders: async () => [...senders.values()],
    getSender: async (id) => senders.get(id) ?? null,
    saveSender: async (sender) => {
      senders.set(sender.id, sender);
    },
    deleteSender: async (id) => senders.delete(id),
    getAllowlist: async () => emails,
    saveAllowlist: async (next) => {
      emails = next;
    },
    addAudit: async (entry) => {
      audit.unshift(entry);
    },
    listAudit: async () => audit,
    addTest: async (entry) => {
      tests.push(entry);
    },
  };
  return { store, tests, audit, read: () => settings };
}

function deps(store: MarketingStore, mail: Mailer = { verify: async () => undefined, send: async () => undefined }): MarketingDeps {
  return {
    store,
    mail,
    now: () => new Date("2026-11-28T12:00:00.000Z"),
    newId: () => SENDER,
  };
}

describe("campaign allowlist policy", () => {
  it("blocks every campaign recipient while the allowlist is empty", () => {
    expect(campaignSending([])).toBe("blocked");
    expect(campaignRecipientAllowed([], "person@example.com")).toBe(false);
    expect(campaignSending(["person@example.com"])).toBe("restricted");
    expect(campaignRecipientAllowed(["Person@Example.com"], "person@example.com")).toBe(true);
    expect(campaignRecipientAllowed(["person@example.com"], "other@example.com")).toBe(false);
  });
});

describe("marketing settings routes", () => {
  it("stores a password and leaves it out of the response", async () => {
    configured();
    const saved = memory();
    const result = await api(
      event("POST /marketing/settings", {
        body: JSON.stringify({
          host: "mail.example.com",
          port: 465,
          username: "marketing",
          password: SECRET,
        }),
      }),
      undefined,
      deps(saved.store),
    );
    expect(result.statusCode).toBe(200);
    expect(result.body).not.toContain(SECRET);
    expect(JSON.parse(result.body).settings).toEqual({
      configured: true,
      host: "mail.example.com",
      port: 465,
      username: "marketing",
      passwordSet: true,
      updatedAt: "2026-11-28T12:00:00.000Z",
    });
    expect(saved.read()?.password).toBe(SECRET);
    expect(publicSettings(saved.read()).passwordSet).toBe(true);
    expect(JSON.stringify(publicSettings(saved.read()))).not.toContain(SECRET);
  });

  it("keeps the saved password when a later update omits it", async () => {
    configured();
    const saved = memory();
    const withPassword = deps(saved.store);
    await api(
      event("POST /marketing/settings", {
        body: JSON.stringify({ host: "mail.example.com", port: 465, username: "marketing", password: SECRET }),
      }),
      undefined,
      withPassword,
    );
    const result = await api(
      event("POST /marketing/settings", {
        body: JSON.stringify({ host: "smtp.example.com", port: 587, username: "news" }),
      }),
      undefined,
      withPassword,
    );
    const body = JSON.parse(result.body);
    expect(result.statusCode).toBe(200);
    expect(body.settings.host).toBe("smtp.example.com");
    expect(body.settings.passwordSet).toBe(true);
    expect(result.body).not.toContain(SECRET);
    expect(saved.read()?.password).toBe(SECRET);
  });

  it("sends a test message to any address when the allowlist is empty", async () => {
    configured();
    const saved = memory();
    const sent: string[] = [];
    const mail: Mailer = {
      verify: async () => undefined,
      send: async (_settings, message) => {
        sent.push(message.to);
      },
    };
    const kit = deps(saved.store, mail);
    await api(
      event("POST /marketing/settings", {
        body: JSON.stringify({ host: "mail.example.com", port: 465, username: "marketing", password: SECRET }),
      }),
      undefined,
      kit,
    );
    await api(
      event("POST /marketing/senders", { body: JSON.stringify({ fromName: "OccasionFun", fromEmail: "news@example.com" }) }),
      undefined,
      kit,
    );
    await api(event("POST /marketing/allowlist", { body: JSON.stringify({ emails: [] }) }), undefined, kit);
    const result = await api(
      event("POST /marketing/settings/test-email", {
        body: JSON.stringify({ to: "anyone@example.net", senderId: SENDER }),
      }),
      undefined,
      kit,
    );
    expect(result.statusCode).toBe(200);
    expect(sent).toEqual(["anyone@example.net"]);
    expect(result.body).not.toContain(SECRET);
    const body = JSON.parse(result.body);
    expect(body.allowlist.campaignSending).toBe("blocked");
    expect(body.senders[0].verificationStatus).toBe("verified");
    expect(body.tests).toBeUndefined();
    expect(saved.tests).toEqual([
      expect.objectContaining({ to: "anyone@example.net", outcome: "sent", senderId: SENDER }),
    ]);
    expect(campaignRecipientAllowed([], "anyone@example.net")).toBe(false);
  });

  it("does not provide a campaign send route", async () => {
    const result = await api(event("POST /marketing/campaigns"));
    expect(result.statusCode).toBe(404);
  });

  it("refuses a missing admin claim", async () => {
    configured();
    const result = await api({
      routeKey: "GET /marketing/settings",
      requestContext: { requestId: "req-marketing", authorizer: { lambda: {} } },
    });
    expect(result.statusCode).toBe(401);
  });
});

describe("marketing settings table", () => {
  it("writes the password on the settings item and not on an audit item", async () => {
    const items = new Map<string, Record<string, unknown>>();
    const store = marketingStore("occasionfun-co-uk-demo-marketing-settings", {
      async get(input) {
        const key = input.Key as { pk: string; sk: string };
        return { Item: items.get(`${key.pk}#${key.sk}`) };
      },
      async put(input) {
        const item = input.Item as Record<string, unknown>;
        items.set(`${item.pk}#${item.sk}`, item);
      },
      async query() {
        return { Items: [...items.values()].filter((item) => item.pk === "AUDIT") };
      },
      async delete() {
        return undefined;
      },
    });
    await store.saveSettings({
      host: "mail.example.com",
      port: 465,
      username: "marketing",
      password: SECRET,
      updatedAt: "2026-11-28T12:00:00.000Z",
      updatedBy: "admin-sub",
    });
    await store.addAudit({
      at: "2026-11-28T12:00:00.000Z",
      action: "settings_saved",
      outcome: "ok",
      actorSub: "admin-sub",
      target: "password_replaced",
    });
    expect(items.get("SETTINGS#CURRENT")?.password).toBe(SECRET);
    expect(JSON.stringify(publicSettings(await store.getSettings()))).not.toContain(SECRET);
    const audit = await store.listAudit();
    expect(JSON.stringify(audit)).not.toContain(SECRET);
    expect(audit[0]?.target).toBe("password_replaced");
  });
});
```

### marketing-api.ts

```ts
export type CampaignSending = "blocked" | "restricted";

export type MarketingSettings = {
  configured: boolean;
  host: string | null;
  port: 465 | 587 | null;
  username: string | null;
  passwordSet: boolean;
  updatedAt: string | null;
};

export type MarketingSender = {
  id: string;
  fromName: string;
  fromEmail: string;
  verificationStatus: "unverified" | "verified";
  verifiedAt: string | null;
  updatedAt: string;
};

export type MarketingAudit = {
  at: string;
  action: string;
  outcome: "ok" | "failed";
  actorSub: string;
  target?: string;
};

export type MarketingOverview = {
  status: "ok";
  settings: MarketingSettings;
  senders: MarketingSender[];
  allowlist: { emails: string[]; campaignSending: CampaignSending };
  audit: MarketingAudit[];
};

export type MarketingResult = MarketingOverview | MarketingProblem;

export type MarketingProblem =
  | { status: "unauthorized" }
  | { status: "forbidden" }
  | { status: "unavailable" }
  | { status: "unconfigured" }
  | { status: "error"; error: string };

const ERRORS = [
  "invalid_body",
  "invalid_settings",
  "invalid_sender",
  "invalid_allowlist",
  "invalid_recipient",
  "smtp_unconfigured",
  "smtp_failed",
  "sender_not_found",
  "marketing_unavailable",
  "unavailable",
] as const;

function adminBase() {
  return (process.env.NEXT_PUBLIC_ADMIN_API_BASE ?? "").trim().replace(/\/$/, "");
}

function endpoint(base: string, path: string, accessToken: string) {
  const url = new URL(path, `${base}/`);
  if (url.username || url.password || url.href.includes(accessToken)) return null;
  return url;
}

function problem(status: number, body: unknown): MarketingProblem {
  if (status === 401) return { status: "unauthorized" };
  if (status === 403) return { status: "forbidden" };
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  if (typeof error === "string" && ERRORS.includes(error as (typeof ERRORS)[number])) {
    return { status: "error", error };
  }
  return { status: "unavailable" };
}

async function request(
  accessToken: string,
  path: string,
  method: "GET" | "POST",
  body?: Record<string, unknown>,
): Promise<MarketingResult> {
  const base = adminBase();
  if (!base) return { status: "unconfigured" };
  if (!accessToken) return { status: "unauthorized" };
  const url = endpoint(base, path, accessToken);
  if (!url) return { status: "unavailable" };
  try {
    const response = await fetch(url, {
      method,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) return problem(response.status, payload);
    const overview = readOverview(payload);
    return overview ?? { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}

function readOverview(body: unknown): MarketingOverview | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  if (record.ok !== true) return null;
  if ("password" in record) return null;
  const settings = readSettings(record.settings);
  const allowlist = readAllowlist(record.allowlist);
  if (!settings || !allowlist || !Array.isArray(record.senders) || !Array.isArray(record.audit)) return null;
  const senders = record.senders.map(readSender);
  const audit = record.audit.map(readAudit);
  if (senders.some((sender) => sender === null) || audit.some((entry) => entry === null)) return null;
  return {
    status: "ok",
    settings,
    senders: senders as MarketingSender[],
    allowlist,
    audit: audit as MarketingAudit[],
  };
}

function readSettings(value: unknown): MarketingSettings | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if ("password" in record || typeof record.configured !== "boolean" || typeof record.passwordSet !== "boolean") {
    return null;
  }
  if (record.port !== null && record.port !== 465 && record.port !== 587) return null;
  if (![record.host, record.username, record.updatedAt].every((item) => item === null || typeof item === "string")) {
    return null;
  }
  return {
    configured: record.configured,
    host: record.host as string | null,
    port: record.port,
    username: record.username as string | null,
    passwordSet: record.passwordSet,
    updatedAt: record.updatedAt as string | null,
  };
}

function readAllowlist(value: unknown): MarketingOverview["allowlist"] | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.emails) || record.emails.some((email) => typeof email !== "string")) return null;
  if (record.campaignSending !== "blocked" && record.campaignSending !== "restricted") return null;
  return { emails: record.emails, campaignSending: record.campaignSending };
}

function readSender(value: unknown): MarketingSender | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.fromName !== "string" ||
    typeof record.fromEmail !== "string" ||
    (record.verificationStatus !== "unverified" && record.verificationStatus !== "verified") ||
    typeof record.updatedAt !== "string" ||
    !(record.verifiedAt === null || typeof record.verifiedAt === "string")
  ) {
    return null;
  }
  return {
    id: record.id,
    fromName: record.fromName,
    fromEmail: record.fromEmail,
    verificationStatus: record.verificationStatus,
    verifiedAt: record.verifiedAt,
    updatedAt: record.updatedAt,
  };
}

function readAudit(value: unknown): MarketingAudit | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.at !== "string" ||
    typeof record.action !== "string" ||
    (record.outcome !== "ok" && record.outcome !== "failed") ||
    typeof record.actorSub !== "string" ||
    !(record.target === undefined || typeof record.target === "string")
  ) {
    return null;
  }
  return {
    at: record.at,
    action: record.action,
    outcome: record.outcome,
    actorSub: record.actorSub,
    ...(typeof record.target === "string" ? { target: record.target } : {}),
  };
}

export function fetchMarketingSettings(accessToken: string) {
  return request(accessToken, "marketing/settings", "GET");
}

export function saveMarketingSettings(
  accessToken: string,
  input: { host: string; port: number; username: string; password?: string },
) {
  const body: Record<string, unknown> = { host: input.host, port: input.port, username: input.username };
  if (input.password) body.password = input.password;
  return request(accessToken, "marketing/settings", "POST", body);
}

export function testMarketingConnection(
  accessToken: string,
  input: { host: string; port: number; username: string; password?: string },
) {
  const body: Record<string, unknown> = { host: input.host, port: input.port, username: input.username };
  if (input.password) body.password = input.password;
  return request(accessToken, "marketing/settings/test-connection", "POST", body);
}

export function sendMarketingTestEmail(accessToken: string, input: { to: string; senderId: string }) {
  return request(accessToken, "marketing/settings/test-email", "POST", input);
}

export function saveMarketingSender(
  accessToken: string,
  input: { id?: string; fromName: string; fromEmail: string; remove?: boolean },
) {
  if (input.remove && input.id) {
    return request(accessToken, `marketing/senders/${encodeURIComponent(input.id)}`, "POST", { remove: true });
  }
  if (input.id) {
    return request(accessToken, `marketing/senders/${encodeURIComponent(input.id)}`, "POST", {
      fromName: input.fromName,
      fromEmail: input.fromEmail,
    });
  }
  return request(accessToken, "marketing/senders", "POST", {
    fromName: input.fromName,
    fromEmail: input.fromEmail,
  });
}

export function saveMarketingAllowlist(accessToken: string, emails: string[]) {
  return request(accessToken, "marketing/allowlist", "POST", { emails });
}
```

### MarketingBoard.tsx

```tsx
"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { FormStatus } from "@/components/admin/FormStatus";
import { fieldClass, labelClass } from "@/components/admin/fields";
import { currentAccessToken } from "@/lib/admin/auth";
import {
  fetchMarketingSettings,
  saveMarketingAllowlist,
  saveMarketingSender,
  saveMarketingSettings,
  sendMarketingTestEmail,
  testMarketingConnection,
  type MarketingOverview,
  type MarketingProblem,
} from "@/lib/admin/marketing-api";

const MESSAGES: Record<string, string> = {
  invalid_body: "The settings request could not be read.",
  invalid_settings: "Enter a mail host, port 465 or 587, a username, and a password of at least 8 characters.",
  invalid_sender: "Enter a sender name and email address. A sender list can hold 20 addresses.",
  invalid_allowlist: "Enter up to 50 valid email addresses, one per line.",
  invalid_recipient: "Enter the email address that should receive the test message, and choose a sender.",
  smtp_unconfigured: "Save the SMTP host, username, and password before sending a test.",
  smtp_failed: "The mail server did not accept the connection.",
  sender_not_found: "That sender is no longer saved.",
  marketing_unavailable: "Marketing settings are not available.",
  unavailable: "The administration service could not save these settings.",
};

function problemMessage(result: MarketingProblem): string {
  if (result.status === "error") return MESSAGES[result.error] ?? MESSAGES.unavailable;
  if (result.status === "unconfigured") return "The administration API is not configured.";
  return MESSAGES.unavailable;
}

export function MarketingBoard({ onUnauthorised }: { onUnauthorised: () => void }) {
  const [overview, setOverview] = useState<MarketingOverview | "loading" | "error">("loading");
  const [host, setHost] = useState("");
  const [port, setPort] = useState<465 | 587>(465);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [allowlistText, setAllowlistText] = useState("");
  const [senderName, setSenderName] = useState("");
  const [senderEmail, setSenderEmail] = useState("");
  const [testSenderId, setTestSenderId] = useState("");
  const [testRecipient, setTestRecipient] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"error" | "success">("error");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const access = await currentAccessToken();
      if (cancelled) return;
      if (access.status !== "token") {
        onUnauthorised();
        return;
      }
      const result = await fetchMarketingSettings(access.token);
      if (cancelled) return;
      if (result.status === "unauthorized" || result.status === "forbidden") {
        onUnauthorised();
        return;
      }
      if (result.status !== "ok") {
        setOverview("error");
        return;
      }
      applyOverview(result);
    })();
    return () => {
      cancelled = true;
    };
  }, [onUnauthorised]);

  function applyOverview(result: MarketingOverview, keepPassword = false) {
    setOverview(result);
    setHost(result.settings.host ?? "");
    setPort(result.settings.port ?? 465);
    setUsername(result.settings.username ?? "");
    if (!keepPassword) setPassword("");
    setAllowlistText(result.allowlist.emails.join("\n"));
    setTestSenderId((current) =>
      result.senders.some((sender) => sender.id === current) ? current : (result.senders[0]?.id ?? ""),
    );
  }

  async function run(action: (token: string) => Promise<MarketingOverview | MarketingProblem>, success: string) {
    setBusy(true);
    setMessage(null);
    const access = await currentAccessToken();
    if (access.status !== "token") {
      setBusy(false);
      onUnauthorised();
      return false;
    }
    const result = await action(access.token);
    setBusy(false);
    if (result.status === "unauthorized" || result.status === "forbidden") {
      onUnauthorised();
      return false;
    }
    if (result.status !== "ok") {
      setTone("error");
      setMessage(problemMessage(result));
      return false;
    }
    applyOverview(result);
    setTone("success");
    setMessage(success);
    return true;
  }

  function saveSettings(event: FormEvent) {
    event.preventDefault();
    void run(
      (token) =>
        saveMarketingSettings(token, {
          host,
          port,
          username,
          ...(password ? { password } : {}),
        }),
      password ? "SMTP settings saved. The password was replaced." : "SMTP settings saved. The saved password was kept.",
    );
  }

  const loaded = overview !== "loading" && overview !== "error" ? overview : null;
  const campaignBlocked = !loaded || loaded.allowlist.campaignSending === "blocked";

  return (
    <div className="grid max-w-4xl gap-6">
      {overview === "loading" ? <p className="text-sm text-slate-600">Loading marketing settings…</p> : null}
      {overview === "error" ? (
        <p className="text-sm text-slate-600">Marketing settings could not be loaded.</p>
      ) : null}
      <FormStatus message={message} tone={tone} />

      <form onSubmit={saveSettings} className="rounded-lg border border-slate-200 bg-surface p-4">
        <h2 className="font-display text-2xl text-navy-900">SMTP</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          These settings are only for marketing mail. Enquiry notifications keep their own mailbox. A saved
          password is never shown again. Leave the password blank to keep it, or type a new one to replace it.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className={labelClass}>
            Host
            <input className={fieldClass} value={host} autoComplete="off" onChange={(event) => setHost(event.target.value)} required />
          </label>
          <label className={labelClass}>
            Port
            <select
              className={fieldClass}
              value={port}
              onChange={(event) => setPort(event.target.value === "587" ? 587 : 465)}
            >
              <option value={465}>465</option>
              <option value={587}>587</option>
            </select>
          </label>
          <label className={labelClass}>
            Username
            <input className={fieldClass} value={username} autoComplete="off" onChange={(event) => setUsername(event.target.value)} required />
          </label>
          <label className={labelClass}>
            Password
            <input
              className={fieldClass}
              type="password"
              value={password}
              autoComplete="new-password"
              placeholder={loaded?.settings.passwordSet ? "Saved password stays unless you replace it" : "Required the first time"}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
        </div>
        <p className="mt-3 text-sm text-slate-600">
          {loaded?.settings.passwordSet ? "A password is saved for this mailbox." : "No marketing password is saved yet."}
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Button type="submit" disabled={busy}>Save SMTP settings</Button>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() =>
              void run(
                (token) => testMarketingConnection(token, { host, port, username, ...(password ? { password } : {}) }),
                "The mail server accepted the connection. No message was sent.",
              )
            }
          >
            Test connection
          </Button>
        </div>
      </form>

      <form
        className="rounded-lg border border-slate-200 bg-surface p-4"
        onSubmit={(event) => {
          event.preventDefault();
          const emails = allowlistText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
          void run((token) => saveMarketingAllowlist(token, emails), "Campaign allowlist saved.");
        }}
      >
        <h2 className="font-display text-2xl text-navy-900">Demo campaign allowlist</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          {campaignBlocked
            ? "The allowlist is empty, so campaign sending is blocked. Test messages are separate and can use any address you enter below."
            : "Campaign sending, when it is built, may only reach these addresses. Test messages are not campaign sends and are not part of campaign reports."}
        </p>
        <label className={`${labelClass} mt-4`}>
          One address per line
          <textarea className={`${fieldClass} min-h-28`} value={allowlistText} onChange={(event) => setAllowlistText(event.target.value)} />
        </label>
        <Button type="submit" className="mt-4" disabled={busy}>Save allowlist</Button>
      </form>

      <section className="rounded-lg border border-slate-200 bg-surface p-4">
        <h2 className="font-display text-2xl text-navy-900">Sender identities</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          A sender stays unverified until a test message from that address is accepted. Changing the email clears verification.
        </p>
        {loaded && loaded.senders.length === 0 ? (
          <p className="mt-4 text-sm text-slate-600">No senders saved yet.</p>
        ) : null}
        <ul className="mt-4 space-y-3">
          {loaded?.senders.map((sender) => (
            <li key={sender.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 px-3 py-2">
              <div>
                <p className="text-sm font-semibold text-navy-900">{sender.fromName}</p>
                <p className="text-sm text-slate-600">{sender.fromEmail}</p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-sm text-slate-600">{sender.verificationStatus === "verified" ? "Verified" : "Unverified"}</span>
                <Button
                  type="button"
                  variant="ghost"
                  className="px-3 py-2"
                  disabled={busy}
                  onClick={() => void run((token) => saveMarketingSender(token, { id: sender.id, fromName: sender.fromName, fromEmail: sender.fromEmail, remove: true }), "Sender removed.")}
                >
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
        <form
          className="mt-4 grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            void (async () => {
              const saved = await run(
                (token) => saveMarketingSender(token, { fromName: senderName, fromEmail: senderEmail }),
                "Sender saved. Send a test message to verify it.",
              );
              if (saved) {
                setSenderName("");
                setSenderEmail("");
              }
            })();
          }}
        >
          <label className={labelClass}>
            Sender name
            <input className={fieldClass} value={senderName} onChange={(event) => setSenderName(event.target.value)} required />
          </label>
          <label className={labelClass}>
            Sender email
            <input className={fieldClass} type="email" value={senderEmail} onChange={(event) => setSenderEmail(event.target.value)} required />
          </label>
          <Button type="submit" disabled={busy}>Add sender</Button>
        </form>
      </section>

      <form
        className="rounded-lg border border-slate-200 bg-surface p-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run(
            (token) => sendMarketingTestEmail(token, { to: testRecipient, senderId: testSenderId }),
            "Test message accepted. It is stored apart from campaign reporting.",
          );
        }}
      >
        <h2 className="font-display text-2xl text-navy-900">Test email</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          A test can go to any address. It uses the saved SMTP password and the chosen sender. It does not use the campaign allowlist.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className={labelClass}>
            Sender
            <select className={fieldClass} value={testSenderId} onChange={(event) => setTestSenderId(event.target.value)} required>
              <option value="">Choose a sender</option>
              {loaded?.senders.map((sender) => (
                <option key={sender.id} value={sender.id}>
                  {sender.fromName} ({sender.fromEmail})
                </option>
              ))}
            </select>
          </label>
          <label className={labelClass}>
            Recipient
            <input className={fieldClass} type="email" value={testRecipient} onChange={(event) => setTestRecipient(event.target.value)} required />
          </label>
        </div>
        <Button type="submit" className="mt-4" disabled={busy || !testSenderId}>Send test email</Button>
      </form>

      <section className="rounded-lg border border-slate-200 bg-surface p-4">
        <h2 className="font-display text-2xl text-navy-900">Audit</h2>
        {loaded && loaded.audit.length === 0 ? <p className="mt-3 text-sm text-slate-600">No marketing settings activity yet.</p> : null}
        <ul className="mt-3 space-y-2">
          {loaded?.audit.map((entry) => (
            <li key={`${entry.at}:${entry.action}:${entry.target ?? ""}`} className="text-sm text-slate-600">
              {entry.at} · {entry.action} · {entry.outcome}
              {entry.target ? ` · ${entry.target}` : ""}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
```

### occasionfun-cloudformation-demo-marketing-policy.json

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DemoMarketingSettingsTable",
      "Effect": "Allow",
      "Action": [
        "dynamodb:CreateTable",
        "dynamodb:DescribeTable",
        "dynamodb:DescribeContinuousBackups",
        "dynamodb:DescribeTimeToLive",
        "dynamodb:UpdateTable",
        "dynamodb:UpdateContinuousBackups",
        "dynamodb:UpdateTimeToLive",
        "dynamodb:ListTagsOfResource",
        "dynamodb:TagResource"
      ],
      "Resource": "arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-demo-marketing-settings"
    }
  ]
}
```
