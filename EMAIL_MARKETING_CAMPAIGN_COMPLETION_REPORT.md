# Email marketing campaign completion

Local completion only. No IAM policy was created or attached. No change set was created or executed. `samcli-deploy1795862325` was not touched. Production configuration was not modified. The frontend was not published. No SMTP, browser, or live AWS test was performed.

## Implemented locally

Campaign sending is implemented in the admin workspace, the isolated demo template, and the Lambda handlers. This pass corrected the campaign execution policy and the send-path gaps below. Existing screens, routes, and the attached five-statement marketing policy were kept.

- Admin workspace routes stay behind `AdminAccessTokenAuthorizer`. The public unsubscribe route is `GET /u/{token}` on its own API and does not use that authorizer.
- Draft save, preview, sender, and Reply-To remain. Campaign names are unique among campaigns that are not cancelled. Content stays locked once `contentFrozen` is set at the start of a send.
- Schedule times are Europe/London wall times. GMT is winter (`2026-01-15T12:30` is `12:30Z`). BST is summer (`2026-07-15T12:30` is `11:30Z`). The missing hour when clocks go forward is rejected. The repeated hour when clocks go back uses the earlier instant.
- An empty eligible audience cannot be scheduled, and the scheduler leaves that campaign `SCHEDULED` instead of marking it completed.
- A campaign test is one message, prefixed `[TEST]`, and it does not create recipients or change campaign status. The response still reports `smtpAccepted: true` and `delivered: false`.
- The scheduler records `lastQueuedAt` and does not enqueue the same waiting recipient on every minute. It enqueues again after a stale `PROCESSING` recovery or after resume clears the mark.
- SMTP response 530 or 535, or an authentication-failed message, pauses the campaign, releases the recipient to `QUEUED`, and does not keep sending.
- Import never removes suppression. An unsubscribed or suppressed address is not updated into a subscribed contact. Optional name and tag updates apply only to contacts that are still subscribed. Enquiry consent is not written as marketing consent. Archive of an unsubscribed contact writes the unsubscribe suppression record again.
- CSV export still prefixes cells that start with `=`, `+`, `-`, or `@`.
- Open, click, bounce, and complaint figures stay labelled unavailable. Bounce and complaint handling is not invented for generic SMTP.

Queue safety stays `Timeout 20s`, visibility `90s`, stale recovery `120s`, and `maxReceiveCount 5`. The DLQ has no application consumer. A manual redrive can deliver another message for a recipient still `QUEUED`; the claim token still allows only one SMTP handoff at a time. A message whose recipient is already `ACCEPTED_BY_SMTP` is acknowledged.

## Tests passed

| Check | Result |
| --- | --- |
| Admin vitest | 6 files, 101 tests passed |
| Root vitest | 41 files, 333 tests passed |
| Contact API vitest | 4 files, 41 tests passed |
| Admin, root, and contact `tsc --noEmit` | passed |
| Admin esbuild of `handler.js`, `mail.js`, `send.js`, `schedule.js`, `unsubscribe.js` | passed |
| `sam validate --lint` on `template.yaml` and `template.demo-marketing.yaml` | valid |
| Isolated `sam build` into `.aws-sam/build-marketing` after staging the new bundles | succeeded |
| Packaged send bundle contains `smtp_authentication_paused` | present |
| Packaged schedule bundle contains `lastQueuedAt` | present |
| Demo frontend `npm run build` with the demo contact and admin API URLs | passed, with the existing company-placeholder warning |

The built frontend contains `0e6zpkvbkj`, `0yjlr5feea`, `Accepted by SMTP`, and `Europe/London`. It does not contain `k20xd6a2pd` or `occasionfun-co-uk-prod`. The isolated built template keeps analytics collect, measure, and summary, and it does not add `/analytics/visitors` or `/analytics/page-views`. Two comments still name `occasionfun-co-uk-prod-contact` as the other stack. That is not a resource assignment.

## AWS permissions verified live

Not verified in this task. No AWS API was called. The local execution file `JSON.stringify` equals the recovered live document in `infra/iam/DEMO_EMAIL_MARKETING_LIVE_INLINE_POLICY_RAW.json`: 26 statements and 8,759 compact characters. That equality is a local file comparison with the earlier read-only capture. It is not a new live read.

## AWS resources deployed

None. The campaign tables, queues, functions, schedule rule, and public unsubscribe API are not deployed by this task.

## Browser tests performed

None. The marketing desk requires a Cognito admin session, and this task did not sign in or publish.

## SMTP tests performed

None. No message was handed to an SMTP server.

## Outstanding blockers

- The corrected campaign policy is still only a local proposal. CloudFormation cannot create the new roles, functions, queues, or rule until that managed policy is approved and attached to `occasionfun-cloudformation-demo`.
- The inline policy denies `events:DeleteRule` on `*`. The campaign Allow was removed because it cannot override that Deny. Create uses `events:PutRule` and is not denied. Rollback or deletion of the new rule is denied until a separate, exact exception is approved.
- `lambda:ListEventSourceMappings` stays absent. Drift detection or a create handler that lists mappings would fail, and the only IAM form is an unconstrained `*`.
- `logs:DescribeLogGroups` stays out of the campaign policy because the inline policy already allows it on `*`. A role that had only the campaign policy would fail log-group reads.
- Demo CI still builds and can execute the full template. The campaign release must use `infra/contact-api/template.demo-marketing.yaml`. Do not push this branch to trigger `deploy-demo`.
- Amplify demo CI sets `NEXT_PUBLIC_CONTACT_ENDPOINT` and `NEXT_PUBLIC_SITE_URL`. It does not set `NEXT_PUBLIC_ADMIN_API_BASE`. A published demo build would not match this local build unless that variable is already present on the Amplify branch. Amplify was not read or changed.
- Company placeholders remain warnings in `src/config/company.ts`.
- The existing unexecuted change set `samcli-deploy1795862325` still includes analytics activity resources. It must not be executed for this release.
