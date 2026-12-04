# Email Marketing Step 1 — Live Demo API Audit

Read-only check of the deployed Demo backend and the local Demo frontend configuration. No CloudFormation change, IAM change, resource change, SMTP read, Amplify publish, production change, or marketing send was made. No POST, PUT, PATCH, or DELETE request was sent. Environment values were not printed.

Evidence was read on 2026-11-28 from account `796174527529`, region `eu-west-2`, as `arn:aws:sts::796174527529:assumed-role/AWSReservedSSO_AdministratorAccess_34a9613e80846402/nitin.bhatt`. The isolated template used for comparison is `infra/contact-api/template.demo-marketing.yaml`. Production was not read in this audit.

## 1. CloudFormation verification

| Check | Evidence | Status |
| --- | --- | --- |
| Stack status | `occasionfun-co-uk-contact` is `UPDATE_COMPLETE`, last updated `2026-11-28T14:36:40Z`. Output `DeploymentEnvironment` is `demo`. | PASS |
| Marketing inventory | 35 logical resources whose names start with `Marketing` are in the stack. Every one is `CREATE_COMPLETE`. | PASS |
| Four Lambda functions | `MarketingMailFunction`, `MarketingSendFunction`, `MarketingScheduleFunction`, and `MarketingUnsubscribeFunction` exist as `occasionfun-co-uk-demo-marketing-mail`, `-send`, `-schedule`, and `-unsubscribe`. | PASS |
| Five DynamoDB tables | `occasionfun-co-uk-demo-marketing-settings`, `-credentials`, `-rate-limits`, `-directory`, and `-campaigns`. | PASS |
| Two SQS queues | `occasionfun-co-uk-demo-marketing-send` and `occasionfun-co-uk-demo-marketing-send-dlq`. | PASS |
| One-minute schedule | Rule `occasionfun-co-uk-demo-marketing-schedule` is `ENABLED` with `rate(1 minute)`. Its target is `occasionfun-co-uk-demo-marketing-schedule`. | PASS |
| SQS event source mapping | Mapping `02e0ee47-4b77-4bb7-b9be-65e2b31bc451` is `Enabled`, batch size 5, from queue `occasionfun-co-uk-demo-marketing-send` to the send function. | PASS |
| Send reserved concurrency | `lambda get-function-concurrency` for the send function returns `2`, matching `ReservedConcurrentExecutions: 2`. The other three marketing functions have no reserved concurrency, matching the template. | PASS |

The same inventory includes the public HTTP API `MarketingPublicHttpApi` (`ccye2r23v3`), its `$default` stage, the four roles, the four log groups, the route permissions, and the schedule permission. Stack outputs used below: admin base `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com`, contact `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact`. The contact SMTP secret output was not read.

## 2. API route and authorisation matrix

Live HTTP APIs in this stack:

| API | Logical resource | Routes |
| --- | --- | --- |
| `0yjlr5feea` | `AdminHttpApi` | Admin and marketing routes below |
| `ccye2r23v3` | `MarketingPublicHttpApi` | `GET /u/{token}` only |
| `0e6zpkvbkj` | `ContactHttpApi` | `POST /contact` only |
| `aemswyltyc` | `AnalyticsHttpApi` | `POST /analytics/collect`, `POST /analytics/measure` |

The admin API has one authorizer, `AdminAccessTokenAuthorizer`, type `REQUEST`. Every admin route uses it. The public API has no authorizer.

| Method and path | Integration | Authorisation | Classification | Status |
| --- | --- | --- | --- | --- |
| `GET /health` | `occasionfun-co-uk-demo-admin-api` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `GET /enquiries` | `occasionfun-co-uk-demo-admin-api` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `GET /enquiries/summary` | `occasionfun-co-uk-demo-admin-api` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `GET /enquiries/{idempotencyKey}` | `occasionfun-co-uk-demo-admin-api` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `PATCH /enquiries/{idempotencyKey}` | `occasionfun-co-uk-demo-admin-api` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `GET /analytics/summary` | `occasionfun-co-uk-demo-analytics-report` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `GET /marketing/settings` | `occasionfun-co-uk-demo-admin-api` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `POST /marketing/settings` | `occasionfun-co-uk-demo-admin-api` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `POST /marketing/settings/test-connection` | `occasionfun-co-uk-demo-admin-api` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `POST /marketing/settings/test-email` | `occasionfun-co-uk-demo-admin-api` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `POST /marketing/senders` | `occasionfun-co-uk-demo-admin-api` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `POST /marketing/senders/{senderId}` | `occasionfun-co-uk-demo-admin-api` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `POST /marketing/allowlist` | `occasionfun-co-uk-demo-admin-api` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `GET /marketing/workspace` | `occasionfun-co-uk-demo-admin-api` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `POST /marketing/workspace` | `occasionfun-co-uk-demo-admin-api` | `AdminAccessTokenAuthorizer` | Admin | PASS |
| `GET /u/{token}` | `occasionfun-co-uk-demo-marketing-unsubscribe` | none (`NONE`) | Public unsubscribe, separate API `ccye2r23v3` | PASS |

