# Phase 1 email marketing — final verification

Independent read of the current source. The correction summary was not treated as evidence. No application file, test, template, IAM document, or deployment script was changed. No AWS command was run. The live demo API was not called. No SMTP credential was read or created.

## 1. Executive Summary

The source now matches the accepted Phase 1 corrections. The password is a separate DynamoDB item. The admin role can write that item and is not granted `GetItem` on it. A separate mail function is the only role in this template that can read it, and that role is not granted the leads table or the contact SMTP secret. Sender status is `smtp-accepted`. Test sends have a server-side 5-per-admin and 3-per-recipient limit. Campaign sending is still absent, and the screen says so.

That is source correctness. It is not a live deployment, and it is not a signed-in browser check.

Phase 1 is **conditionally ready**. Sign-off still depends on an operator resolving the CloudFormation execution-role Deny before any demo deploy, confirming live IAM, and exercising the signed-in screen. Do not attach the marketing policy to the production role.

## 2. Scope and Methodology

Reviewed the current marketing sources, `infra/admin/src/routes.ts`, `infra/admin/src/authorizer.ts`, `infra/admin/src/authorize.ts`, `infra/contact-api/template.yaml`, `infra/iam/occasionfun-cloudformation-demo-marketing-policy.json`, `infra/iam/occasionfun-cloudformation-demo-execution-policy.json`, `scripts/render-contact-template.mjs`, `scripts/assert-safe-change-set.mjs`, and the marketing, boundary, IAM, and deployment tests.

Compared those files with `PHASE_1_EMAIL_MARKETING_SECURITY_REVIEW.md`. Status below is from the code that is in the working tree now.

Local commands actually run for this audit:

| Command | Observed result |
| --- | --- |
| `npm run typecheck --prefix infra/admin` | Passed |
| `npm test --prefix infra/admin` | 5 files, 83 tests passed |
| `npm test --prefix infra/contact-api` | 4 files, 41 tests passed |
| `npm run typecheck` at the repository root | Passed |
| `npx vitest run` of marketing IAM, marketing boundary, admin marketing UI, admin API protection, deployment safety, and admin identity | 6 files, 61 tests passed |
| `npx vitest run tests/demo-cloudformation-execution-policy.test.ts` | 1 file, 8 tests passed |

Not verified: the live stack `occasionfun-co-uk-contact`, the live execution role, whether the customer-managed policy is attached, and the admin UI at `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com`.

## 3. Original Security Findings — Status

| Original finding | Status now | Why |
| --- | --- | --- |
| Password stored on the settings item and readable by the admin role that also reads leads | PASS for the new credential table | Password writes go to `occasionfun-co-uk-demo-marketing-credentials`. Admin IAM on that table is `PutItem` only. |
| "Verified" meant only that SMTP accepted a message | PASS | Status is `smtp-accepted`. The screen says what that means. |
| `campaignRecipientAllowed` was not a delivery gate, while comments implied enforcement | PASS for the accepted correction | The helper remains. No campaign sender exists. Comments and the screen say sending is not implemented. |
| No application limit on test email | PASS in source | 5 per admin and 3 per recipient, reserved before SMTP. Not executed against DynamoDB. |
| Customer-managed policy is not attached, and the execution role denies new functions | Still true | Confirmed from the policy files. Live attachment was not checked. |
| Admin Lambda trusts authorizer `hasAdmin` | Still true | Pre-existing. Marketing increases the impact because that Lambda can invoke the mail function. |

## 4. Credential Storage and IAM Isolation

### 4.1 Where the password is stored

Status: **PASS**

Resource: `MarketingCredentialTable` in `infra/contact-api/template.yaml` lines 1309–1330.

Table name: `occasionfun-co-uk-demo-marketing-credentials`. The writer in `infra/admin/src/marketing-credential.ts` lines 17–26 puts one item, `pk=CREDENTIAL`, `sk=CURRENT`, attribute `password`. `saveSettings` in `infra/admin/src/marketing-store.ts` lines 208–221 writes host, port, username, and `passwordSet`. It does not write `password`.

Remaining risk: the admin role still has `GetItem` on the settings table (`template.yaml` lines 398–404). A password attribute placed on a settings item would be returned by that `GetItem`. The application strips such an attribute on the next settings read (`marketing-store.ts` lines 202–206) and does not return it. IAM does not hide attributes.

