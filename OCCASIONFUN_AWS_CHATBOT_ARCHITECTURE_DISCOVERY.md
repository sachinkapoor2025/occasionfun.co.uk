# OccasionFun AWS chatbot architecture discovery

Date: 29 November 2026
Account checked: `796174527529`
Region checked: `eu-west-2`
This was read-only. No resource, secret, record, or repository source file was changed. No email was sent.

The caller was `assumed-role/AWSReservedSSO_AdministratorAccess_34a9613e80846402`. That session worked for the inventory below, then returned `ExpiredToken` / `ExpiredTokenException`. Calls after that point are marked **Blocked by permissions** even though the role itself is AdministratorAccess. The refresh needs a new `aws login`. It was not started, because it requires an interactive browser.

Labels: **AWS verified**, **Repository verified**, **Inferred**, **Not verified**, **Blocked by permissions**.

## 1. Account and region

**AWS verified.** `sts get-caller-identity` returned account `796174527529` in the working session. Every successful API call used `--region eu-west-2`. The CLI config default region is `us-east-1`; the explicit region flag was used so that default was not the inventory region.

There are nine HTTP APIs and no REST APIs. There are no API Gateway custom domain names in this region (`get-domain-names` returned an empty list for both HTTP and REST).

Five of the APIs belong to other products in the same account (`spicycorner` and a prices API). They are listed so the four OccasionFun gateways are not assumed to be the only ones. They are not part of the chatbot recommendation.

## 2. API Gateway inventory

No deployed route on any of the nine APIs contains `/chat`. **AWS verified.**

### Contact API (Demo)

**AWS verified.**

| Field | Value |
| --- | --- |
| Name | `occasionfun-co-uk-contact` |
| ID | `0e6zpkvbkj` |
| Type | HTTP |
| Created | 2026-11-10 |
| Stage | `$default`, auto-deploy, last updated 2026-11-10T15:30:16Z |
| Custom domain | none |
| Routes | `POST /contact` only, authorization `NONE`, integration `zd8biu4` |
| Authorizers | none |
| Throttle | burst 10, rate 5 |
| Access logs | not configured |
| Detailed metrics | enabled |

The integration ID is verified. The Lambda ARN behind `zd8biu4` was **not verified**, because `get-integrations` was not called before the token expired. **Inferred** that it is `occasionfun-co-uk-contact`, from the function name, the template, and the fact that this is the only Demo contact function.

CORS was **AWS verified** earlier on 29 November 2026, before this expiry: origins `https://occasionfun.co.uk`, `https://www.occasionfun.co.uk`, `https://d2oib89bmco9su.amplifyapp.com`, `https://demo.d2oib89bmco9su.amplifyapp.com`; methods `POST` and `OPTIONS`; header `content-type`; max age 600. `http://localhost:3000` is not included. `GET /chat/conversations` returned API Gateway `{"message":"Not Found"}`, which is a missing route, not a Lambda body.

### Admin API (Demo)

**AWS verified.**

| Field | Value |
| --- | --- |
| Name | `OccasionFun demo admin API` |
| ID | `0yjlr5feea` |
| Type | HTTP |
| Created | 2026-11-22 |
| Stage | `$default`, auto-deploy, last updated 2026-11-28T14:38:09Z |
| Custom domain | none |
| Authorizer | `5zjxb5`, name `AdminAccessTokenAuthorizer`, type `REQUEST`, payload 2.0, result TTL 0 |
| Authorizer Lambda | `occasionfun-co-uk-demo-admin-authorizer` |
| Throttle | burst 20, rate 10 |
| Access logs | not configured |
| Detailed metrics | enabled |

Every route uses that authorizer (`CUSTOM`). There is no public route and no chatbot route.

