# Email marketing implementation report

Demo only. Nothing was deployed. No CloudFormation change set was created, executed, or deleted. `samcli-deploy1795862325` was left untouched. The production stack `occasionfun-co-uk-prod-contact` was not described or changed.

The hosted demo site was not published. The new admin screens exist in the local production build only.

## Status key

| Status | Meaning in this report |
| --- | --- |
| Implemented and tested locally | Exercised by unit tests or a local build on this machine |
| Implemented, not tested on live AWS | Code and template exist; no DynamoDB, SQS, Lambda, or SMTP call was made |
| Not implemented | Named gap |
| Requires provider configuration | Depends on the mailbox and its limits |
| Requires legal or business approval | Technical control only; not a compliance sign-off |

## 1. Implemented functionality

Implemented and tested locally, using in-memory persistence:

- Add, edit, search, and archive a marketing contact. Archive keeps the record and writes an activity entry. Hard delete is not implemented.
- CSV import with a 256 KB and 500-row cap, email validation, duplicate detection, and a summary of imported, skipped, invalid, and duplicate rows.
- An imported row is eligible only when the consent column is `granted`. Any other value is stored as unknown consent and is not a recipient.
- CSV export prefixes cells that start with `=`, `+`, `-`, or `@`.
- Tags and saved segments. A segment is a name plus tags.
- Campaign draft, duplicate, schedule, cancel of a scheduled draft back to draft, pause, resume, and cancel.
- Content and recipient criteria are rejected once a campaign has been queued.
- HTML sanitising removes script, iframe, object, embed, form, link, meta, and base tags, event-handler attributes, and `javascript:` or `data:` URLs.
- Personalisation of `{{firstName}}`, `{{lastName}}`, `{{email}}`, and `{{unsubscribeUrl}}`. Text values are escaped.
- Recipient selection from consented, subscribed, unsuppressed, valid addresses, with tag or segment filters and exclusion lists in the engine.
- Eligible count is calculated when a draft is saved or scheduled. Send time checks eligibility again. A contact who unsubscribes after the snapshot is skipped.
- Recipient rows use the idempotency key `campaignId#normalisedEmail`. Two workers cannot both finish the same row.
- Transient SMTP responses `421`, `450`, `451`, and `452`, and connection errors, return the message for retry. SMTP `550` is stored as `FAILED` and is not retried. After five attempts a transient failure is stored as `FAILED`.
- Pause acknowledges the queue message without sending. Resume relies on the scheduler to enqueue the row again. Cancel marks queued rows `CANCELLED`.
- A scheduled campaign transitions once. A second scheduler pass does not enqueue it again.
- A recipient left in `PROCESSING` is returned to `QUEUED` by a later scheduler pass and enqueued again.
- Public unsubscribe is idempotent, uses a 64-character token that is not the contact id, writes suppression, and blocks ordinary edits from setting the contact back to subscribed.
- Admin and non-admin authorisation: missing admin claim is HTTP 401, `hasAdmin` false is HTTP 403. `POST /marketing/campaigns` remains 404. Campaign operations use `POST /marketing/workspace`.
- The existing SMTP settings, sender, allowlist, and one-message test send remain. The allowlist is not campaign consent.

Implemented in the SAM template and Lambda entry files, not exercised on live AWS:

- DynamoDB directory and campaign tables, conditional writes, and counter `ADD` updates.
- SQS queue, dead-letter queue, batch worker, and one-minute scheduler.
- Public unsubscribe HTTP API with no admin authoriser.
- Admin API routes `GET /marketing/workspace` and `POST /marketing/workspace`, both behind `AdminAccessTokenAuthorizer`.

The local admin production build compiles the new Email Marketing desk: contacts, tags, segments, campaign draft, desktop and mobile preview, schedule, pause, resume, cancel, activity, and the existing SMTP settings.

## 2. Remaining functionality

Not implemented:

- Open tracking and click tracking. Reports say `unavailable` rather than showing a number.
- Bounce and complaint events. Generic SMTP does not provide them, and no provider webhook was added.
- A campaign test send that personalises one draft to one address. The existing SMTP test send on the settings tab is unchanged.
- Hard delete of a contact. Archive is the supported operation.
- Exclusion fields, contact search, and CSV export on the desk. The workspace API accepts `excludeTags`, `excludeEmails`, `search-contacts`, and `export-contacts`.
- A measured sending throughput. See section 7.
- CloudFormation execution permission for the new tables, queues, and functions. The attached `OccasionFunDemoMarketingPolicy` still allows only the original three marketing tables and `occasionfun-co-uk-demo-marketing-mail`. That policy file was not edited and was not attached again. A future change set for this module will fail until a separately reviewed execution policy covers the new resource names.
- Hosted Amplify publish. The demo website does not yet show this desk.