These marketing routes match the isolated template. `GET /u/{token}` is not on the admin API, and it does not use `AdminAccessTokenAuthorizer`. No marketing route is missing its authorizer. `POST /marketing/campaigns` is not a route in the template or on the live API; campaign actions go through `POST /marketing/workspace`.

## 3. Lambda health

| Function | State | Last update | Runtime | Handler | Role | Timeout | Memory | Last modified | Reserved concurrency |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `occasionfun-co-uk-demo-marketing-mail` | Active | Successful | nodejs24.x | `mail.handler` | `occasionfun-co-uk-demo-marketing-mail` | 8 | 256 | 2026-11-28T14:37:22Z | none |
| `occasionfun-co-uk-demo-marketing-send` | Active | Successful | nodejs24.x | `send.handler` | `occasionfun-co-uk-demo-marketing-send` | 20 | 256 | 2026-11-28T14:39:14Z | 2 |
| `occasionfun-co-uk-demo-marketing-schedule` | Active | Successful | nodejs24.x | `schedule.handler` | `occasionfun-co-uk-demo-marketing-schedule` | 30 | 256 | 2026-11-28T14:39:13Z | none |
| `occasionfun-co-uk-demo-marketing-unsubscribe` | Active | Successful | nodejs24.x | `unsubscribe.handler` | `occasionfun-co-uk-demo-marketing-unsubscribe` | 8 | 256 | 2026-11-28T14:37:31Z | none |

Environment names only:

- Mail: `MARKETING_CREDENTIAL_TABLE_NAME`, `MARKETING_RATE_TABLE_NAME`
- Send: `MARKETING_CAMPAIGN_TABLE_NAME`, `MARKETING_CREDENTIAL_TABLE_NAME`, `MARKETING_DIRECTORY_TABLE_NAME`, `MARKETING_PUBLIC_BASE_URL`, `MARKETING_SMTP_MAX_PER_MINUTE`, `MARKETING_TABLE_NAME`
- Schedule: `MARKETING_CAMPAIGN_TABLE_NAME`, `MARKETING_DIRECTORY_TABLE_NAME`, `MARKETING_PUBLIC_BASE_URL`, `MARKETING_SEND_QUEUE_URL`
- Unsubscribe: `MARKETING_CAMPAIGN_TABLE_NAME`, `MARKETING_DIRECTORY_TABLE_NAME`

Runtime, handler, timeout, memory, and send concurrency match the isolated template.

CloudWatch `filter-log-events` from `2026-11-28T14:30:00Z`, pattern `?ERROR ?Error ?Exception ?Runtime.ImportModuleError`, limit 15, returned zero events for all four log groups. The filter itself succeeded, so the groups exist. The schedule log group has a latest event at `2026-11-28T15:06:30Z`. That message was not read. This shows the schedule function has been invoked since deployment and that the error filter found no matching failure line. It does not prove a campaign was delivered.

| Check | Status |
| --- | --- |
| Function state, runtime, handler, role, timeout, and memory | PASS |
| Environment names recorded and values withheld | PASS |
| Send reserved concurrency is 2 | PASS |
| No matching CloudWatch error or startup-failure lines since 14:30Z | PASS |

## 4. Safe API connectivity

Unauthenticated GET only. A 401 on an admin route is protection, not an application failure. `GET /u/{token}` was not called, because that route records an unsubscribe.

| Request | Status code | Result | Status |
| --- | --- | --- | --- |
| `GET https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com/` | 404 | API responds. There is no root route. | PASS |
| `GET .../health` | 401 | Admin authorizer rejected the request with no token. | PASS |
| `GET .../marketing/settings` | 401 | Admin authorizer rejected the request with no token. | PASS |
| `GET .../marketing/workspace` | 401 | Admin authorizer rejected the request with no token. | PASS |
| `GET https://ccye2r23v3.execute-api.eu-west-2.amazonaws.com/` | 404 | Public API responds. There is no root route. The token route was not called. | PASS |

