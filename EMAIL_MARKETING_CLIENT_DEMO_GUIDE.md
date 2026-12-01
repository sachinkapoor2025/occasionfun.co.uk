# OccasionFun email marketing — client demonstration guide

The hosted Demo has not been updated in this task. No campaign was deployed, no SMTP message was sent, and Amplify was not published. Use this guide after the permission and deployment approvals in `EMAIL_MARKETING_FINAL_ACCEPTANCE_REPORT.md`.

## What email marketing does

An administrator can keep a consented contact list, write a campaign, send one clearly marked test, and then send or schedule the campaign. The worker sends only to contacts who still have marketing consent and are not suppressed. The public unsubscribe page withdraws that consent permanently.

“Accepted by SMTP” means the mail server accepted the message. It is not proof the recipient’s inbox delivered it. Opens, clicks, bounces, and complaints are unavailable with this generic SMTP sender.

## Main functionality

- Contacts, CSV import and export, tags, and saved segments.
- Suppression list for unsubscribed addresses. Import cannot remove it.
- Starter templates, personalisation, and a preview.
- One test message prefixed `[TEST]`. The campaign stays a draft.
- Send now, or schedule in Europe/London (GMT in winter, BST in summer).
- Pause, resume, and cancel.
- A one-minute scheduler, a queue, and a worker with a per-minute send cap. The cap is a configured limit, not a measured mailbox-provider quota.

## How to create and send a campaign

1. Sign in to the Demo admin area with an account in the Cognito `admin` group.
2. Open Email marketing. The Overview tab shows contact, campaign, and suppression counts.
3. Open Campaigns. Choose a template or write the subject, HTML, and plain text.
4. Enter the sender name, sender email, and Reply-To.
5. Use `{{firstName}}`, `{{lastName}}`, `{{email}}`, and `{{unsubscribeUrl}}`. A blank first name is shown as “there”.
6. Choose all eligible contacts, one tag, or one segment. Add exclusions if needed.
7. Save the draft and read the preview. The eligible count must be at least one.
8. Send one test to an authorised mailbox. Confirm the subject starts with `[TEST]` and the campaign is still a draft.
9. Choose Send now, or enter a future Europe/London time and choose Schedule.
10. Send now does not transmit immediately. The scheduler queues eligible contacts on its next one-minute pass.

## How to import and manage contacts

1. Open Contacts.
2. Add one contact only when marketing consent was actually granted. The source is recorded as `admin-form`.
3. Paste a CSV with an `email` column. A row is eligible only when the consent cell is `granted`. Any other value stays unknown and is not a marketing recipient.
4. Leave “Update names and tags” off to skip existing addresses. Turn it on only to update names and tags. Consent, unsubscribe, and suppression do not change.
5. Export CSV. Cells that start with `=`, `+`, `-`, or `@` are prefixed so a spreadsheet does not treat them as formulas.
6. Archive removes a contact from normal use. It does not delete an unsubscribe suppression record.

## How scheduling works

The schedule field is Europe/London wall time, not the browser’s timezone. A time that does not exist when the clocks go forward is rejected. When a time occurs twice as the clocks go back, the earlier instant is used.

The schedule rule is `occasionfun-co-uk-demo-marketing-schedule` and runs once a minute. It starts campaigns whose time has arrived, freezes the saved content, and queues one message per eligible recipient.

## How unsubscribe and suppression work

Each message contains an unsubscribe link. Opening it marks the contact unsubscribed and adds a suppression record. A later import cannot subscribe that address again or edit the locked contact. The worker checks consent again at send time, so a person who unsubscribes after the campaign starts is skipped.

## What reporting is available

Each campaign shows accepted-by-SMTP, failed, and skipped counts. The overview shows recent audit actions such as scheduled, test, and unsubscribe. Delivery, opens, clicks, bounces, and complaints are labelled unavailable.

## Known limitations

- SMTP acceptance is not inbox delivery.
- There is no open, click, bounce, or complaint tracking.
- The send cap is configured. It is not a verified provider limit.
- The dead-letter queue has no automatic consumer. A manual redrive must be reviewed so a recipient is not handed to SMTP twice. The claim token blocks a second handoff while one send is in progress.
- Deleting the schedule rule is prepared in the local policy and is not yet applied in AWS.
- Company legal placeholders remain in the public site configuration.

## Ten-minute demonstration script

Do this only after deployment, with a few test addresses you control. Do not use a real customer list.

1. Minute 0–1. Sign in and open Overview. Say that counts come from the marketing tables, not from simulated delivery.
2. Minute 1–3. Import a three-row CSV: one consented contact, one duplicate, and one address already unsubscribed. Show that the unsubscribed address stays suppressed.
3. Minute 3–5. Create a draft from a template, set sender and Reply-To, and preview `{{firstName}}`.
4. Minute 5–7. Send one test. Show the `[TEST]` subject in the authorised mailbox and show that the campaign is still a draft.
5. Minute 7–8. Choose Send now. Explain that the scheduler queues the message within a minute and that the status will say accepted by SMTP, not delivered.
6. Minute 8–9. Pause, then resume, on a second test campaign if time allows. Otherwise show Cancel and explain that unsent recipients are not mailed.
7. Minute 9–10. Open the unsubscribe link from the test message and import the same address again. Show that it remains suppressed.

If any of those steps has not been run on the hosted Demo, say so. Do not present a local build as a live client environment.