Required action: keep the password off the settings item. The credential table is the isolation boundary.

### 4.2 Admin write, mail read

Status: **PASS** in the template. **NOT VERIFIED** in AWS.

Admin role `occasionfun-co-uk-demo-admin-api`, policy `marketing-credential-write`, `template.yaml` lines 405–412:

- Action: `dynamodb:PutItem`
- Resource: `!GetAtt MarketingCredentialTable.Arn`
- No `GetItem`, `Query`, `Scan`, `UpdateItem`, or `DeleteItem` in that statement

Mail role `occasionfun-co-uk-demo-marketing-mail`, policy `marketing-credential-read`, lines 1386–1393:

- Action: `dynamodb:GetItem`
- Resource: the same credential table

`readCredentialPassword` (`marketing-mail-handler.ts` lines 104–115) is the only `GetItem` of `CREDENTIAL` / `CURRENT`. It is not imported by the admin route module. `productionMailDeps` (lines 118–126) wires it only into the mail entry.

The admin role also has `lambda:InvokeFunction` on `MarketingMailFunction` only (lines 413–420).

Remaining risk: none inside this template’s identity policies. Account principals outside the template were not listed.

Required action: after deploy, confirm the live roles match these statements.

### 4.3 Mail function and leads / contact secret

Status: **PASS** in the template.

`MarketingMailFunction` environment (`template.yaml` lines 1419–1422) sets only `MARKETING_CREDENTIAL_TABLE_NAME` and `MARKETING_RATE_TABLE_NAME`. The mail role policies (lines 1377–1402) allow logs on its own log group, `GetItem` on the credential table, and `GetItem` plus `PutItem` on the rate table. They do not name `LeadsTable`, `secretsmanager`, or `SMTP_SECRET_ARN`.

Contact functions still carry `SMTP_SECRET_ARN` at lines 158 and 195. Those roles were not given the marketing credential table.

`tests/marketing-boundary.test.ts` asserts the same split. It passed in this audit.

Remaining risk: none found in this template.

Required action: none in source. Do not add the contact secret to the mail role later.

### 4.4 Blank password and replacement

Status: **PASS**

`passwordValue` (`marketing-input.ts` lines 37–43) treats omitted or `""` as “keep”. Whitespace-only, leading or trailing whitespace, and length outside 8–200 are invalid.

`marketing-routes.ts` lines 192–225: if there is no new password and `passwordSet` is false, the handler returns 400 and does not write. If a new password is present, it calls `putPassword` and does not read the old value. A later save without a password does not call `putPassword`. `passwordSet` on the settings item stays true.

Tests in `infra/admin/test/marketing.test.ts`: replacement (`stores a replacement password...`), keep (`keeps the saved password...`), and missing initial password. Those tests passed as part of the 83.

Remaining risk: the admin function holds a newly typed password in memory for that request. It has to, in order to store it or to test an unsaved value.

Required action: none for the keep/replace rules.

### 4.5 Encryption, PITR, retain

Status: **PASS** for what the template declares. Encryption is not the access control.

`template.yaml` lines 1327–1330: `PointInTimeRecoveryEnabled: false`, `SSEEnabled: true`, no `SSEType` and no KMS key. Lines 1312–1313: `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain`.

SSE encrypts the stored bytes with a DynamoDB-owned key. `GetItem` still returns the password to the mail role. Disabling PITR means this table’s continuous backup does not keep a replaced password. It does not stop a principal who can read the item. An on-demand backup, if some other principal can create one, could still copy the current item. This audit did not inspect backup permissions in the account.

The settings table still has PITR enabled (lines 1226–1229). It does not store the password.

Remaining risk: the retain policy keeps the current password if the stack is deleted. That is deliberate. PITR-off means the credential item is not restorable from continuous backup.

Required action: accept PITR-off, or change it in a later edit. This audit did not change it.

### 4.6 Indirect disclosure

Status: **PASS** for the paths that were read. **NOT VERIFIED** for a live CloudWatch log stream.