Requires provider configuration:

- Marketing SMTP host, port, username, and password through the existing settings screen. The password stays in the credential table and is not returned by the API.
- The mailbox provider's real hourly or daily limit. `MARKETING_SMTP_MAX_PER_MINUTE` defaults to `30` in the template. That is a configured cap, not a measured provider limit.

Requires legal or business approval:

- Whether a contact's consent source and timestamp are sufficient for the campaigns being sent.
- Sender identification. Templates are not forced to include a postal address, company name, or registration number.
- UK GDPR and PECR, and any other jurisdiction that applies to the recipient. The unsubscribe control does not by itself make a campaign lawful.

## 3. Architecture

```mermaid
flowchart LR
  admin[Admin browser] --> adminApi[Admin HTTP API]
  adminApi --> workspace[Admin Lambda workspace]
  workspace --> directory[(Directory table)]
  workspace --> campaigns[(Campaign table)]
  clock[EventBridge every minute] --> scheduler[Schedule Lambda]
  scheduler --> directory
  scheduler --> campaigns
  scheduler --> queue[SQS send queue]
  queue --> worker[Send Lambda]
  worker --> directory
  worker --> campaigns
  worker --> smtp[Marketing SMTP]
  queue --> dlq[Dead-letter queue]
  recipient[Recipient browser] --> publicApi[Public HTTP API]
  publicApi --> unsubscribe[Unsubscribe Lambda]
  unsubscribe --> directory
```

The worker and scheduler do not receive the leads table name or the contact SMTP secret. The scheduler cannot read the marketing password. The send worker can read the marketing credential item and the public SMTP settings. The admin role can write the password and cannot read it.

Analytics collect, measure, and summary stay in the isolated demo template. The five analytics activity resources and `/analytics/visitors` and `/analytics/page-views` are not in that template. They remain in `infra/contact-api/template.yaml`.

## 4. Database schema and access patterns

`occasionfun-co-uk-demo-marketing-directory`

- Keys: `pk`, `sk`. Retain, point-in-time recovery, SSE, TTL attribute `expiresAt`.
- `CONTACT / id`: contact document, `gsi1pk = EMAIL#address`, `gsi2pk = TOKEN#token`.
- `EMAIL / address`: uniqueness lock for one contact id.
- `TAG / name`, `SEGMENT / id`, `SUPPRESS / address`.
- `AUDIT / timestamp#id`: activity, TTL 365 days.
- Access: get by id, query by email index, query by token index, query a partition. Contact save is a transaction on the contact item and the email lock.

`occasionfun-co-uk-demo-marketing-campaigns`

- Keys: `pk`, `sk`. Retain, point-in-time recovery, SSE. No TTL.
- `CAMPAIGN / id`: document plus numeric counters. `gsi1pk = STATUS#status`.
- `CAMP#id / RCPT#email`: delivery state and idempotency key.
- `TEMPLATE / id`: saved templates. Two starter templates also ship in code.
- Access: conditional status transition, atomic `ADD` on counters, conditional claim of a recipient from `PENDING` or `QUEUED`.

Existing settings, credential, and rate-limit tables are unchanged. Marketing rows are not written to `occasionfun-co-uk-leads`.

## 5. API endpoint inventory

Protected by the existing admin authoriser:

| Method and path | Action |
| --- | --- |
| Existing `/marketing/settings`, `/marketing/senders`, `/marketing/allowlist` | Unchanged SMTP, sender, allowlist, and test-send behaviour |
| `GET /marketing/workspace` | Contacts page, tags, segments, campaigns, suppression, activity, templates |
| `POST /marketing/workspace` | `create-contact`, `update-contact`, `archive-contact`, `import-contacts`, `export-contacts`, `search-contacts`, `save-tag`, `save-segment`, `save-campaign`, `preview-campaign`, `duplicate-campaign`, `delete-campaign`, `schedule-campaign`, `unschedule-campaign`, `pause-campaign`, `resume-campaign`, `cancel-campaign`, `campaign-report`, `eligible-count` |

Public, no admin token, separate HTTP API:

| Method and path | Action |
| --- | --- |
| `GET /u/{token}` | Idempotent unsubscribe |

