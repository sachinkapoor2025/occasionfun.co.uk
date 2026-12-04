# Email marketing demo release checklist

Verdict: **READY FOR AWS PERMISSION APPROVAL**

This is not ready for a demo change set. The campaign managed policy is not attached, and a change set must not be created until that approval is explicit.

## Release identity

| Item | Value |
| --- | --- |
| Stack | `occasionfun-co-uk-contact` |
| Region | `eu-west-2` |
| Account | `796174527529` |
| Execution role | `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo` |
| Template | `infra/contact-api/template.demo-marketing.yaml` |
| Built package | `infra/contact-api/.aws-sam/build-marketing/template.yaml` |
| Existing change set | `samcli-deploy1795862325` remains unexecuted and must not be used |

The full-template deploy scripts and demo CI use `infra/contact-api/.aws-sam/build/template.yaml`. Do not use that artifact for this release. Do not push to `demo` while CI executes that full template.

## Local checks

- Admin tests: 6 files, 101 passed.
- Root tests: 41 files, 333 passed.
- Contact tests: 4 files, 41 passed.
- Three TypeScript checks passed.
- Admin handler bundles built and staged to `infra/contact-api/admin-dist`.
- Both SAM templates passed `sam validate --lint`.
- Isolated SAM build succeeded.
- Demo frontend production build succeeded with the demo contact API `0e6zpkvbkj` and demo admin API `0yjlr5feea`.
- Built frontend has no `k20xd6a2pd` and no `occasionfun-co-uk-prod`.
- Isolated template keeps analytics collect, measure, and summary, and omits `/analytics/visitors` and `/analytics/page-views`.

## Not done

- Live IAM was not read again.
- No policy was created, attached, or changed in AWS.
- No change set was created or executed.
- Production was not accessed.
- Amplify was not read or published.
- No browser session and no SMTP delivery were tested.

## Before a change set

1. Approve the corrected campaign managed policy in `EMAIL_MARKETING_CAMPAIGN_IAM_FINAL_REVIEW.md`.
2. Attach it only to the demo CloudFormation role.
3. Decide whether rule rollback needs a separate exact `events:DeleteRule` exception. The current inline Deny blocks deletion.
4. Confirm Amplify demo has `NEXT_PUBLIC_ADMIN_API_BASE=https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com` before any frontend publish. CI does not set it. Do not publish in this gate.
5. Use the isolated template and `--no-execute-changeset` only after those approvals. Review the new change set before any execute.

## Stop

No chatbot work is included. Wait for review before any AWS write.