| Path | Evidence |
| --- | --- |
| Settings and test responses | `publicSettings` omits `password`. `safeResult` (`marketing-routes.ts` lines 101–108) refuses a body that contains a supplied secret of length 8 or more. |
| Connection test of a saved mailbox | The route calls `mail.verify` without a password (`marketing-routes.ts` lines 235–239). The test `verifies a saved mailbox without the admin handler reading the password` passed. |
| Test email | `sendTest` has no password field (`marketing-gateway.ts` lines 72–82). |
| Mail result | `mailOutcomeFromPayload` (lines 27–39) returns `rejected` if the payload has `password`, `message`, or `response`. A Lambda `FunctionError` is not decoded (lines 54–56). |
| SMTP exception | `handleMarketingMail` catch (lines 98–100) logs `safeErrorName` only and returns `{ ok: false, error: "rejected" }`. |
| Audit | Targets are `password_replaced`, `password_kept`, the host, the recipient, or a count. The password is not a field. |
| Credential write failure | `marketing-credential.ts` lines 21–25 replace the SDK error with `credential_write_failed` before the route logs the error name. |

A connection test of a password the administrator just typed does put that password in the Lambda invoke payload (`marketing-gateway.ts` lines 64–69). The mail handler does not log the event. This audit did not prove that a future tracing or logging change would keep it out of CloudWatch.

Remaining risk: the typed password crosses from the admin function to the mail function in the invoke payload for an unsaved connection test.

Required action: do not log the mail event, and do not enable payload tracing on that function.

### 4.7 Arbitrary invoke payload

Status: **PARTIAL**

The admin role may invoke the whole mail function. `handleMarketingMail` (`marketing-mail-handler.ts` lines 52–96) accepts only `verify` and `send-test`, rejects unknown keys, checks host, port, username, addresses, and display name, and rejects a password on `send-test`. `verify` will use a password supplied in the payload instead of the stored one. `send-test` reads the stored password and applies the rate limit.

The per-admin counter key is `admin#${actorSub}` (`marketing-rate.ts` line 60). `actorSub` comes from the invoke payload (handler line 85). The admin route sets it from the authorizer subject (`marketing-routes.ts`, the `who` value passed into `sendTest`). A caller who can invoke the mail function directly can choose `actorSub` and so move to a fresh administrator bucket. The recipient bucket still applies to the normalised address.

Remaining risk: the rate limit is enforced inside the mail function, but the administrator identity is whatever the invoker sends. The HTTP API does not let the browser set that field.

Required action: leave invoke permission on the admin role only. See section 7 for same-account identity policies, which this repository cannot see.

## 5. SMTP Status and Sender Management

### 5.1 Status meaning

Status: **PASS**

`SmtpTestStatus` is `"untested" | "smtp-accepted"` (`marketing-store.ts` line 16). A successful test sets both `smtpTestStatus` and `smtpAcceptedAt` (`marketing-routes.ts` lines 307–311). Nothing in the marketing routes treats that flag as permission to send a campaign. There is no campaign route that could.

`MarketingBoard.tsx` lines 231–234 say SMTP accepted means the server accepted a test message, and that this is not ownership, SPF, DKIM, or provider verification.

Remaining risk: a later phase could ignore that text and treat the flag as authorisation. The current code does not.

Required action: when campaign sending is built, do not gate it on `smtp-accepted`.

### 5.2 Legacy `verified`

Status: **PASS**

`smtpTestFrom` (`marketing-store.ts` lines 143–157) maps `verificationStatus: "verified"` to `smtp-accepted` and uses `verifiedAt` when it is a string. `unverified` becomes `untested`. If `smtpTestStatus` is already set, that value wins. New writes store only the new fields (`saveSender`, lines 240–250).

The test `removes a legacy password attribute and does not treat the old verified flag as ownership` passed.

Remaining risk: a row that has both `smtpTestStatus: "untested"` and an old `verified` flag stays `untested`, because the new field is read first. That is the safer reading.

Required action: none.

### 5.3 Email change and client status

Status: **PASS**

`readSenderInput` allows only `fromName` and `fromEmail`, or `remove` alone (`marketing-input.ts` lines 56–68). `verificationStatus` and `smtpTestStatus` fail `exactKeys`. The route rejects an invalid sender id before the update (`marketing-routes.ts` lines 351–354). An email change sets `smtpTestStatus` to `untested` and `smtpAcceptedAt` to null (lines 368–375).

The edit form posts `id`, `fromName`, and `fromEmail` only. `tests/admin-marketing.test.tsx` clicks Edit and Save and asserts the payload has neither status field. That test passed.

Remaining risk: none found on this path.

Required action: none.

## 6. Test Email Rate Limiting

### 6.1 Limits and when they run