| Method and path | Integration |
| --- | --- |
| `GET /health` | `eowto6m` |
| `GET /enquiries` | `tl0mjd4` |
| `GET /enquiries/summary` | `n95gryr` |
| `GET /enquiries/{idempotencyKey}` | `aqmk3rh` |
| `PATCH /enquiries/{idempotencyKey}` | `axp7h9v` |
| `GET /analytics/summary` | `06txciv` |
| `GET /marketing/settings` | `ni25khf` |
| `POST /marketing/settings` | `123xyhv` |
| `POST /marketing/settings/test-connection` | `6cqdm33` |
| `POST /marketing/settings/test-email` | `dky2ipl` |
| `GET /marketing/workspace` | `qisc421` |
| `POST /marketing/workspace` | `i4umui3` |
| `POST /marketing/senders` | `0n0r3yc` |
| `POST /marketing/senders/{senderId}` | `85uhmz1` |
| `POST /marketing/allowlist` | `26jadgj` |

The identity-source field came back null in the query. Which header the authorizer reads was **not verified** from the API object. CORS for this API was **not verified** after the token expired.

### Analytics API (Demo)

**AWS verified.**

| Field | Value |
| --- | --- |
| Name | `OccasionFun demo analytics ingestion` |
| ID | `aemswyltyc` |
| Type | HTTP |
| Created | 2026-11-25 |
| Stage | `$default`, auto-deploy, last updated 2026-11-25T14:52:11Z |
| Routes | `POST /analytics/collect` (`26kr56g`), `POST /analytics/measure` (`a2bsvwu`), both authorization `NONE` |
| Authorizers | none |
| Throttle | burst 10, rate 5 |
| Access logs | not configured |
| Detailed metrics | enabled |

CORS was **not verified** in the calls that succeeded.

### Unsubscribe API (Demo marketing public)

**AWS verified.**

| Field | Value |
| --- | --- |
| Name | `occasionfun-co-uk-demo-marketing-public` |
| ID | `ccye2r23v3` |
| Type | HTTP |
| Created | 2026-11-28 |
| Stage | `$default`, auto-deploy, last updated 2026-11-28T14:37:44Z |
| Routes | `GET /u/{token}` only, authorization `NONE`, integration `zpsbsu3` |
| Authorizers | none |
| Throttle | burst 5, rate 2 |
| Access logs | not configured |
| Detailed metrics | disabled |

This is the public unsubscribe gateway, not a general mail API. CORS was **not verified**.

### Production contact API

**AWS verified. Not modified.**

| Field | Value |
| --- | --- |
| Name | `occasionfun-co-uk-prod-contact` |
| ID | `k20xd6a2pd` |
| Stage | `$default`, updated 2026-11-11 |
| Routes | `POST /contact` only, authorization `NONE`, integration `y3r7zma` |
| Authorizers | none |
| Throttle | burst 10, rate 5 |
| Access logs | not configured |

No chatbot route is deployed on Production.

### Other APIs in the same account

**AWS verified** as present, and outside OccasionFun. No authorizers and no access logs.

| Name | ID | Stage | Routes |
| --- | --- | --- | --- |
| `spicycorner-prod` | `5qzima7ctj` | `prod` | `GET /health`, `ANY /{proxy+}` |
| `spicycorner-dev` | `fj0bl5mtoa` | `dev` | `GET /health`, `ANY /{proxy+}` |
| `spicycorner-dev` | `o907brax3b` | `dev` | `GET/OPTIONS /prices`, `GET/OPTIONS /prices/{commodity}`, `GET/OPTIONS /prices/{commodity}/history` |
| `spicycorner-prod` | `wk0xtcqx64` | `prod` | same prices routes |

Their throttle settings are unset. Their Lambda targets were not resolved.

## 3. Lambda inventory

**AWS verified** for every function whose name contains `occasionfun`. Environment names are listed. Values were not requested and are not shown. No function name contains `chat`. No layers are attached. Reserved concurrency was **blocked by permissions** (`get-function-concurrency` ran after the token expired). The deployed zip was not downloaded, so the source inside the package was not string-searched.

### Contact and retry