`POST /marketing/campaigns` is intentionally not a route.

## 6. Queue and worker design

- Queue `occasionfun-co-uk-demo-marketing-send`, visibility 90 seconds, redrive to `occasionfun-co-uk-demo-marketing-send-dlq` after 5 receives.
- Worker `occasionfun-co-uk-demo-marketing-send`, timeout 20 seconds, reserved concurrency 2, batch size 5, partial batch failure.
- Message body is `campaignId`, `email`, and `idempotencyKey`. It does not contain SMTP settings or the password.
- Scheduler `occasionfun-co-uk-demo-marketing-schedule` runs every minute. It starts a due `SCHEDULED` campaign once, requeues `QUEUED` rows for `SENDING` campaigns, and resets `PROCESSING` rows older than two minutes.
- Pause and cancel are read again after a worker claims a row. A paused row is released and acknowledged. The next scheduler pass enqueues it after resume.

## 7. Email sending and retry behaviour

`ACCEPTED_BY_SMTP` means the SMTP server accepted the message. The reports and the desk do not call that delivery.

Configured, not measured:

- At most 30 SMTP attempts per campaign per minute, from `MARKETING_SMTP_MAX_PER_MINUTE`.
- At most two workers, five messages in a batch.
- A limited campaign returns the SQS message so it becomes visible again after the visibility timeout.

Permanent SMTP status codes at or above 500, other than the transient codes in section 1, are stored as `FAILED`. Transient failures release the claim and ask SQS to retry. The dead-letter queue keeps messages that still fail after five receives. There is no separate DLQ consumer; a later scheduler pass can requeue a row that is still `PROCESSING`.

## 8. Consent and unsubscribe handling

Consent status, source, and timestamp are stored on the contact. Missing consent is not treated as granted. Enquiry consent in the leads table is not read.

Unsubscribe sets the contact to unsubscribed, records the time, and adds the address to suppression. A later batch sees the suppression record. An ordinary contact update cannot subscribe that contact again. A second unsubscribe with the same token returns the same confirmation.

The public page does not include the internal contact id. The token is 64 hex characters.

This does not decide whether a particular campaign is lawful.

## 9. IAM permissions

Lambda roles in the demo template:

- Admin API: existing settings and password-write split, plus query and write on the directory and campaign tables and their indexes. No credential `GetItem`. No SQS.
- Mail function: unchanged. Credential `GetItem`, rate-limit `GetItem` and `PutItem`, its own log group.
- Send worker: directory and campaign data access, credential `GetItem`, settings `GetItem`, receive and delete on the send queue, its own log group. No leads table and no contact SMTP secret.
- Scheduler: directory and campaign data access, `sqs:SendMessage` on the send queue, its own log group. No credential access.
- Unsubscribe: directory data access and its own log group. No campaign table, queue, or credential access.

Resources are the specific table, index, queue, and log-group ARNs. No `Resource: "*"`.

The CloudFormation execution role's marketing managed policy was not changed. It cannot create the new tables, queues, or functions. That is a blocker for a later change set, not a change made here.

## 10. Frontend routes and components

The existing admin panel section `marketing` now renders `MarketingDesk`. Routes are the existing `/admin` panel, not a new application.

- `src/components/admin/panel/MarketingDesk.tsx`: contacts, CSV import, tags, segments, campaign editor, preview, schedule, pause, resume, cancel, activity.
- `src/components/admin/panel/MarketingBoard.tsx`: existing SMTP settings. The allowlist copy now says the list is not marketing consent.
- `src/lib/admin/marketing-api.ts`: `marketingWorkspace` for the new API.

The local `npm run build` compiled this UI. It was not published to the hosted demo, and a logged-in browser session was not run.

## 11. Tests executed and results

All of these passed on 28 November 2026:

| Command | Result |
| --- | --- |
| `infra/admin` vitest, full suite | 6 files, 94 tests passed |
| Root vitest, full suite | 40 files, 331 tests passed |
| `infra/contact-api` vitest, full suite | 4 files, 41 tests passed |
| Root `tsc --noEmit` | Passed |
| `infra/admin` `tsc --noEmit` | Passed |
| `infra/contact-api` `tsc --noEmit` | Passed |
| Root `npm run build` | Passed. Placeholder warnings only |
| `sam validate --lint` on `template.yaml` | Valid |
| `sam validate --lint` on `template.demo-marketing.yaml` | Valid |
| `sam build` into `infra/contact-api/.aws-sam/build-marketing` | Succeeded |