Status: **PASS** in source. **NOT VERIFIED** against DynamoDB.

`TEST_SEND_LIMITS` (`marketing-rate.ts` lines 7–11): `windowMs` 15 minutes, `perAdmin` 5, `perRecipient` 3.

`reserveTestSend` (lines 55–90) runs only from the `send-test` branch, after validation and after the password is known, and before `mail.send` (`marketing-mail-handler.ts` lines 83–94). `verify` does not call it. The HTTP route maps `rate_limited` to 429 (`marketing-routes.ts` lines 273–281) and writes audit action `test_email_limited` with the recipient as `target`. It does not write a test-send row on that path.

The sixth distinct recipient for one actor, and the fourth send to one recipient, return `limited` in `infra/admin/test/marketing-mail.test.ts`. Those tests passed. They use the in-memory store, not DynamoDB.

A failed SMTP send still consumes the reservation. The commit happens at line 83, and the `catch` at lines 98–100 does not remove the stamps. That is stricter than counting only accepted messages. It is what the source does.

Remaining risk: the DynamoDB transaction path was not executed. A bug in the AWS SDK error name would fall through `isRateConflict` (`marketing-rate.ts` lines 37–47) and the handler would return `rejected` instead of sending. It would not skip the condition and send anyway, because a thrown commit does not reach `mail.send`.

Required action: none before sign-off of the source rule. A demo test with a real mailbox should confirm a 429 after the limits.

### 6.2 Atomicity and concurrency

Status: **PARTIAL**

The production store (`marketing-rate-store.ts`) writes both items in one `TransactWriteCommand`, each `Put` conditioned on `attribute_not_exists(pk)` or `version = :expected`. Both counters move or neither does. `reserveTestSend` retries a conflict up to 8 times and then returns `limited`.

The concurrent test (`marketing-mail.test.ts`, `reserves at most the administrator cap under concurrent attempts`) passed against `createMemoryRateStore`, which serialises commits in the test process. That proves the shared algorithm under overlapping calls. It does not prove two Lambda execution environments against DynamoDB. The mechanism that would do so is the conditional transaction, which is in the source.

The limit is shared across instances only if they use the same rate table. `productionMailDeps` points every mail invocation at `MARKETING_RATE_TABLE_NAME`. There is no in-memory counter in the production path.

Remaining risk: the transaction IAM actions are `GetItem` and `PutItem` on the rate table (template lines 1398–1401). This audit did not call DynamoDB to confirm those actions are sufficient for `TransactWriteItems` in this account. AWS documents that a `Put` inside a transaction is authorised as `dynamodb:PutItem`.

Required action: on the first demo deploy, send concurrent test requests and confirm the sixth does not leave the mail server.

### 6.3 Casing, whitespace, and other forms

Status: **PASS** for case and surrounding whitespace. **PARTIAL** for other mailbox forms.

The handler normalises `to` with `normaliseEmail` (trim and lower case) before `reserveTestSend` (`marketing-mail-handler.ts` line 76). The test `normalises the recipient before applying the recipient limit` passed: `anyone@example.net`, `Anyone@Example.net`, and ` anyone@example.net ` share one counter.

`user+tag@example.com` and `user@example.com` are different keys. Dots in the local part are not folded. The stated rule was case and whitespace, and that rule holds.

Remaining risk: a recipient can receive more than 3 messages in the window if the local part is varied with tags or dots. The administrator cap of 5 still applies to one `actorSub` on the HTTP path.

Required action: accept this, or fold addresses further in a later change. Not required to make the current rule true.

### 6.4 Expiry

Status: **PASS** in the filter. TTL timing was not observed.

`fresh` (`marketing-rate.ts` lines 32–35) keeps a stamp only while `nowMs - stamp < windowMs`. A stamp exactly 15 minutes old is dropped. The test `shares the recipient limit across administrators and resets after the window` passed.

The rate table enables TTL on `expiresAt` (template lines 1353–1355). `expiresAt` is set to the window plus 60 seconds (`marketing-rate.ts` line 62). DynamoDB TTL deletion can lag. The window filter does not depend on that deletion.

Remaining risk: none for the 15-minute rule, provided the item is read and the stamps are filtered. A corrupt `stamps` array that fails `recordFrom` is treated as missing, which resets that key. That fails open for a damaged item. Normal writes store a number array.

Required action: none.

### 6.5 Other routes and allowlist