| Function | Runtime | Handler | Last modified | Timeout | Memory | Code size | Role |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `occasionfun-co-uk-contact` | nodejs24.x | `handler.handler` | 2026-11-16T10:35:21Z | 30s | 256 MB | 223788 | `occasionfun-co-uk-contact-ContactFunctionRole-gcznbGrVm1uN` |
| `occasionfun-co-uk-contact-retry` | nodejs24.x | `handler.retryHandler` | 2026-11-16T10:35:22Z | 60s | 256 MB | 223788 | `occasionfun-co-uk-contact-ContactRetryFunctionRole-YgUp8DkLDs9G` |

ARN prefix: `arn:aws:lambda:eu-west-2:796174527529:function:` plus the function name.

Environment names on both: `LEADS_TABLE_NAME`, `LEAD_RETENTION_DAYS`, `NOTIFICATION_SUBJECT_PREFIX`, `SMTP_SECRET_ARN`, `SMTP_FROM`, `SMTP_TO`.

`CHATBOT_ENABLED` and `CHATBOT_EMAIL_DELIVERY` are absent. **AWS verified.**

Demo contact, Demo retry, Production contact, and Production retry all have the same code size, 223788 bytes, and were all modified on 16 November 2026. **Inferred:** they are the same pre-chatbot package. That is not a hash comparison; `CodeSha256` was not re-read this session.

Production functions exist and were listed only. They were not changed. Their env names match the Demo contact functions, including the absence of chatbot flags.

### Other Demo functions

| Function | Handler | Last modified | Timeout | Env names only |
| --- | --- | --- | --- | --- |
| `occasionfun-co-uk-demo-admin-api` | `handler.api` | 2026-11-28T16:25:34Z | 15s | `LEADS_TABLE_NAME`, `ENVIRONMENT`, `COGNITO_REGION`, `COGNITO_CLIENT_ID`, `COGNITO_USER_POOL_ID`, `MARKETING_CREDENTIAL_TABLE_NAME`, `MARKETING_MAIL_FUNCTION_NAME`, `MARKETING_CAMPAIGN_TABLE_NAME`, `MARKETING_PUBLIC_BASE_URL`, `MARKETING_DIRECTORY_TABLE_NAME`, `MARKETING_TABLE_NAME` |
| `occasionfun-co-uk-demo-admin-authorizer` | `handler.authorizer` | 2026-11-28T14:36:45Z | 5s | `ENVIRONMENT`, `COGNITO_REGION`, `COGNITO_CLIENT_ID`, `COGNITO_USER_POOL_ID` |
| `occasionfun-co-uk-demo-analytics-ingest` | `handler.handler` | 2026-11-25 | 10s | `PAGE_VIEWS_TABLE_NAME`, `VISITORS_TABLE_NAME` |
| `occasionfun-co-uk-demo-analytics-measure` | `measure.handler` | 2026-11-25 | 10s | `TRAFFIC_STATS_TABLE_NAME`, `GEOLITE2_COUNTRY_DB`, `AGGREGATE_MEASUREMENT_ENABLED` |
| `occasionfun-co-uk-demo-analytics-report` | `report.handler` | 2026-11-27 | 15s | `TRAFFIC_STATS_TABLE_NAME` |
| `occasionfun-co-uk-demo-marketing-mail` | `mail.handler` | 2026-11-28 | 8s | `MARKETING_CREDENTIAL_TABLE_NAME`, `MARKETING_RATE_TABLE_NAME` |
| `occasionfun-co-uk-demo-marketing-unsubscribe` | `unsubscribe.handler` | 2026-11-28 | 8s | `MARKETING_CAMPAIGN_TABLE_NAME`, `MARKETING_DIRECTORY_TABLE_NAME` |
| `occasionfun-co-uk-demo-marketing-send` | `send.handler` | 2026-11-28 | 20s | `MARKETING_CREDENTIAL_TABLE_NAME`, `MARKETING_CAMPAIGN_TABLE_NAME`, `MARKETING_PUBLIC_BASE_URL`, `MARKETING_DIRECTORY_TABLE_NAME`, `MARKETING_SMTP_MAX_PER_MINUTE`, `MARKETING_TABLE_NAME` |
| `occasionfun-co-uk-demo-marketing-schedule` | `schedule.handler` | 2026-11-28 | 30s | `MARKETING_SEND_QUEUE_URL`, `MARKETING_CAMPAIGN_TABLE_NAME`, `MARKETING_PUBLIC_BASE_URL`, `MARKETING_DIRECTORY_TABLE_NAME` |