The campaign tests cover contact create and update, CSV validation, duplicates, consent eligibility, segment selection, campaign edit and lock, HTML sanitising, personalisation, the recipient snapshot, unsubscribe, suppression, idempotent workers, retry, permanent SMTP failure, pause, resume, cancel, a single schedule start, stale-worker recovery, and admin authorisation.

The isolated build contains `send.handler`, `schedule.handler`, and `unsubscribe.handler`. It contains `/analytics/summary` and `/analytics/collect`. It does not contain `AnalyticsActivity` or `/analytics/visitors` or `/analytics/page-views`.

## 12. Known limitations

- Live AWS behaviour of the new tables, queue, scheduler, and SMTP session was not tested.
- `ACCEPTED_BY_SMTP` is not delivery, and bounce or complaint data is unavailable.
- The per-minute cap is configured. It is not a guarantee of provider throughput.
- Resume waits for the next one-minute scheduler pass.
- Contact list pages are the first 25 records from the directory query. Search and export are API actions.
- Activity rows expire after 365 days. Contacts, suppression, and campaigns do not.
- The execution role cannot deploy this template until its marketing permission is reviewed and extended.
- The local frontend build is not the hosted demo.

## 13. Demo deployment preparation

Do not use `scripts/deploy-contact-stack-windows.mjs` or the deploy job that packages `infra/contact-api/.aws-sam/build/template.yaml`. That package is the full template.

When a later change is approved, the package to review is:

`infra/contact-api/.aws-sam/build-marketing/template.yaml`

Verified target from the earlier read-only stack description, not re-checked in this implementation pass:

- Stack: `occasionfun-co-uk-contact`
- Region: `eu-west-2`
- Environment: `demo`
- Role: `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo`

`assert-safe-change-set.mjs` now allows the new marketing logical IDs on demo and still rejects them for production. It does not allow those IDs to replace the leads table. Analytics activity additions stay on the separate analytics allow list. No change set was created, so the checker was not run against a live change set.

Before any change set, compare the parameters with the live demo stack and extend the execution role in a separate review. The current marketing managed policy does not cover the new resources.

## 14. Production isolation

Production rendering still strips the demo admin, analytics, and marketing regions. The production absence check now includes the new directory, campaign, send, schedule, and unsubscribe names. The production template test still expects one HTTP API, the contact API.

No production workflow, production template output, production role, or production stack was modified. The implementation did not call AWS.

## 15. Files changed and newly created

New application files:

- `infra/admin/src/marketing-domain.ts`
- `infra/admin/src/marketing-catalog.ts`
- `infra/admin/src/marketing-catalog-dynamo.ts`
- `infra/admin/src/marketing-engine.ts`
- `infra/admin/src/marketing-workspace.ts`
- `infra/admin/src/marketing-send-entry.ts`
- `infra/admin/src/marketing-schedule-entry.ts`
- `infra/admin/src/marketing-unsubscribe-entry.ts`
- `infra/admin/test/marketing-campaign.test.ts`
- `src/components/admin/panel/MarketingDesk.tsx`
- `EMAIL_MARKETING_COMPLETE_IMPLEMENTATION_REPORT.md`

Updated to connect the module:

- `infra/admin/src/routes.ts`
- `infra/admin/src/marketing-mail.ts`
- `infra/admin/src/marketing-policy.ts`
- `infra/admin/package.json` and `infra/admin/package-lock.json`
- `infra/admin/test/marketing.test.ts`
- `infra/contact-api/template.yaml`
- `infra/contact-api/test/template-environment.test.ts`
- `scripts/stage-admin-bundle.mjs`
- `scripts/render-demo-marketing-template.mjs`
- `scripts/render-contact-template.mjs`
- `scripts/assert-safe-change-set.mjs`
- `tests/admin-bundle-stage.test.ts`
- `tests/admin-api-protection.test.ts`
- `tests/admin-marketing.test.tsx`
- `.github/workflows/ci-cd.yml`
- `src/components/admin/panel/AdminPanel.tsx`
- `src/components/admin/panel/MarketingBoard.tsx`
- `src/components/admin/panel/modules.ts`
- `src/lib/admin/marketing-api.ts`

Generated and gitignored:

- `infra/contact-api/template.demo-marketing.yaml`
- `infra/contact-api/.aws-sam/build-marketing/`
- `infra/admin/dist/` and `infra/contact-api/admin-dist/`

The IAM policy JSON files under `infra/iam/` were not modified.
