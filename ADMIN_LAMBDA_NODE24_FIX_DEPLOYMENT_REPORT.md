# Admin Lambda Node.js 24 fix — deployment report

Date: 2026-11-28
Account: 796174527529
Region: eu-west-2
Function: occasionfun-co-uk-demo-admin-api
API: https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com

## Final verdict

| Phase | Result |
| --- | --- |
| 1. Source investigation | PASS |
| 2. Handler signature fix | PASS |
| 3. Local validation | PASS |
| 4. Pre-deployment AWS verification | PASS |
| 5. Demo Admin Lambda deployment | PASS |
| 6. Live Demo regression | BLOCKED |
| 7. CloudWatch verification | PASS |

Phase 6 is blocked only for the signed-in API Gateway checks. No legitimate Cognito admin session was available, so those HTTP calls were not made and are not claimed as passed. The unauthenticated health check and direct function invocations are recorded below.

## 1. Original root cause

CloudWatch reported `Runtime.CallbackHandlerDeprecated` during Lambda initialisation. The deployed export was `async function api(event, store, marketing, workspace)`. Node.js 24 rejects a handler whose formal parameter count is greater than two before the route body runs. API Gateway, the authorizer, and the health route itself were not the cause. The authorizer had already returned 200 for the failing request at 2026-11-28T16:10:45.129Z.

## 2. Source files modified

- `infra/admin/src/routes.ts`
- `infra/admin/test/health.test.ts`
- `infra/admin/test/enquiries.test.ts`
- `infra/admin/test/marketing.test.ts`
- `infra/admin/test/marketing-campaign.test.ts`

`infra/admin/src/handler.ts` is unchanged. It still re-exports `api` from `routes.ts` and the existing authorizer. No template, API Gateway, IAM, Cognito, Amplify, or frontend file was changed for this fix.

## 3. Handler signature correction

The route implementation remains `handleAdminApi(event, store?, marketing?, workspace?)`. Tests that inject a store, marketing kit, or workspace call that function. Marketing tests import it under the local name `api`, so their call sites are unchanged.

The Lambda export is now:

```ts
export function api(event: ApiEvent, _context?: unknown): Promise<HttpResult> {
  return handleAdminApi(event);
}
```

It has two formal parameters. The Lambda context is ignored and is never passed through as the enquiry store. Route handling, stores, marketing, workspace, error handling, API Gateway payload format 2.0, JSON responses, and authorisation behaviour are unchanged. The configured handler name remains `handler.api`.

## 4. Tests executed and results

From `infra/admin`:

- `npm run typecheck` passed.
- `npm test` passed: 6 files, 103 tests.
- The new regression `exports a Node.js 24 handler with no callback argument` asserts `api.length <= 2`.
- The existing health test still expects HTTP 200 with `ok: true`, `status: "ok"`, and `service: "admin"`.
- Enquiry and marketing tests still pass, using `handleAdminApi` for dependency injection.
- A dedicated case confirms the exported `api` does not treat a second argument as an enquiry store.

No tests were removed or skipped.

## 5. Build and package result

`npm run build` produced `infra/admin/dist/handler.js` with esbuild, target Node 24, AWS SDK external. The built export is `function api(event, _context)` at line 3694. A zip containing only `handler.js` at the archive root was created, uploaded, and then deleted. A search of `handler.js` found no `k20xd6a2pd`, `smtpPassword`, `SMTP_PASSWORD`, or `AKIA` strings.

The mail, send, schedule, and unsubscribe bundles were built by the existing script and were not uploaded.

## 6. AWS account and region verification

`sts get-caller-identity` returned account `796174527529`. Every AWS call used `--region eu-west-2`.

Before the update, `occasionfun-co-uk-demo-admin-api` was Active, last update Successful, runtime `nodejs24.x`, handler `handler.api`, role `arn:aws:iam::796174527529:role/occasionfun-co-uk-demo-admin-api`, timeout 15 seconds, memory 256 MB, architecture arm64, version `$LATEST`, no aliases, no VPC. Last modified was 2026-11-28T14:37:58.000+0000. Code SHA256 was `Apn7GK4i4Vup2Sgzk49p61QJLXMTXey42v0xtTouhVw=`.

Environment names, unchanged and not printed as values: `COGNITO_CLIENT_ID`, `COGNITO_REGION`, `COGNITO_USER_POOL_ID`, `ENVIRONMENT`, `LEADS_TABLE_NAME`, `MARKETING_CAMPAIGN_TABLE_NAME`, `MARKETING_CREDENTIAL_TABLE_NAME`, `MARKETING_DIRECTORY_TABLE_NAME`, `MARKETING_MAIL_FUNCTION_NAME`, `MARKETING_PUBLIC_BASE_URL`, `MARKETING_TABLE_NAME`.