No signed-in call was made. Authenticated workspace behaviour is not verified.

## 5. Frontend configuration

The local build `.next` exists. Build id `x08lAirQrMABPpDVPf_r7`, build manifest written `2026-11-28T12:57:03Z`. `MarketingDesk.tsx` and `marketing-api.ts` were last written at `2026-11-28T12:53:59Z` and `2026-11-28T12:53:37Z`, before that build. This audit did not rebuild or publish.

| Check | Evidence | Status |
| --- | --- | --- |
| `NEXT_PUBLIC_ADMIN_API_BASE` points at the Demo admin API | `.env.local` sets `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com`. `src/lib/admin/marketing-api.ts` reads that variable. The local build contains `0yjlr5feea` six times. | PASS |
| `NEXT_PUBLIC_CONTACT_ENDPOINT` points at the Demo contact API | CI demo job sets `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact`. `ContactForm.tsx` reads the variable. The local build contains `0e6zpkvbkj` twice. `.env.local` does not currently define this variable. | PASS for the existing build and CI job. The current `.env.local` would not supply it on a new local build. |
| No production API identifier in the Demo build | Scan of 710 build files: `k20xd6a2pd` 0, `occasionfun-co-uk-prod` 0. Source under `src` also has neither identifier. | PASS |
| Email Marketing navigation and workspace | `modules.ts` has section id `marketing`, label `Email Marketing`. `AdminPanel.tsx` renders `MarketingDesk` for that section. The build contains `Email Marketing` twice, `Email marketing` four times, and `marketing/workspace` twice. | PASS |
| No SMTP password in frontend files | Source and build search found no `smtpPassword`, `SMTP_PASSWORD`, or `MARKETING_SMTP`. The only related marker is the boolean label `passwordSet` in two build files. | PASS |

The public unsubscribe API id `ccye2r23v3` does not appear in the local build. Amplify app `d2oib89bmco9su` was not read, so the published site at `https://demo.d2oib89bmco9su.amplifyapp.com` was not verified. The demo CI job sets `NEXT_PUBLIC_CONTACT_ENDPOINT` and does not set `NEXT_PUBLIC_ADMIN_API_BASE`.

## 6. Errors, missing items, and blockers

- No failed marketing stack resources, no Lambda update failure, and no matching CloudWatch error line since `2026-11-28T14:30:00Z`.
- Authenticated admin behaviour was not called. The 401 results only prove the authorizer rejects a missing token.
- SMTP settings, a test message, and campaign delivery were not exercised.
- The hosted Amplify environment was not read. A published Demo build will not point at the admin API unless `NEXT_PUBLIC_ADMIN_API_BASE` is already set on that branch. The workflow does not set it.
- `.env.local` has the admin API base and does not have `NEXT_PUBLIC_CONTACT_ENDPOINT`. The existing local build still contains the Demo contact API id.
- Production was not inspected in this audit.

## 7. Check summary

| Check | Status |
| --- | --- |
| Stack `UPDATE_COMPLETE` and demo outputs | PASS |
| 35 marketing resources, all `CREATE_COMPLETE` | PASS |
| Four functions, five tables, two queues | PASS |
| Enabled one-minute schedule targeting the schedule function | PASS |
| Enabled SQS mapping, batch 5, send reserved concurrency 2 | PASS |
| Admin marketing routes use `AdminAccessTokenAuthorizer` | PASS |
| Public `GET /u/{token}` is a separate unauthorised API | PASS |
| Lambda runtime, handler, role, size, and environment names | PASS |
| No matching startup or error logs since deployment | PASS |
| Safe unauthenticated GET results | PASS |
| Local build and `.env.local` admin API base | PASS |
| Local build contact API identifier | PASS |
| No production API identifier in the local build | PASS |
| Email Marketing navigation and workspace in source and build | PASS |
| No SMTP password in frontend source or build | PASS |
| Signed-in admin API call | NOT VERIFIED |
| Hosted Amplify Demo environment | NOT VERIFIED |
| SMTP connection, test email, and campaign delivery | NOT VERIFIED |

## Next action

Step 2 is frontend connection and signed-in browser verification: confirm the Demo Amplify branch has `NEXT_PUBLIC_ADMIN_API_BASE` set to `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com`, then sign in on the Demo admin panel and open Email Marketing. Do not publish, send mail, or change AWS until that check is authorised.
