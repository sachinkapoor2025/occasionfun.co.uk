# Email marketing production readiness

Verdict: **not ready for Production, and not yet a working hosted Demo.**

The local source can be reviewed and the Demo permission change can be approved. Production must stay untouched.

## Ready locally

- Campaign create, unique names, template choice, preview, test send, send now, schedule, pause, resume, and cancel are implemented.
- Consent, suppression, unsubscribe, and CSV formula protection are covered by local tests.
- The isolated Demo template validates and builds. It keeps analytics collect, measure, and summary, and it omits the analytics activity routes.
- The campaign execution policy is a separate 9-statement managed policy. The inline exception is one `events:DeleteRule` Deny with `NotResource` set to the Demo schedule rule only.
- Local tests: admin 102, root 333, contact 41. Three typechecks passed.

## Not ready for a hosted Demo

- The 27-statement inline file is not applied to `occasionfun-cloudformation-demo`.
- The campaign managed policy is not created or attached.
- No new change set exists. The old change set `samcli-deploy1795862325` must not be executed.
- No administrator has signed in on the updated application.
- No SMTP acceptance test has been run.
- Amplify has not been published, and the Demo admin API base is not set by the current frontend CI step.

## Not ready for Production

- This work targets stack `occasionfun-co-uk-contact` and role `occasionfun-cloudformation-demo` only.
- The production role, production stack, production leads table, and production API `k20xd6a2pd` are unchanged.
- The production `Action: "*"` Deny remains in the Demo execution policy.
- Marketing SMTP is separate from the contact SMTP secret. Production contact mail must not be reused for marketing.
- Open, click, bounce, and complaint reporting is not implemented and must not be described as available.
- Company legal placeholders are still present. A production site build with `FAIL_ON_PLACEHOLDERS=true` would fail until those are replaced with verified values.
- The Demo CI job and the Windows deploy script still deploy the full template. A production release needs its own reviewed template, role, and change set. That work has not started.

## Next approval

Approve only the IAM commands in `EMAIL_MARKETING_FINAL_ACCEPTANCE_REPORT.md`. Do not combine that approval with a change set, an Amplify publish, or any Production action.