Status: **PASS**

`reserveTestSend` is called only from `handleMarketingMail`. The HTTP handler calls `sendTest` only from `POST /marketing/settings/test-email`. That route does not call `campaignRecipientAllowed`. The allowlist test in `marketing.test.ts` sends to `anyone@example.net` with an empty list and expects success, and expects `campaignRecipientAllowed` to stay false for that address. That test passed.

Connection tests are not counted. The handler test `does not count a connection test...` passed.

Remaining risk: a new route that called Nodemailer directly would skip the limiter. No such route exists.

Required action: any future send path has to go through `reserveTestSend` before SMTP.

### 6.6 Audit contents

Status: **PASS** for the password. The recipient address is stored on purpose.

`test_email_limited` records the recipient and `failed`. It does not record the password, the SMTP response, or the mailbox host’s error text. `GET /marketing/settings` returns audit rows to an administrator. That exposes the recipient address to admins, which matches the earlier audit design.

Remaining risk: recipient addresses in the audit table are personal data. They expire after about 365 days (`MARKETING_RETENTION_SECONDS` in `marketing-store.ts`).

Required action: none for the password. Keep audit retention as it is unless a privacy review says otherwise.

## 7. Authentication and Invocation Security

### 7.1 HTTP routes

Status: **PASS** for the API definition and the route code.

These paths exist, each with `security: AdminAccessTokenAuthorizer`, integrated to `AdminApiFunction`:

- `GET` and `POST /marketing/settings` (template lines 670–688)
- `POST /marketing/settings/test-connection` (lines 689–698)
- `POST /marketing/settings/test-email` (lines 699–708)
- `POST /marketing/senders`, `POST /marketing/senders/{senderId}`, and `POST /marketing/allowlist` follow the same authorizer. `tests/admin-api-protection.test.ts` passed and checks every admin data route.

`authorizer.ts` lines 41–46 sets `hasAdmin: "true"` only when `decide` returns `allow`. `authorize.ts` lines 60–65 verifies the access token with `groups: "admin"` (`config.ts` line 1). A missing admin group becomes `forbidden` and `isAuthorized: false`.

`routes.ts` lines 53–60 and 98–102 run before marketing handlers. A missing `hasAdmin` is 401. Any other value is 403. The test `returns 401 when the admin claim is missing and 403 when it is false` covers all seven marketing routes. It passed.

There is no `/marketing/campaigns` path. The unit test expects 404. It passed.

Remaining risk: the route trusts the authorizer context. It does not verify the JWT again. A same-account caller who can `lambda:InvokeFunction` the admin function and supply `hasAdmin: "true"` would be treated as an administrator. This template’s resource policies on the admin function allow API Gateway on named routes, not a public principal. Other account roles were not listed.

Required action: no auth redesign in this phase. Confirm live invoke permissions for the admin function when IAM is reviewed.

### 7.2 Who can invoke the mail function

Status: **PARTIAL**

`MarketingMailInvokePermission` (`template.yaml` lines 1424–1430) allows `lambda:InvokeFunction` with principal `!GetAtt AdminApiRole.Arn`. There is no API Gateway permission, no function URL, and no `Principal: "*"`.

That resource policy allows the admin role. In the same account, Lambda also allows a caller whose identity policy grants `lambda:InvokeFunction` on the function, even when the resource policy does not name them. This template does not grant that action to any other role. The execution-policy test that passed asserts the inline policy has no `lambda:*` allow on `*` or `function:*`.

This audit did not list live roles. It does not claim that some other live role can invoke the function. It also does not claim the resource policy by itself denies every other principal in the account.

Remaining risk: a future identity policy with `lambda:InvokeFunction` on `*` would reach the mail function and could read the password by using it to send mail, or rotate `actorSub` to weaken the per-admin cap.

Required action: when the function exists, confirm no other principal has invoke on it. Do not add an API route to the mail function.

## 8. Campaign Separation and Allowlist

Status: **PASS**

`campaignRecipientAllowed` (`marketing-policy.ts` lines 38–42) returns false for an empty list, false for an invalid address, and compares trimmed lower-case addresses. Duplicate entries do not change the result. The tests for those cases passed.

`marketing-routes.ts` does not reference `campaignRecipientAllowed`. A source assertion in `marketing.test.ts` checks that, and it passed. The only schedule in the contact template is the contact retry rule (`ScheduleExpression: rate(5 minutes)` at line 223). No marketing EventBridge rule, queue, or campaign route was found.