Admin API runtime is nodejs24.x. The authorizer runtime is nodejs22.x. Memory is 256 MB for all of them. Roles are the same-named roles under `arn:aws:iam::796174527529:role/`. Trigger mapping from route integration ID to function ARN is **not verified** except the admin authorizer URI, which names its function.

## 4. DynamoDB

**AWS verified** from `list-tables`. OccasionFun tables in `eu-west-2`:

- `occasionfun-co-uk-leads`
- `occasionfun-co-uk-prod-leads`
- `occasionfun-co-uk-demo-page-views`
- `occasionfun-co-uk-demo-visitors`
- `occasionfun-co-uk-demo-traffic-stats`
- `occasionfun-co-uk-demo-marketing-campaigns`
- `occasionfun-co-uk-demo-marketing-credentials`
- `occasionfun-co-uk-demo-marketing-directory`
- `occasionfun-co-uk-demo-marketing-rate-limits`
- `occasionfun-co-uk-demo-marketing-settings`

There is no chatbot table. No table item was read.

`DescribeTable` for `occasionfun-co-uk-leads` was **blocked by permissions** after the token expired. An earlier read-only `DescribeTable` on 29 November 2026 returned status `ACTIVE`, ARN not requested, and partition key `idempotencyKey` (`HASH`) only. That query did not ask for GSIs, TTL, PITR, encryption, or streams, so those attributes are **not verified** live.

**Repository verified** for the template `LeadsTable` in `infra/contact-api/template.yaml`:

- Billing `PAY_PER_REQUEST`
- Partition key `idempotencyKey`, no sort key
- GSI `notification-due` on `notificationStatus` + `notificationDueAt`, projection `ALL`
- TTL attribute `expiresAt`
- Point-in-time recovery enabled
- SSE enabled
- No stream in the template

**Repository verified** for chatbot storage in `infra/contact-api/src/chatbot-dynamo.ts`: one item per conversation, key `chat#{conversationId}`, `recordType` `"chat"`, messages embedded on the item. Reads are `GetItem`. Writes are conditional `PutItem` and `UpdateItem`. The inactivity sweep uses `Query` on `notification-due`. Chat items omit `expiresAt`, so they would not be deleted by the contact TTL if that TTL is active.

The live table can hold that item shape if the partition key is `idempotencyKey`, which the earlier describe confirmed. The sweep’s GSI is **not verified** on the live table. If it is missing, inactivity completion cannot query due rows until the index exists.

Admin enquiry code accepts only statuses `pending`, `sending`, `sent`, and `failed`, and enquiry IDs of 64 hex characters. Chat statuses and `chat#` UUID keys do not match those filters. **Repository verified.** Whether the deployed admin package matches that source was **not verified**.

## 5. IAM

**Blocked by permissions** for live role policies. `list-attached-role-policies` and `get-role-policy` were not run before the token expired.

**Repository verified** from `infra/contact-api/template.yaml`:

- Contact function role: `dynamodb:PutItem`, `GetItem`, `UpdateItem` on the leads table; `secretsmanager:GetSecretValue` on `SMTP_SECRET_ARN`.
- Retry function role: `GetItem`, `UpdateItem`, `Query` on the table and on `index/notification-due`; the same secret read.
- The template does not grant `kms:Decrypt` separately. Default DynamoDB and Secrets Manager encryption would use the AWS-managed keys through the service actions. A customer-managed key would need an extra grant. Live KMS configuration was **not verified**.
- CloudWatch Logs are created by the Lambda service for the existing log groups. The template defines `/aws/lambda/occasionfun-co-uk-contact` and the retry log group with 30-day retention. Live log policy was **not verified**.

**Repository verified** deploy guard in `scripts/assert-safe-change-set.mjs`: a Demo update may add only these logical IDs for chatbot, and only when the environment is `demo`:

- `ContactFunctionPostChatCreatePermission`
- `ContactFunctionPostChatMessagePermission`
- `ContactFunctionPostChatHistoryPermission`
- `ContactFunctionPostChatSyncPermission`
- `ContactFunctionPostChatEndPermission`
- `ContactFunctionPostChatReopenPermission`

`scripts/deployment-targets.mjs` sets Demo `allowCreate` to false. The Demo CloudFormation role ARN in the deploy script is `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo`. Whether that role can create a new function or a fifth API was **not verified** live.

A new chatbot function, if one were approved later, would need at minimum:

- `dynamodb:GetItem`, `PutItem`, and `UpdateItem` on `occasionfun-co-uk-leads`
- `dynamodb:Query` on `arn:aws:dynamodb:eu-west-2:796174527529:table/occasionfun-co-uk-leads/index/notification-due` for the sweep
- `logs:CreateLogStream` and `logs:PutLogEvents` on its log group
- `secretsmanager:GetSecretValue` on `occasionfun-co-uk/contact/smtp` only if transcript mail is enabled
- no KMS grant unless a customer-managed key is confirmed
- no admin or Cognito permissions

`dynamodb:LeadingKeys` can restrict that role to `chat#*` if a separate role is introduced. The current contact role cannot be limited that way without also breaking contact writes.

## 6. Secrets Manager

**AWS verified.** Names, ARNs, and dates only. Values were not retrieved. Rotation is not enabled on these secrets.

| Name | ARN | Last changed | Last accessed |
| --- | --- | --- | --- |
| `occasionfun-co-uk/contact/smtp` | `arn:aws:secretsmanager:eu-west-2:796174527529:secret:occasionfun-co-uk/contact/smtp-32Px2G` | 2026-11-10 | 2026-11-16 |
| `agmarknet/api-key` | `...secret:agmarknet/api-key-OHVr31` | 2026-10-01 | 2026-10-03 |
| `agmarknet/api-key-dev` | `...secret:agmarknet/api-key-dev-wZTUpo` | 2026-11-29 | 2026-11-29 |
| `agmarknet/api-key-prod` | `...secret:agmarknet/api-key-prod-PkiTRE` | 2026-11-19 | 2026-11-29 |

The only OccasionFun secret is the contact SMTP secret. There is no AI-provider secret. The Agmarknet secrets belong to another product and must not be reused.

**Repository verified.** Grounded replies do not need a secret. `selectInference` uses a model only when `CHATBOT_INFERENCE_PROVIDER`, `CHATBOT_INFERENCE_BASE_URL`, `CHATBOT_INFERENCE_API_KEY`, and `CHATBOT_INFERENCE_MODEL` are all set. None of those names exist on the live contact function. A dedicated Demo secret would be required only after an HTTPS chat-completions provider is approved. A Cursor agent key is not that credential. No secret should be created in this step.

## 7. Existing email architecture

**Repository verified.** Contact mail is `sendMail` in `infra/contact-api/src/handler.ts`. It loads `SMTP_SECRET_ARN` through `smtpSettings()`, sends with `SMTP_FROM` and `SMTP_TO`, and uses the visitor address as `replyTo`. The retry function calls the same send path for due contact notifications.

Chat transcript mail is a separate function, `sendChatMail`, in the same file. It uses the same `smtpSettings()`, `SMTP_FROM`, and `SMTP_TO`. It does not call `sendMail`, so the contact subject and body stay separate. `CHATBOT_EMAIL_DELIVERY` must be the string `enabled` before `sendChatMail` runs. The template sets that variable to `disabled`.

**AWS verified.** The live contact and retry functions have the SMTP variable names and do not have `CHATBOT_EMAIL_DELIVERY`. The secret exists. No mail was sent.

The chatbot can reuse the SMTP secret and the recipient variable without a new mail service. It should keep the disabled flag until a transcript send is explicitly approved. Marketing mail is a different function, `occasionfun-co-uk-demo-marketing-mail`, with its own credential table. It should not be used for enquiry transcripts.

## 8. Admin security

**AWS verified.**

