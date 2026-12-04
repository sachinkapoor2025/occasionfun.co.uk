# Email marketing demo release readiness

Prepared on 28 November 2026. This is a local review and a proposed IAM document. Nothing was deployed. No CloudFormation change set was created, executed, or deleted. `samcli-deploy1795862325` was not touched. No IAM policy was attached or changed in AWS. The production stack was not accessed.

The module is not ready to deploy until the proposed execution policy below is reviewed and attached in a separate approval, and a change set from the isolated template is inspected. Creating that change set was intentionally not done.

## 1. Infrastructure changes

The isolated package is `infra/contact-api/.aws-sam/build-marketing/template.yaml`. It was rebuilt locally after the test-send change. `sam validate --lint` accepted `template.demo-marketing.yaml`. The build succeeded.

New demo resources, all under `DeployAdminApi`:

| Logical ID | Physical name |
| --- | --- |
| MarketingDirectoryTable | `occasionfun-co-uk-demo-marketing-directory` |
| MarketingCampaignTable | `occasionfun-co-uk-demo-marketing-campaigns` |
| MarketingSendQueue | `occasionfun-co-uk-demo-marketing-send` |
| MarketingSendDeadLetterQueue | `occasionfun-co-uk-demo-marketing-send-dlq` |
| MarketingSendFunction / Role / LogGroup / EventSource | `occasionfun-co-uk-demo-marketing-send` |
| MarketingScheduleFunction / Role / LogGroup / Rule / Permission | `occasionfun-co-uk-demo-marketing-schedule` |
| MarketingUnsubscribeFunction / Role / LogGroup | `occasionfun-co-uk-demo-marketing-unsubscribe` |
| MarketingPublicHttpApi | new HTTP API, `GET /u/{token}` only |
| MarketingWorkspaceGetPermission, MarketingWorkspacePostPermission | routes on the existing admin API |

The admin function and admin role gain directory and campaign access and three environment variables. The existing mail function is unchanged. The leads table, contact functions, and contact API are not given marketing permissions.

The built isolated template contains `/analytics/summary`, `/analytics/collect`, and `/analytics/measure`. It does not contain `AnalyticsActivity`, `/analytics/visitors`, or `/analytics/page-views`. It does not assign `occasionfun-co-uk-prod-leads`, a production function name, or API `k20xd6a2pd`. Two comments still mention the production stack name `occasionfun-co-uk-prod-contact` as the other stack. They are not resource assignments.

Do not deploy with `scripts/deploy-contact-stack.sh` or the `deploy-demo` job. Both package `infra/contact-api/.aws-sam/build/template.yaml`, which is the full template. A push to branch `demo` still runs that job and, after the safety check, executes the change set.

## 2. Proposed CloudFormation execution policy

The attached policy `OccasionFunDemoMarketingPolicy` was not edited. It still has the five original statements for the settings, credential, and rate-limit tables and `occasionfun-co-uk-demo-marketing-mail`.

The proposal is a separate managed policy document, not applied:

`infra/iam/occasionfun-cloudformation-demo-marketing-campaigns-policy.proposed.json`

Compact size is 3851 characters. The managed-policy quota used for this account is 6144. It would be attached later only to `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo`, after review. It is not a replacement of the current marketing policy.

