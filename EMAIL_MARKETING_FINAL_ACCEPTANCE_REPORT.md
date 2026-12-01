# Email marketing final acceptance report

No AWS write was performed. The Demo application was not deployed, Amplify was not published, and no SMTP or browser acceptance test was run. The 22 hosted-demo checks below have no live evidence.

## Local evidence

| Check | Command result |
| --- | --- |
| Admin tests | `npm test` in `infra/admin`: 6 files, 102 tests passed |
| Root tests | `npm test` at the repository root: 41 files, 333 tests passed |
| Contact API tests | `npm test` in `infra/contact-api`: 4 files, 41 tests passed |
| TypeScript | `npx tsc --noEmit` passed in the root, `infra/admin`, and `infra/contact-api` |
| Admin packaging | `npm run build` in `infra/admin` wrote `handler.js`, `mail.js`, `send.js`, `schedule.js`, and `unsubscribe.js` |
| SAM lint | `sam validate --lint` passed for `template.yaml` and `template.demo-marketing.yaml` |
| Isolated SAM build | `sam build --template infra/contact-api/template.demo-marketing.yaml --build-dir infra/contact-api/.aws-sam/build-marketing` succeeded |
| Demo frontend build | `npm run build` with the demo contact and admin API URLs passed. Company placeholders warned and did not fail the build |
| Frontend marker scan | `0e6zpkvbkj` in 2 files, `0yjlr5feea` in 4 files, `k20xd6a2pd` in 0 files, `occasionfun-co-uk-prod` in 0 files |

IAM policy tests, deployment safety tests, and campaign lifecycle tests are inside those suites. They passed against local files and in-memory catalogs. They did not call AWS or SMTP.

## IAM change prepared locally

The recovered live inline policy is still `infra/iam/DEMO_EMAIL_MARKETING_LIVE_INLINE_POLICY_RAW.json`: 26 statements, 8,759 compact characters. It was not modified.

The local proposal for the next inline update is `infra/iam/occasionfun-cloudformation-demo-execution-policy.json`: 27 statements, 8,887 compact characters. Quota is 10,240. Headroom is 1,353.

Before, one Deny covered `events:DeleteRule` together with the secret, stack, table, and S3 actions on `Resource: "*"`.

After, those other actions stay on `Resource: "*"`. `events:DeleteRule` is its own Deny:

```json
{
  "Effect": "Deny",
  "Action": "events:DeleteRule",
  "NotResource": "arn:aws:events:eu-west-2:796174527529:rule/occasionfun-co-uk-demo-marketing-schedule"
}
```

Every other rule, including the contact retry rule, remains denied. The production `Action: "*"` Deny is unchanged. `dynamodb:DeleteTable` remains denied on `*`. `logs:DescribeLogGroups` stays out of the campaign policy. `lambda:ListEventSourceMappings` stays absent.

The campaign managed policy is still separate. It is 9 statements and 3,957 compact characters, under the 6,144 quota. `events:DeleteRule` was added only to `DemoMarketingScheduleRule`, whose resource is that one schedule ARN. Without that Allow, the Deny exception would not grant deletion. The original five-statement marketing policy was not edited.

Restoring `events:DeleteRule` into the shared Deny and removing the new statement makes the local execution file equal the recovered live document. Tests check that.

## AWS operations awaiting approval

These commands were not run.

1. Create the campaign managed policy from `infra/iam/occasionfun-cloudformation-demo-marketing-campaigns-policy.proposed.json`, named `OccasionFunDemoMarketingCampaignsPolicy`, in account `796174527529`.
2. Replace the inline policy `OccasionFunCloudFormationDemoExecutionPolicy` on role `occasionfun-cloudformation-demo` with the 27-statement local file. Do not use a 29-statement proposal.
3. Attach the new managed policy only to `occasionfun-cloudformation-demo`.
4. Read the role’s inline policy and attached policies and confirm the statement counts, the one `NotResource`, and that the production role has neither policy.

Do not attach either policy to `occasionfun-cloudformation-production`. Do not execute `samcli-deploy1795862325`.

After that approval, a separate approval is required before creating an unexecuted change set from `infra/contact-api/.aws-sam/build-marketing/template.yaml` for stack `occasionfun-co-uk-contact` in `eu-west-2` with role `occasionfun-cloudformation-demo`. Do not use `scripts/deploy-contact-stack-windows.mjs` or the full-template Demo CI job. Those paths deploy `infra/contact-api/.aws-sam/build/template.yaml`.

## Hosted acceptance tests

| Step | Evidence |
| --- | --- |
| 1. Administrator sign-in | Not performed |
| 2. Create a reusable list | Not performed on the hosted Demo. Segments can be saved in the local workspace |
| 3. Import a small CSV | Not performed on the hosted Demo. Local tests cover import |
| 4. Duplicates and suppression | Not performed on the hosted Demo. Local tests cover both |
| 5–11. Create, template, sender, content, personalisation, preview, test email | Not performed in a browser or mailbox |
| 12. Received test message | Not performed. No SMTP session was opened |
| 13. `[TEST]` prefix | Local mail-handler test expects the prefix. No mailbox was checked |
| 14. Campaign remains a draft after a test | Local workspace test passed. Not checked on the hosted Demo |
| 15–17. Schedule, timezone, scheduler queue | Local date and scheduler tests passed. The hosted scheduler was not observed |
| 18. SMTP accepts campaign messages | Not performed |
| 19. Campaign status and recipient outcomes | Not observed in AWS |
| 20. Pause, resume, cancel | Local tests passed. Not observed in AWS |
| 21. Unsubscribe | Local tests passed. The public endpoint was not called |
| 22. Re-import stays suppressed | Local test passed. Not observed in AWS |

There are no screenshots, delivery receipts, or campaign statistics from a live run.

## Blockers before a client demonstration

- The inline exception and the campaign managed policy are local files only.
- The campaign resources are not deployed.
- Amplify was not checked. CI still does not set `NEXT_PUBLIC_ADMIN_API_BASE`. The required Demo value is `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com`.
- Marketing SMTP credentials were not entered. They must be saved through the admin SMTP screen after deployment, never in frontend environment variables.
- The old change set `samcli-deploy1795862325` must stay unexecuted because it also adds analytics activity resources.