- Admin API `0yjlr5feea`: every route uses Lambda authorizer `occasionfun-co-uk-demo-admin-authorizer`.
- Contact API `0e6zpkvbkj`: `POST /contact` has authorization `NONE`.
- Unsubscribe `GET /u/{token}` has authorization `NONE`.
- Analytics routes have authorization `NONE`.
- The authorizer function’s environment names include `COGNITO_REGION`, `COGNITO_CLIENT_ID`, and `COGNITO_USER_POOL_ID`. Values were not read.
- Admin and contact use different execution roles.

**Repository verified.** `infra/admin/src/authorize.ts` verifies a Cognito access token and requires group `admin`. Missing or invalid tokens are unauthorized (HTTP 401 at the API handler). A valid user outside that group is forbidden (HTTP 403). Pool and client IDs in `scripts/deployment-targets.mjs` are `eu-west-2_Pw5MnHIuu` and `2coqaaar11pbtkrmqb7geprem9`. Those IDs were not re-read from Cognito. **Not verified** live.

Chat routes in the template are plain `POST` routes on the contact API. They do not use the admin authorizer. A visitor token is a random secret stored as a SHA-256 hash on the chat item. It is not a Cognito token.

Live admin role policies were **blocked by permissions**.

## 9. Repository versus deployed Demo

| Item | Repository | Deployed Demo | Label |
| --- | --- | --- | --- |
| Contact routes | `POST /contact` plus six `POST /chat/*` | `POST /contact` only | **AWS verified** gap |
| Contact handler | `handler` branches to `handleChat` when the path starts with `/chat/` | Package dated 2026-11-16, no `CHATBOT_ENABLED` | **Inferred** that the zip predates chat |
| Retry handler | contact retry, then `sweepChat` | Same date and size as contact, no chatbot env | **Inferred** |
| Chatbot flags | `CHATBOT_ENABLED` true on Demo, email `disabled` | names absent | **AWS verified** |
| Leads key | `idempotencyKey` | same key on the earlier describe | **AWS verified** |
| GSI `notification-due` | defined | not re-described | **Not verified** |
| New chatbot Lambda or table | not in the chatbot design | absent | **AWS verified** absence |
| AI secret | not required for grounded replies | absent | **AWS verified** |
| Frontend endpoint | Amplify Demo fallback ends with `/contact` | local `.env.local` does not set it; hosted HTML has no chatbot string | **Repository verified** and prior local check |
| Production | template keeps chatbot disabled | `POST /contact` only, no chatbot env | **AWS verified** for routes and env names |

The chatbot TypeScript sources are untracked. They are not what Amplify has published.

## 10. Deployment gap for the six routes

To make these routes exist on Demo, and only Demo:

1. `POST /chat/conversations`
2. `POST /chat/messages`
3. `POST /chat/history`
4. `POST /chat/sync`
5. `POST /chat/end`
6. `POST /chat/reopen`

the contact stack update has to:

- Publish the contact and contact-retry packages that contain `handleChat` and `sweepChat`.
- Add the six routes on API `0e6zpkvbkj`, method `POST`, integrated to `occasionfun-co-uk-contact`.
- Add the six Lambda invoke permissions. Those are the IDs the change-set checker already allows for Demo.
- Set environment names `CHATBOT_ENABLED=true` and `CHATBOT_EMAIL_DELIVERY=disabled` on both functions.
- Leave `SMTP_SECRET_ARN`, `SMTP_FROM`, and `SMTP_TO` unchanged.
- Confirm the live `notification-due` index before relying on the sweep. That confirmation is still outstanding.
- Release the frontend separately, with `NEXT_PUBLIC_CONTACT_ENDPOINT` ending in `/contact`.

No new table, gateway, or secret is required for the grounded, non-email behaviour. Production API `k20xd6a2pd` must not receive this change.

## 11. Options

### A. Same Contact API, new chatbot Lambda

Security is better if the new role can read and write only `chat#` keys and cannot read the SMTP secret while mail is disabled. The contact package and its role stay as they are. A bug in chat code cannot change `sendMail`.