| SID | Purpose | Resource scope |
| --- | --- | --- |
| DemoMarketingCampaignTables | Create and describe the directory and campaign tables, including PITR and TTL. No `dynamodb:DeleteTable` | The two new table ARNs. Index changes use `UpdateTable` on the table ARN |
| DemoMarketingCampaignRoles | Create and delete the send, schedule, and unsubscribe roles and their inline policies, including `iam:TagRole` for stack tags | Those three role ARNs |
| DemoMarketingCampaignPassRole | `iam:PassRole` only when `iam:PassedToService` is `lambda.amazonaws.com` | The same three roles |
| DemoMarketingCampaignFunctions | Create, update, delete, tag, and add or remove invoke permissions | The three new function ARNs |
| DemoMarketingEventSourceMapping | Create, read, update, delete, and list the SQS mapping | The send function ARN and `arn:aws:lambda:eu-west-2:796174527529:event-source-mapping:*`, both conditioned on `lambda:FunctionArn` equal to the send function |
| DemoMarketingScheduleRule | Put, describe, delete, tag, and set targets on the one-minute rule | `arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-demo-marketing-schedule` |
| DemoMarketingQueues | Create, delete, tag, and set attributes on the send queue and the DLQ | Those two queue ARNs |
| DemoMarketingCampaignLogs | Create, delete, tag, and set retention on the three new log groups | The three log-group ARNs, with no `:log-stream:` suffix and no `logs:DescribeLogGroups` |

There is no `Resource: "*"`. The only asterisk is the event-source-mapping UUID, which AWS assigns at creation. `GetEventSourceMapping` and `DeleteEventSourceMapping` are known to be addressed by that UUID. The `lambda:FunctionArn` condition is the intended limit. CloudFormation's request context for a later Get or Delete was not verified, because no change set was created. If a future change set fails on that condition, stop and review the statement. Do not replace it with an unconditioned `*`.

Already covered by the existing inline execution policy, and therefore not repeated:

- Updates to `occasionfun-co-uk-demo-admin-api` and its role.
- API Gateway v2 `POST` on `/apis` and `GET`/`POST`/`PUT`/`PATCH`/`DELETE` on `/apis/*` in `eu-west-2`. That existing grant is wider than this module. The new public HTTP API relies on it. This proposal does not add another API Gateway statement.
- The original marketing mail function, role, logs, and three original tables.

`iam:PassRole` in the proposal cannot pass the admin role, the contact roles, or the production CloudFormation role. It cannot pass these new roles to any service other than Lambda.

## 3. IAM role separation

| Identity | What it needs | What this review did |
| --- | --- | --- |
| CloudFormation execution role `occasionfun-cloudformation-demo` | Control-plane rights to create the resources in section 2. It does not send email and does not read the marketing password | Proposed policy written. Not attached |
| Lambda execution roles inside the template | Send: directory and campaign data, marketing credential `GetItem`, settings `GetItem`, receive and delete on the send queue. Schedule: directory and campaign data, `sqs:SendMessage` on the send queue, no credential. Unsubscribe: directory data only. Admin API: write the password, no credential `GetItem`, no SQS. Mail function: unchanged | Already in the template. Not exercised on AWS |
| CI and deployment identity | The GitHub Actions demo job uses repository access keys, then passes `--role-arn` of the demo CloudFormation role. That caller needs `iam:PassRole` for that role, change-set access, and the SAM artifact bucket. It does not need `sqs:SendMessage` or DynamoDB data access if the execution role creates the resources | The caller policy was not read from AWS. The current job still deploys the full template and executes the change set |

No Lambda role receives the leads table or the contact SMTP secret. The scheduler cannot read the marketing password.

## 4. Resource inventory

Marketing tables:

- Directory and campaign tables: `DeletionPolicy: Retain`, `UpdateReplacePolicy: Retain`, point-in-time recovery on, SSE on.
- Directory TTL attribute is `expiresAt`. Contact items do not set it. Audit items expire after 365 days.
- Campaign table has no TTL.
- Settings table remains Retain with PITR. Credential and rate-limit tables remain Retain. Credential PITR stays off. Rate-limit rows expire.

Indexes that the code queries:

- `email-index` on `gsi1pk = EMAIL#address` for duplicate detection.
- `token-index` on `gsi2pk = TOKEN#token` for unsubscribe.
- `status-index` on `gsi1pk = STATUS#status` for the scheduler. The scheduler now queries `SCHEDULED`, `QUEUED`, and `SENDING` through that index instead of reading every campaign item.
- The workspace list still queries the `CAMPAIGN` partition key.

