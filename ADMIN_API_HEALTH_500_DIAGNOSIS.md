# Admin API health 500 diagnosis

Read-only diagnosis of `GET /health` on the Demo Admin API. No Lambda, API Gateway, IAM, DynamoDB, Cognito, Amplify, production, or SMTP resource was changed. No token, password, or secret is recorded.

## 1. Executive summary

The published dashboard is calling the correct Demo Admin API. Authentication succeeded. The Admin Lambda then failed during startup, before the health function could return a body. API Gateway turned that startup failure into HTTP 500.

The runtime is Node.js 24. The deployed export `handler.api` is `async function api(event, store, marketing, workspace)`. That four-argument function is treated as a removed callback-style handler. CloudWatch records `Runtime.CallbackHandlerDeprecated` at `2026-11-28T16:10:45.351Z`, the same second as the reported browser failure.

Root cause: **CONFIRMED**. This is a Lambda runtime exception, not an API Gateway misroute, a timeout, a missing variable, or a DynamoDB failure.

## 2. Failed endpoint

| Field | Value |
| --- | --- |
| Request | `GET https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com/health` |
| Browser status | HTTP 500 |
| Dashboard | Total visitors and total enquiries show “Not connected” |
| Time correlated | `2026-11-28T16:10:45Z` |

The frontend deployment in Amplify job 32 is not the cause. The page reached the Admin API.

## 3. API Gateway route and integration

Live API `0yjlr5feea`, name `OccasionFun demo admin API`, protocol `HTTP`, stage `$default`.

| Field | Live value |
| --- | --- |
| Stage update | `2026-11-28T14:38:09Z` |
| Deployment | `jh7q55` |
| Auto-deploy | true |
| Access logs | not configured |
| Route | `GET /health` |
| Authorisation | `CUSTOM`, authorizer `AdminAccessTokenAuthorizer`, type `REQUEST`, simple responses enabled |
| Integration | `eowto6m`, `AWS_PROXY`, payload format `2.0`, timeout `15000` ms |
| Target | `occasionfun-co-uk-demo-admin-api` |

The route is on the active stage. The integration points at the expected Demo Admin Lambda. There is no separate health Lambda.

## 4. Lambda function

| Field | Value |
| --- | --- |
| Name | `occasionfun-co-uk-demo-admin-api` |
| ARN | `arn:aws:lambda:eu-west-2:796174527529:function:occasionfun-co-uk-demo-admin-api` |
| Runtime | `nodejs24.x`, Node.js `v24.22.3` in the failing log |
| Handler | `handler.api` |
| Version | `$LATEST`. No alias is configured. |
| Role | `occasionfun-co-uk-demo-admin-api` |
| Timeout / memory | 15 seconds / 256 MB |
| State | `Active`, last update `Successful`, modified `2026-11-28T14:37:58Z` |
| VPC | none |
| Architecture | `arm64` |

Environment names only: `COGNITO_CLIENT_ID`, `COGNITO_REGION`, `COGNITO_USER_POOL_ID`, `ENVIRONMENT`, `LEADS_TABLE_NAME`, `MARKETING_CAMPAIGN_TABLE_NAME`, `MARKETING_CREDENTIAL_TABLE_NAME`, `MARKETING_DIRECTORY_TABLE_NAME`, `MARKETING_MAIL_FUNCTION_NAME`, `MARKETING_PUBLIC_BASE_URL`, `MARKETING_TABLE_NAME`.

The health path does not read those variables. After authorisation it returns a fixed JSON body:

```64:72:infra/admin/src/routes.ts
  if (health) {
    const result = jsonResult(200, {
      ok: true,
      status: "ok",
      service: "admin",
      requestId,
    });
    logEvent({ requestId, route: key, status: result.statusCode });
    return result;
  }
```

`jsonResult` is a normal API Gateway proxy response: `statusCode`, `headers`, and a JSON `body`. Exceptions in the health branch are not caught because that branch does not call DynamoDB or marketing code.

The deployed bundle exports that function with four parameters:

```3644:3644:infra/admin/dist/handler.js
async function api(event, store, marketing, workspace) {
```

`handler.ts` re-exports it as `api`. Node.js 24 Lambda rejects a handler whose signature includes the old callback argument. A function length above 2 is that callback shape. The extra `store`, `marketing`, and `workspace` arguments are test seams, and they put this export over that limit.

The authorizer is a different function, `occasionfun-co-uk-demo-admin-authorizer`, runtime `nodejs22.x`, handler `handler.authorizer`. It is not affected by the Node.js 24 rule.

