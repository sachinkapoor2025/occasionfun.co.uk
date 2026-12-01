# Email marketing Demo IAM and backend deployment

The Demo backend update completed. CloudFormation status is `UPDATE_COMPLETE`. SMTP, Amplify, browser, and campaign-sending checks were not run.

## Concurrency failure

`MarketingSendFunction` is the only marketing function with `ReservedConcurrentExecutions`. The isolated template sets it to 2. CloudFormation implements that property with `lambda:PutFunctionConcurrency`.

Before the correction, simulation against `occasionfun-cloudformation-demo` returned `implicitDeny` for that action on `arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-marketing-send`. No statement allowed it. The analytics policy Deny covers `lambda:CreateFunction` and `lambda:DeleteFunction`, not `lambda:PutFunctionConcurrency`. The inline production Deny did not match this Demo function. The failure was a missing Allow, not an explicit Deny or an ARN mismatch.

## Permission correction

`OccasionFunDemoMarketingCampaignsPolicy` version `v3` adds one statement:

- Sid: `DemoMarketingSendConcurrency`
- Action: `lambda:PutFunctionConcurrency`
- Resource: `arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-marketing-send`

The policy is 11 statements and 4,738 compact characters. Versions `v1` and `v2` were kept. The inline policy remains 27 statements and 8,887 compact characters. `OccasionFunDemoMarketingPolicy` remains version `v1`. `OccasionFunDemoAnalyticsReportDeployPolicy` remains version `v3`, including the four plain and four `:log-stream:` log-group exceptions. The campaign `v2` log-stream lifecycle statement remains in `v3`.

## IAM simulation after the correction

| Function | `lambda:PutFunctionConcurrency` |
| --- | --- |
| `occasionfun-co-uk-demo-marketing-send` | allowed |
| `occasionfun-co-uk-demo-marketing-schedule` | implicit deny |
| `occasionfun-co-uk-demo-marketing-unsubscribe` | implicit deny |
| `occasionfun-co-uk-demo-marketing-mail` | implicit deny |
| `occasionfun-co-uk-contact` | implicit deny |
| `occasionfun-co-uk-contact-retry` | implicit deny |
| `occasionfun-co-uk-demo-analytics-ingest` | implicit deny |
| `occasionfun-co-uk-demo-analytics-measure` | implicit deny |
| `occasionfun-co-uk-demo-analytics-report` | implicit deny |
| `occasionfun-unrelated-function` | implicit deny |
| `occasionfun-co-uk-prod-contact` | explicit deny |

`tests/marketing-campaigns-policy.test.ts` and `tests/marketing-iam.test.ts` passed, 5 tests.

## Orphan tables

Each of these tables was `ACTIVE`, contained zero items and zero bytes, had deletion protection off, and was not a resource of `occasionfun-co-uk-contact`:

- `occasionfun-co-uk-demo-marketing-settings`
- `occasionfun-co-uk-demo-marketing-credentials`
- `occasionfun-co-uk-demo-marketing-rate-limits`
- `occasionfun-co-uk-demo-marketing-directory`
- `occasionfun-co-uk-demo-marketing-campaigns`

They were deleted individually by name. They were absent before the change set was created. These tables were left in place and were still `ACTIVE` afterward:

- `occasionfun-co-uk-leads`, 4 items, in the Demo stack
- `occasionfun-co-uk-demo-visitors`, 2 items, in the Demo stack
- `occasionfun-co-uk-demo-page-views`, 2 items, in the Demo stack
- `occasionfun-co-uk-demo-traffic-stats`, in the Demo stack
- `occasionfun-co-uk-prod-leads`, 4 items, not part of this deletion

## Change set

`samcli-deploy1795876411`

ARN: `arn:aws:cloudformation:eu-west-2:796174527529:changeSet/samcli-deploy1795876411/81814bec-fc32-4031-916c-da537300e264`

Created from `infra/contact-api/.aws-sam/build-marketing/template.yaml` with role `arn:aws:iam::796174527529:role/occasionfun-cloudformation-demo`. Status before execution was `CREATE_COMPLETE` and `AVAILABLE`. It contained 35 additions and 4 in-place modifications: `AdminApiFunction`, `AdminApiRole`, `AdminAuthorizerFunction`, and `AdminHttpApi`, each with replacement `False`. There were no deletions, replacements, production resources, or analytics activity resources. Early validation reported no failed events. The older change sets were not reused.

Execution status: `EXECUTE_COMPLETE`.

## Final stack

`occasionfun-co-uk-contact` is `UPDATE_COMPLETE`, last updated `2026-11-28T14:36:40Z`.

Verified in AWS:

- Functions, roles, and log groups exist for mail, send, schedule, and unsubscribe.
- The send function has reserved concurrency 2.
- All five marketing tables are `ACTIVE` and are now stack resources.
- Queues `occasionfun-co-uk-demo-marketing-send` and `occasionfun-co-uk-demo-marketing-send-dlq` exist.
- Rule `occasionfun-co-uk-demo-marketing-schedule` is `ENABLED` at `rate(1 minute)`.
- The send function has one enabled event source mapping, batch size 5, UUID `02e0ee47-4b77-4bb7-b9be-65e2b31bc451`.
- The stack contains 35 marketing resources and none are in a failed state.

Preserved:

- Leads table `occasionfun-co-uk-leads`
- Contact function `occasionfun-co-uk-contact`, retry function, and API `0e6zpkvbkj`
- Admin API `0yjlr5feea`
- Analytics functions `occasionfun-co-uk-demo-analytics-ingest`, `occasionfun-co-uk-demo-analytics-measure`, and `occasionfun-co-uk-demo-analytics-report`
- Outputs: contact `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact`, admin `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com`, analytics collect `https://aemswyltyc.execute-api.eu-west-2.amazonaws.com/analytics/collect`

Production stack `occasionfun-co-uk-prod-contact` remains `UPDATE_COMPLETE`, last updated `2026-11-16T13:39:13Z`.

## Not verified

No administrator sign-in, SMTP credential, test message, scheduled send, unsubscribe request, or Amplify publish was performed. Resource creation is verified. Application behaviour is not.