Queues: visibility timeout 90 seconds, DLQ after 5 receives, DLQ retention 14 days. Worker timeout is 20 seconds. Reserved concurrency is 2. Batch size is 5. Stale `PROCESSING` recovery waits 120 seconds.

Log groups for the send, schedule, and unsubscribe functions retain logs for 30 days.

The leads table resource still has no `DeletionPolicy` in the template. That is pre-existing. `assert-safe-change-set.mjs` still treats `LeadsTable` as protected and rejects replacement. This work did not change the leads resource. Stack deletion behaviour for that table was not changed and was not tested.

SQS queues have no Retain policy. Deleting the stack would delete the queues and the messages in them. The directory and campaign tables would remain.

## 5. Security findings

- Campaign test send is one SMTP message. It reads the saved draft on the server, sanitises HTML again, personalises `firstName`, and uses `https://example.invalid/unsubscribe-preview` instead of a live unsubscribe token. It does not create recipient rows and does not change campaign status. The handler rejects a payload that includes `password`.
- The test uses the existing test-send rate limit. SMTP acceptance is returned as `smtpAccepted: true` and `delivered: false`.
- Public unsubscribe stays on a separate HTTP API with no admin authoriser. Admin workspace routes stay behind `AdminAccessTokenAuthorizer`.
- Opens, clicks, bounces, and complaints remain unavailable. The desk says so.
- The event-source-mapping statement is the broadest new permission. See section 2.
- The existing inline API Gateway `/apis/*` grant is broader than this module and was not widened here.
- Generic SMTP still does not prove delivery. A postal address is not forced into the template. Legal approval is still required.

## 6. Queue and scheduler findings

These orderings are what keep a single recipient from being mailed twice:

1. Worker timeout is 20 seconds, which is less than the 90-second visibility timeout, so SQS does not redeliver a message while that invocation is still running.
2. Visibility timeout is less than the 120-second stale-processing recovery, so a dead worker is recovered only after its message can no longer be in flight from the original receipt.
3. Recovery puts the row back to `QUEUED` and enqueues again. The claim is conditional on `PENDING` or `QUEUED` and an empty claim token. A second worker acknowledges the message without sending.
4. Starting a scheduled campaign uses a conditional status change from `SCHEDULED` to `QUEUED`. A second scheduler pass cannot start it again. This is covered by a unit test.
5. A transient SMTP failure releases the claim and asks SQS to retry. SMTP 550 is stored as `FAILED` and acknowledged. After five attempts a transient failure is stored as `FAILED`.
6. Pause acknowledges the current message without sending and the scheduler ignores `PAUSED` campaigns. Resume sets `QUEUED`. The next minute enqueues the waiting rows.
7. Cancel marks `PENDING` and `QUEUED` rows `CANCELLED`. A worker that has already claimed the row checks the status again and finishes `CANCELLED` without sending. A message already accepted by SMTP cannot be recalled.

Residual risks, not seen in the unit tests against AWS:

- The scheduler enqueues every still-`QUEUED` row once a minute while a campaign is `SENDING`. Those extra messages are duplicates. The claim prevents a second SMTP hand-off. They do increase queue traffic.
- If a worker were ever allowed to run longer than 120 seconds, recovery could reset its claim while it was still sending. The 20-second timeout is what prevents that. Do not raise the timeout above the visibility timeout, or the visibility timeout above the recovery age, without revisiting this.
- The DLQ has no application consumer. A message that fails five receives sits in `occasionfun-co-uk-demo-marketing-send-dlq` for 14 days. Inspect it in the SQS console. The scheduler can still enqueue a new message for a row that remains `QUEUED` or that it recovered from `PROCESSING`, so the DLQ is not the only retry path. Pause or cancel the campaign to stop that.
- There is no in-app DLQ redrive. Replaying the DLQ by hand could send again unless the recipient row is already `ACCEPTED_BY_SMTP`, `FAILED`, `SKIPPED`, or `CANCELLED`.