`MarketingBoard.tsx` lines 214–220 say campaign sending is not implemented, describe the list as a future server-side check, and say test messages can use any address.

Remaining risk: the helper will not run unless a future send path calls it. Phase 1 does not have that path, which is the agreed scope.

Required action: the future delivery path has to call `campaignRecipientAllowed` immediately before SMTP, in one place. Do not start that work in Phase 1.

## 9. Demo/Production Isolation

Status: **PASS** for the repository’s render and change-set checks. **NOT VERIFIED** for a live change set.

The credential table, rate table, mail log group, mail role, mail function, and mail invoke permission are between `# BEGIN DEMO MARKETING RESOURCES` and `# END DEMO MARKETING RESOURCES` (the region ends at line 1431). Admin environment variables that name them sit in the demo admin region, which the production renderer also removes.

`scripts/render-contact-template.mjs` deletes that region and then throws if names such as `MarketingCredentialTable`, `occasionfun-co-uk-demo-marketing-credentials`, `MarketingMailFunction`, and `occasionfun-co-uk-demo-marketing-mail` remain. `marketingAdditionsAllowed` (`scripts/assert-safe-change-set.mjs` lines 92–94) is true only when `environment === "demo"`. `MARKETING_UPDATE_ADDITIONS` includes the new logical IDs (lines 76–81). Production, and a call that omits the environment, does not allow those adds.

`template-environment.test.ts`, `marketing-boundary.test.ts`, and `deployment-safety.test.ts` passed in this audit.

The customer-managed file `infra/iam/occasionfun-cloudformation-demo-marketing-policy.json` allows table control-plane actions on the three demo marketing tables, and role, function, and log-group lifecycle for `occasionfun-co-uk-demo-marketing-mail` only. It has no data-plane `GetItem` or `PutItem`, no `DeleteTable`, no leads table, no production names, and no Secrets Manager. `tests/marketing-iam.test.ts` passed and also asserts the deploy scripts do not reference that file or `attach-role-policy`.

Remaining risk: a resource added outside the marked regions would survive production rendering. The marketing resources that were read are inside the regions.

Required action: do not attach this policy to the production CloudFormation role. Do not copy these resources outside the demo markers.

### What the repository proves about the deploy blocker

`infra/iam/occasionfun-cloudformation-demo-execution-policy.json` lines 209–231 deny `iam:CreateRole`, `iam:DeleteRole`, `lambda:CreateFunction`, and `lambda:DeleteFunction` on every resource except:

- `occasionfun-co-uk-demo-admin-authorizer`
- `occasionfun-co-uk-demo-admin-api`
- `occasionfun-co-uk-demo-analytics-ingest`

Lines 233–246 deny `logs:CreateLogGroup` and `logs:DeleteLogGroup` except the log groups for those same three functions. `occasionfun-co-uk-demo-marketing-mail` does not appear anywhere in that file. This audit’s search of the file found no match.

The test `stays under the inline policy quota` passed and asserts the inline document is 10,201 non-whitespace characters, under the 10,240 quota. The headroom is 39 characters. The new role, function, and log-group ARNs do not fit in the `NotResource` lists.

An explicit `Deny` wins over an `Allow` in another policy. Attaching `occasionfun-cloudformation-demo-marketing-policy.json` would add an Allow for `CreateFunction` on the mail function. The inline Deny for `CreateFunction` on every function except the three named ones would still deny it. The same applies to `CreateRole` and `CreateLogGroup`.

This proves the policy document in the repository. It does not prove the live role’s attached policy is byte-for-byte that document. The test locks a hash of this file against the previously recorded live authorisation. This audit did not call IAM to compare them.

### What an operator must verify in AWS

1. Whether the live demo CloudFormation role still has this inline Deny.
2. That the marketing customer-managed policy is not attached to the production role, and is not attached anywhere until the Deny exceptions can include the mail role, function, and log group.
3. That making room in the inline policy is an intentional change to a size-locked document. This audit did not edit it.

Until that Deny is changed, a demo deploy cannot create `occasionfun-co-uk-demo-marketing-mail`, its role, or its log group. The credential table’s control-plane Allow has the same practical limit if creating the table is tied to a change set the role cannot finish, but the hard stop called out here is the explicit Deny on the new function, role, and log group.