Operationally this is a new function, a new role, a new log group, and six integrations. The Demo change-set checker does not allow those logical IDs. The shared API throttle, burst 10 and rate 5, still covers contact and chat. A busy chat can throttle the contact form.

Cost is one more Lambda and its logs. At this volume that is small. Maintainability means two packages that must both understand the leads item shape.

Deployment risk is higher than updating the existing function, and it is **not verified** that `occasionfun-cloudformation-demo` may create the function.

### B. Same Contact API, existing Contact Lambda

This is what `handler`, `template.yaml`, and `CHATBOT_UPDATE_ADDITIONS` already describe. The contact path remains `processEnquiry` for every path that does not start with `/chat/`. Transcript mail reuses `smtpSettings()` and stays behind `CHATBOT_EMAIL_DELIVERY`.

Security is weaker than A because the contact role already has the SMTP secret and the whole leads table. Chat does not gain new privilege over contact data; it shares privilege the function already has. Isolation is the `chat#` key, `recordType`, and chat-only statuses, not a separate IAM boundary.

The contact form is affected only if a bad deploy breaks the shared package or the shared throttle. There is no new gateway and no new table. The change set is the smallest of the three. Cost does not add a function. One package is easier to keep consistent with the sweep, which already lives in the retry function.

### C. New API Gateway and new Lambda

This gives a separate throttle, separate CORS, and a separate role. It is the strongest runtime boundary. It is also a fifth OccasionFun HTTP API, a new stage, new logs, and a new set of permissions. The repository deploy guard is built around not adding that gateway. Public and admin separation is already achieved by the authorizer on `0yjlr5feea`; a fifth public API does not improve that split. Cost is another HTTP API, which is low, plus the operational cost of another endpoint for the frontend. Deployment risk is the highest, and the execution role’s right to create an API was **not verified**.

## 12. Recommendation

Use option B for the Demo implementation.

The six routes, the handler branch, the leads-table item shape, the disabled email flag, and the Demo change-set allow-list already match B. A and C need new IAM resources that this discovery could not prove the Demo execution role may create. B does not require a new secret while replies stay on the approved knowledge composer.

Option A is the right later split if chat traffic or SMTP isolation becomes a real problem. It should not be the first Demo release. Option C should not be used. The account already has four OccasionFun gateways, and the public/admin split is the authorizer on the admin API, not the number of gateways.

## 13. Proposed Demo changes

Do not apply these in this task.

- Update `occasionfun-co-uk-contact` and `occasionfun-co-uk-contact-retry` code.
- Add the six `POST` routes and invoke permissions on `0e6zpkvbkj`.
- Set `CHATBOT_ENABLED` to `true` and `CHATBOT_EMAIL_DELIVERY` to `disabled`.
- Do not create a table, an API, or a secret.
- Do not change the SMTP secret or marketing mail.
- Do not change admin authorizers, Cognito, or Production.
- After deploy, check `notification-due` before treating five-minute closure as live.
- Frontend release is a separate commit and Amplify deployment.

## 14. Risks and open questions

- **Blocked by permissions.** Live IAM of the contact roles and of `occasionfun-cloudformation-demo` was not read. The recommendation uses the template and the change-set checker, not a fresh policy document.
- **Not verified.** GSI, TTL, PITR, encryption, and streams on `occasionfun-co-uk-leads`.
- **Not verified.** Lambda zip contents. The date, size, and missing env names are strong evidence, not a code listing.
- **Not verified.** Integration ARN for `zd8biu4` and the other integration IDs.
- **Not verified.** CORS on admin, analytics, and unsubscribe.
- Shared throttle and shared SMTP access are the accepted risks of option B.
- Chat rows have no TTL in source. Retention is still a legal decision, not an AWS default.
- Credentials expired before the last reads. A new `aws login` is required before any later AWS check. This discovery did not start that login.

## Git status

No repository source file was edited. No AWS change was made. No commit or push was made. The only file added by this discovery is `OCCASIONFUN_AWS_CHATBOT_ARCHITECTURE_DISCOVERY.md`.