## 5. CloudWatch evidence

API Gateway access logs are not enabled, so there is no gateway access-log line. The Lambda logs match the browser time.

Authorizer log group `/aws/lambda/occasionfun-co-uk-demo-admin-authorizer`:

- `2026-11-28T16:10:45.092Z` start, request `558743b6-ee2e-4026-88aa-590f248ee8b5`
- `2026-11-28T16:10:45.129Z` application log `{"requestId":"Hjx43gwbLPEEMog=","route":"authorizer","status":200}`
- Duration 96.65 ms, no error

Admin API log group `/aws/lambda/occasionfun-co-uk-demo-admin-api`:

- `2026-11-28T16:10:45.351Z` `Runtime.CallbackHandlerDeprecated`
- Message: AWS Lambda has removed support for callback-based function handlers starting with Node.js 24
- Stack: `errorOnDeprecatedCallback` at `file:///var/runtime/index.mjs:657:11`, then `createRuntime`, then `ignition`
- `INIT_REPORT` phase `invoke`, status `error`, error type `Runtime.CallbackHandlerDeprecated`, init 206.88 ms
- `START` / `END` / `REPORT` request `8848b564-2eb3-4749-9fd0-535bd94c9579`
- Duration 222.32 ms, memory 102 MB, status `error`
- No application log from `handler.api`

The same init error repeats on earlier invocations in that minute, including requests `40f1095e-b48f-4530-a184-a3cfcea84271` and `510f1b2b-c0aa-461b-b25d-857fc3f79ddb`. The function was invoked. It did not time out. It did not reach the health return.

## 6. Root cause

**CONFIRMED. B. Lambda runtime exception.**

The 500 is produced because the Node.js 24 runtime aborts the Admin Lambda at startup. It is not:

- A. An API Gateway integration mistake. The route, stage, proxy integration, and function name are correct.
- C. An IAM permission failure. The log is a runtime handler rejection, not `AccessDenied`.
- D. A timeout. The invocation lasted about 222 ms, against a 15 second limit.
- E. A missing environment variable. The health branch does not read configuration, and it never ran.
- F. A DynamoDB or dependency failure. No dependency call is logged.
- G. A malformed handler response. The handler did not return a response.

## 7. Other Admin endpoints

These routes use `occasionfun-co-uk-demo-admin-api` and the same `handler.api` export. A signed-in call will hit the same startup failure:

- `GET /health`
- `GET /enquiries`, `GET /enquiries/summary`, `GET /enquiries/{idempotencyKey}`, `PATCH /enquiries/{idempotencyKey}`
- `GET` and `POST /marketing/settings`, the settings test routes, sender routes, and `POST /marketing/allowlist`
- `GET` and `POST /marketing/workspace`

`GET /analytics/summary` uses a different function, `occasionfun-co-uk-demo-analytics-report`, runtime `nodejs24.x`, handler `report.handler`. Its source handler takes only the event argument, so it does not have this four-argument signature. It was not invoked in this diagnosis.

No authenticated request was sent. No email or campaign route was called. The authorizer acceptance at 16:10:45 is the live authenticated evidence already written by the operator’s browser session.

## 8. Minimal remediation

Change only the Lambda entry so the deployed `handler.api` is an async function of the event, or of the event and context. Keep the store and marketing arguments inside the module for tests. Do not change the health JSON, the authorizer, the route, or the frontend.

Then rebuild the admin bundle and update `occasionfun-co-uk-demo-admin-api` with that bundle. No API Gateway redeploy is required for a code-only function update. No Amplify publish is required.

## 9. Regression tests

- Assert the exported `api` function length is less than 3.
- Call `GET /health` with a real admin token and expect HTTP 200 with `ok: true`, `status: "ok"`, and `service: "admin"`.
- Call `GET /enquiries/summary` and `GET /marketing/workspace` with the same token and expect a response from the function, not another init error.
- Confirm a new CloudWatch report for `occasionfun-co-uk-demo-admin-api` has no `Runtime.CallbackHandlerDeprecated`.
- Confirm `GET /health` without a token still returns 401.

## 10. What the fix needs

| Change | Required |
| --- | --- |
| Lambda code and deployment of `occasionfun-co-uk-demo-admin-api` | yes |
| API Gateway route or stage deployment | no |
| Frontend or Amplify publish | no |
| Authorizer, Cognito, IAM, or DynamoDB change | no |

No fix has been applied.