`MARKETING_SMTP_MAX_PER_MINUTE` is set to `30` in the template. That is a configured cap, not a measured provider limit.

## 7. UI gap completion

The Email Marketing desk now has:

- Contact search by name or email, and a control to clear it.
- CSV export of the filtered contact file returned by the API. Formula-prefixing stays in the export function.
- Exclusion tags and exclusion emails on the campaign draft.
- Send one test, which requires a saved draft and one explicit address. The confirmation says SMTP accepted the test and the campaign was not queued.
- Campaign rows say "Accepted by SMTP" and that this is not a delivery receipt. Opens, clicks, bounces, and complaints are labelled unavailable.

Archive remains the contact removal action. Hard delete was not added.

These behaviours were unit-tested at the API and mail handler. The desk itself was compiled into the production bundle. A logged-in browser session was not run.

## 8. Frontend demo build verification

`npm run build` was run with:

- `NEXT_PUBLIC_CONTACT_ENDPOINT=https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact`
- `NEXT_PUBLIC_SITE_URL=https://demo.d2oib89bmco9su.amplifyapp.com`
- `NEXT_PUBLIC_ADMIN_API_BASE=https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com`

`.env.local` contains the demo admin API base and the Cognito public keys. It does not contain `k20xd6a2pd` or `occasionfun-co-uk-prod-contact`. The contact endpoint is not stored in that file; the build command set the demo contact endpoint explicitly.

In `.next/static` and `.next/server`, excluding the dev cache:

| Marker | Files |
| --- | --- |
| `k20xd6a2pd` | 0 |
| `occasionfun-co-uk-prod` | 0 |
| `0yjlr5feea` | 2 |
| `0e6zpkvbkj` | 2 |
| `Send one test` | 2 |
| `Accepted by SMTP` | 2 |
| `Export CSV` | 2 |

The build still emits the existing routes, including `/`, `/admin`, `/admin/login`, `/contact`, `/services`, and `/our-work`. `AdminPanel` still renders `MarketingDesk` for the existing Email Marketing section.

This build was not published. Amplify branch environment variables were not read from AWS. The demo job's `amplify-demo-release.mjs release` starts an Amplify `RELEASE` job for app `d2oib89bmco9su`, branch `demo`, and was not run. If that branch does not already have `NEXT_PUBLIC_ADMIN_API_BASE` set to the demo admin API, an Amplify rebuild would not match this local build. That condition is unverified.

## 9. Tests and actual results

All passed on this machine on 28 November 2026:

| Check | Result |
| --- | --- |
| `infra/admin` vitest | 6 files, 97 tests |
| Root vitest, including deployment safety, production isolation, admin protection, and the new proposed-policy test | 41 files, 333 tests |
| `infra/contact-api` vitest | 4 files, 41 tests |
| Root, admin, and contact `tsc --noEmit` | Passed |
| Frontend `npm run build` with the demo public URLs | Passed. Placeholder warnings only |
| `sam validate --lint` on `template.demo-marketing.yaml` | Valid |
| `sam build` into `.aws-sam/build-marketing` | Succeeded |

No existing test was removed or weakened. The campaign test asserts one personalised SMTP test, `delivered: false`, status left at `DRAFT`, and no recipient rows. The mail test asserts the draft subject and HTML are sent and that a password in the payload is rejected.

Live DynamoDB, SQS, EventBridge, Lambda, and SMTP were not called.

## 10. Demo deployment command and parameters

Do not run this command as part of the current approval. `--no-execute-changeset` still creates a change set. Run it only after the proposed policy is attached and a reviewer has accepted that a change set may be created.