## 10. Automated Test Results

These results were observed in this audit, not copied from the correction summary.

| Suite | Result |
| --- | --- |
| Admin typecheck | Passed |
| Admin Vitest | 83 passed |
| Contact-template Vitest | 41 passed |
| Root typecheck | Passed |
| Marketing IAM, boundary, UI, API protection, deployment safety, admin identity | 61 passed |
| Execution-policy file tests | 8 passed |

Covered by tests that passed:

- Password replacement, blank retention, missing initial password, and absence from the HTTP body
- Credential writer uses put only and hides an error that contains the password
- Connection test of a saved mailbox does not receive the password
- Mail payload with a password, message, or function error is not returned
- Legacy `verified` maps to `smtp-accepted`; email change clears it
- Client `verificationStatus` is rejected
- 401 and 403 on every marketing route
- Test send outside the allowlist
- Limits of 5 and 3, window reset, case and whitespace, concurrent reservations on the in-memory store
- Connection tests do not consume the counter
- Production render removes the new names
- Production change-set mode rejects the marketing additions
- Mail role template does not name leads or the contact secret

Not covered, or only covered indirectly:

- A DynamoDB `TransactWriteItems` call. Concurrency is proven on the in-memory store.
- One HTTP test that reaches the real limiter and returns 429. The route test uses a fake gateway that returns `rate_limited`. The handler test stops before SMTP with the real limiter and a fake mailer. Together they cover the chain. They are two tests, not one process.
- Plus-address or dot-variant recipients.
- The live execution role.
- A signed-in browser session.

## 11. Browser Verification Status

Signed-in Demo browser verification is still pending.

`tests/admin-marketing.test.tsx` renders `MarketingBoard` with a mocked API. It checks a blank password field, the “campaign sending is not implemented” copy, the SMTP-accepted explanation, and an edit that saves name and email without a status field. That file passed.

This audit did not open `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com` and did not sign in. The component test does not prove the deployed API, Cognito, or the mail function.

## 12. Deployment Blockers

1. The repository’s inline execution policy denies creation of any Lambda, IAM role, or log group except the three existing demo functions. The mail function is not one of them. An Allow in the marketing policy cannot override that Deny. The inline document has 39 characters of room, which is not enough for the new ARNs. Live IAM was not read.
2. The marketing customer-managed policy is not attached by the deploy scripts. Attaching it to the production role is not a fix and must not be done.
3. Until the mail function exists, connection tests and test emails cannot run in AWS, even if the credential table were created. The admin code invokes that function.

No change set was created by this audit.

## 13. Remaining Risks and Required Actions

1. Accept or revisit PITR disabled on the credential table. Source status: declared and documented in the template. Live backups: not verified.
2. Resolve the execution-role Deny before a demo deploy. Do not attach the marketing policy to production.
3. After deploy, confirm live roles match section 4 and that no other principal can invoke the mail function.
4. Run one signed-in pass: save a password, reload and confirm it is not shown, save again with a blank password, edit a sender email and confirm the status clears, and send a sixth test to see 429.
5. Keep `actorSub` assigned only by the admin route. A direct invoke can choose it and open a new administrator bucket. The HTTP API does not expose that field.
6. A failed SMTP attempt consumes a rate-limit slot. That matches the code. It is not a bypass.
7. Do not store the password on the settings item. Admin `GetItem` on that table would return it.
8. Campaign sending remains out of scope. The allowlist helper is not a live gate.

## 14. Final Phase 1 Recommendation

**CONDITIONALLY READY — SPECIFIC ITEMS REMAIN**

| Question | Judgement |
| --- | --- |
| Source-code security of the accepted Phase 1 corrections | The credential split, status wording, rate limit, campaign separation, and demo/production markers are present in the source and are backed by the tests that passed. |
| Automated test coverage | Sufficient for those source rules. DynamoDB and a single end-to-end 429 were not executed. |
| Signed-in Demo browser verification | Not done. |
| Live AWS deployment permissions | Not verified. The repository policy blocks creating the mail function until an operator changes the inline Deny. |

Do not sign off Phase 1 as deployed or as browser-proven. Do not start Phase 2. The source can be approved as the Phase 1 correction once the operator accepts the PITR choice and the deploy-blocker is understood. A real mailbox should wait until the mail function can be created and the signed-in checks in section 13 have been run.
