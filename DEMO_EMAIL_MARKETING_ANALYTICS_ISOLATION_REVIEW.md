# OccasionFun email marketing — analytics activity isolation

Email Marketing Phase 1 can be packaged without the new analytics activity resources. The source template was not edited. No change set was created, and `samcli-deploy1795862325` was not executed or deleted.

## Dependency findings

`AnalyticsActivityLogGroup`, `AnalyticsActivityRole`, `AnalyticsActivityFunction`, `AnalyticsActivityFunctionGetVisitorsPermission`, and `AnalyticsActivityFunctionGetPageViewsPermission` are absent from `HEAD:infra/contact-api/template.yaml`. They exist only in the uncommitted working tree.

They are one chain:

- The log group, role, and function use condition `DeployAdminApi`. There is no separate `DeployAdminActivity` condition in the template.
- The function depends on the log group and uses the role. Its code path is `analytics-activity-dist/` and its handler is `activity.handler`.
- The role allows `dynamodb:Query` on the existing visitors `by-activity-day` index and page-views `by-event-day` index, plus `dynamodb:BatchGetItem` on the visitors table. It does not reference a marketing table, the contact leads table, or the contact SMTP secret.
- The two Lambda permissions allow API Gateway to invoke the function for `GET /analytics/visitors` and `GET /analytics/page-views`.
- Those two paths are new entries in `AdminHttpApi`'s OpenAPI body. Both integrations point only at `AnalyticsActivityFunction`. `HEAD` does not contain either path.
- No marketing resource, admin environment variable, contact function, or existing analytics function references `AnalyticsActivityFunction`.

Existing analytics stays in place: `VisitorsTable`, `PageViewsTable`, `TrafficStatsTable`, `AnalyticsIngestFunction`, `AnalyticsMeasureFunction`, `AnalyticsReportFunction`, `AnalyticsHttpApi`, and the routes `/analytics/collect`, `/analytics/measure`, and `/analytics/summary`.

The admin API environment adds only `MARKETING_TABLE_NAME`, `MARKETING_CREDENTIAL_TABLE_NAME`, and `MARKETING_MAIL_FUNCTION_NAME`.

## Working-tree files involved

The activity additions are in the already dirty files, which this task left unchanged:

- `infra/contact-api/template.yaml`
- `scripts/assert-demo-analytics-template.mjs`
- `scripts/assert-safe-change-set.mjs`
- `scripts/render-contact-template.mjs`

Visitor and page-view application files, including `src/components/admin/panel/VisitorsBoard.tsx` and `infra/analytics/src/activity.ts`, were not edited.

This task added:

- `scripts/render-demo-marketing-template.mjs`
- one ignore rule in `infra/contact-api/.gitignore` for the generated template

## Isolation method

`scripts/render-demo-marketing-template.mjs` reads the current `template.yaml` and writes a separate demo template. It removes only the two new admin routes and the five activity resources, then runs the existing demo renderer.

The generator refuses the result unless:

- every resource logical ID in the committed template is still present
- the only added logical IDs are the 14 marketing resources
- the five activity IDs, `analytics-activity-dist/`, `/analytics/visitors`, and `/analytics/page-views` are absent
- the existing analytics resources and `/analytics/summary`, `/analytics/collect`, and `/analytics/measure` remain
- no production leads table or production function name is assigned

That is safe because the activity resources are not deployed and are not committed. Omitting them from this generated template does not delete a live resource and does not remove a route that exists in `HEAD`. The source template still contains the activity work for a later, separate change set.

## Generated template

`infra/contact-api/template.demo-marketing.yaml`

The file is gitignored. SAM build output is `infra/contact-api/.aws-sam/build-marketing/`, also gitignored, so the earlier `.aws-sam/build` package was left in place.

## Validation

| Check | Result |
| --- | --- |
| `node scripts/render-demo-marketing-template.mjs` | wrote the isolated template |
| `sam validate --lint --template template.demo-marketing.yaml` | valid SAM template |
| `sam build --template template.demo-marketing.yaml --build-dir .aws-sam/build-marketing` | succeeded, and did not build `AnalyticsActivityFunction` |
| Built `AdminApiFunction/handler.js` | present |
| Built `MarketingMailFunction/mail.js` | present |
| Built handlers | `handler.api` and `mail.handler` |
| Five activity resources and both activity routes in the built template | absent |
| Marketing tables, mail role, mail function, and mail log group | present |
| Summary, collect, measure, report, measure, ingest, and the three existing analytics tables | present |
| `occasionfun-co-uk-prod-leads` | absent |
| Root marketing, IAM, deployment, and staging tests | 7 files, 71 passed |
| `infra/admin` marketing tests | 2 files, 31 passed |
| Contact template tests | 2 files, 21 passed |
| Root, admin, and contact `npm run typecheck` | passed |

## Confirmation

`infra/contact-api/template.yaml` still has `AnalyticsActivityLogGroup` and the rest of the uncommitted activity and marketing work. Unrelated dirty files were not reset, reverted, staged, or committed.

No AWS CLI command ran. No change set was created, executed, or deleted. No stack was deployed. No IAM policy was changed. The existing change set `samcli-deploy1795862325` remains unexecuted for comparison.

A marketing-only change set has not been created. That waits for a separate approval.