## 7. Lambda deployment evidence

Command used: `aws lambda update-function-code` for `occasionfun-co-uk-demo-admin-api` only, with the handler zip. `aws lambda wait function-updated` then returned. No `update-function-configuration`, CloudFormation deploy, or SAM deploy was run.

After the update:

- State: Active
- Last update status: Successful
- Last modified: 2026-11-28T16:25:34.000+0000
- Code SHA256: `pQQ9IHT0givES/diHfLvQ7aTipQxcj20pOzg2nJMUJ8=`
- Runtime, handler, role, timeout, memory, architecture, version `$LATEST`, and environment hash are unchanged
- Aliases: none

## 8. Before-and-after Lambda configuration

| Setting | Before | After |
| --- | --- | --- |
| Runtime | nodejs24.x | nodejs24.x |
| Handler | handler.api | handler.api |
| Role | occasionfun-co-uk-demo-admin-api | occasionfun-co-uk-demo-admin-api |
| Timeout | 15 | 15 |
| Memory | 256 | 256 |
| Architecture | arm64 | arm64 |
| Version | $LATEST | $LATEST |
| State | Active | Active |
| Last update | Successful | Successful |
| Last modified | 2026-11-28T14:37:58Z | 2026-11-28T16:25:34Z |
| Code SHA256 | Apn7GK4i4Vup2Sgzk49p61QJLXMTXey42v0xtTouhVw= | pQQ9IHT0givES/diHfLvQ7aTipQxcj20pOzg2nJMUJ8= |
| Environment hash | ee638bca32439365750c969b12f00eca4438968f19a92bfa368af34dc7123bea | same |

## 9. Live endpoint test results

Unauthenticated `GET /health` returned HTTP 401. That response comes from the existing authorizer and does not invoke the Admin Lambda.

No Cognito admin session was available. Authenticated API Gateway calls to `GET /health`, `GET /enquiries/summary`, and `GET /marketing/workspace` are pending. They were not called, and they are not claimed as passed.

Direct `lambda invoke` calls, using a synthetic post-authorizer event and not an HTTP session, executed application code:

| Route | Invoke status | Application status | Result |
| --- | --- | --- | --- |
| GET /health | 200 | 200 | ok true, status ok, service admin |
| GET /enquiries/summary | 200 | 200 | ok true, total 4 |
| GET /marketing/workspace | 200 | 200 | ok true |

No function error was returned. These invokes did not send email or change SMTP. They are evidence that the new code starts and serves those routes. They do not replace a signed-in browser check.

## 10. CloudWatch verification

Log group: `/aws/lambda/occasionfun-co-uk-demo-admin-api`

Events after 2026-11-28T16:25:00Z contain no `Runtime.CallbackHandlerDeprecated`, init error, or other runtime exception. The first health invocation includes a normal init duration and then an application log.

| Time (UTC) | Request ID | Application log |
| --- | --- | --- |
| 2026-11-28T16:27:58.100Z | 10d726e3-1401-4e87-8a56-b0d73322542a | GET /health status 200. Init 254.53 ms, duration 23.02 ms |
| 2026-11-28T16:28:00.190Z | dbb3aadc-4903-40a3-91c7-821c618264a8 | GET /enquiries/summary status 200. Duration 688.25 ms |
| 2026-11-28T16:28:02.185Z | 2f1b8663-e722-478d-89e9-908137c1e38c | GET /marketing/workspace status 200. Duration 558.15 ms |

The earlier failure at 2026-11-28T16:10:45Z remains in older logs and was not repeated after this deployment.

## 11. Other AWS resources

CloudFormation stack `occasionfun-co-uk-contact` remains `UPDATE_COMPLETE`, last updated 2026-11-28T14:36:40.052Z. API Gateway, the authorizer, Cognito, IAM, DynamoDB, Amplify, and production were not modified.

Last-modified timestamps of the other functions are earlier than this deployment. The only function modified at 2026-11-28T16:25:34Z is `occasionfun-co-uk-demo-admin-api`. The authorizer remains `nodejs22.x` and was last modified at 2026-11-28T14:36:45Z. Production contact functions remain last modified on 2026-11-16.

## 12. Outstanding issues

- Signed-in Admin panel checks are still pending. Open the demo Admin panel and confirm health, enquiries, and the marketing workspace load after login.
- This source fix is local and has not been committed.
- SMTP is not configured. No email was sent.
- `GET /analytics/visitors` and `GET /analytics/page-views` are still absent from the live Demo admin API. That is separate from this startup failure.

The next action is to inspect and test the Admin panel. SMTP setup and API Gateway consolidation were not started.