```bash
sam deploy \
  --template-file infra/contact-api/.aws-sam/build-marketing/template.yaml \
  --stack-name occasionfun-co-uk-contact \
  --region eu-west-2 \
  --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM CAPABILITY_AUTO_EXPAND \
  --resolve-s3 \
  --s3-prefix demo \
  --no-execute-changeset \
  --no-confirm-changeset \
  --role-arn arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo \
  --parameter-overrides \
    Environment=demo \
    SmtpSecretArn=arn:aws:secretsmanager:eu-west-2:796174527529:secret:occasionfun-co-uk/contact/smtp-32Px2G \
    AllowedOrigins=https://occasionfun.co.uk,https://www.occasionfun.co.uk,https://d2oib89bmco9su.amplifyapp.com,https://demo.d2oib89bmco9su.amplifyapp.com \
    AdminDeploymentPhase=api \
    AnalyticsDeployment=enabled
```

Before execution, pass the created change set through `scripts/assert-safe-change-set.mjs` with environment `demo`. Do not point that command at `.aws-sam/build/template.yaml`. Do not use the production role or stack `occasionfun-co-uk-prod-contact`.

The `SmtpSecretArn` value is the existing contact secret used by the contact functions. Marketing SMTP does not read it.

## 11. Change-set inspection checklist

When a change set is eventually created, reject it unless every line is true:

- Stack is `occasionfun-co-uk-contact` in `eu-west-2`, account `796174527529`.
- Role is `occasionfun-cloudformation-demo`.
- Template path is the isolated build, not `.aws-sam/build/template.yaml`.
- `assert-safe-change-set.mjs` reports no unsafe changes.
- No resource has `Replacement` `True` or `Conditional`.
- `LeadsTable`, `ContactFunction`, `ContactRetryFunction`, `ContactHttpApi`, and the contact log groups are absent or unmodified.
- No `AnalyticsActivity` resource and no `/analytics/visitors` or `/analytics/page-views` route.
- `/analytics/summary`, `/analytics/collect`, and `/analytics/measure` remain.
- Additions are the marketing logical IDs now listed in `MARKETING_UPDATE_ADDITIONS`.
- No production physical name is created.
- The change set is not `samcli-deploy1795862325`.
- Execution status stays `AVAILABLE` until a person approves execution. This review does not approve execution.

## 12. Rollback plan

Do not execute, so there is nothing to roll back yet.

If a future update fails, CloudFormation rolls the stack back. New functions, roles, queues, the public API, and the schedule would be removed. Directory and campaign tables are Retain, so a rollback or a later stack delete leaves their data in place. Do not delete those tables to "clean up" a failed demo deploy without a separate decision. The leads table is not part of the marketing change and must not be deleted or replaced.

The admin function would return to its previous code and environment on rollback. Campaign rows already written to a retained table would remain even if the functions disappear. They cannot send without the worker.

The existing unexecuted change set must stay in place until a person decides otherwise. Do not delete it while preparing this release.

## 13. Outstanding manual configuration

- Review and, only after approval, create and attach the proposed policy to the demo CloudFormation role. Not done.
- Confirm the live demo stack parameters still match section 10 before any change set. Not re-checked against AWS in this pass.
- After a future deploy, save the marketing SMTP host, port, username, and password in the admin settings screen. Set the provider's real sending cap in `MARKETING_SMTP_MAX_PER_MINUTE` if 30 is not acceptable. The cap is configured, not measured.
- Confirm the Amplify demo branch has the demo admin and contact public URLs before any frontend publish. Not read from AWS.
- Legal and business approval for consent text, sender identification, and whether these campaigns may be sent.
- DLQ inspection is manual in the SQS console. There is no admin screen for it.

## 14. Production isolation

Production stack `occasionfun-co-uk-prod-contact` was not described, updated, or used as a deploy target. The production workflow and its role were not changed. Production template rendering still strips the demo admin, analytics, and marketing regions. The production absence check includes the new directory, campaign, queue, schedule, and unsubscribe names. The contact template test still expects the production render to contain one HTTP API.

The local frontend build contains the demo admin API `0yjlr5feea` and the demo contact API `0e6zpkvbkj`. It contains neither the production contact API `k20xd6a2pd` nor `occasionfun-co-uk-prod`.

No live AWS integration was performed, and the frontend was not published.
