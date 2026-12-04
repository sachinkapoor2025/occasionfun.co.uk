# Admin API Gateway architecture audit

Read-only audit of the local Admin frontend, the Demo stack `occasionfun-co-uk-contact` in `eu-west-2`, and the published site `https://demo.d2oib89bmco9su.amplifyapp.com`. No file other than this report was changed. No Amplify variable, deployment, API, Lambda, Cognito, DynamoDB, production resource, SMTP setting, or email was changed.

Evidence was read on 2026-11-28. Unauthenticated GET requests were used only to record status codes. No token was sent, and no signed-in Admin session was available.

## 1. Executive summary

The Admin panel is a static Next.js page. Sign-in is Amazon Cognito, not an API Gateway call. After sign-in, protected Admin reads and writes are built to call one base, `NEXT_PUBLIC_ADMIN_API_BASE`, which is the Demo Admin HTTP API `0yjlr5feea`. The public contact form uses a different gateway, `0e6zpkvbkj`. Public page measurement uses a third gateway, `aemswyltyc`. Unsubscribe links use a fourth gateway, `ccye2r23v3`, and the Admin panel does not call it.

`NEXT_PUBLIC_ADMIN_API_BASE` is the shared Admin API base. Email Marketing is one consumer of it. Health, enquiries, enquiry notification status, and aggregate analytics use the same base and the same bearer token.

The login page and `/admin/` can render with that variable missing because both routes are static files. Cognito configuration is separate. An empty Admin base skips the health call and shows the panel as not connected.

The live Admin API does not have `GET /analytics/visitors` or `GET /analytics/page-views` (both return 404). The local panel still calls those paths. The published Demo site is Amplify job 31 from 27 November. Its JavaScript contains the Demo Admin origin, but it does not contain the current Email Marketing workspace.

**Verdict: B. The Admin frontend uses multiple API Gateways.** Protected Admin operations are aimed at the Admin API Gateway. They are not sent to the public contact API. Some Admin screens have no backend, and visitor-activity routes are not deployed.

## 2. Existing Admin frontend architecture

There is no `src/app/api` route. Admin pages are static:

- `/admin/login/` renders `LoginForm` (`src/app/admin/login/page.tsx`).
- `/admin/` renders `AdminGate` (`src/app/admin/page.tsx`).
- The login page sits in the public site header and footer. There is no separate Admin layout that calls an API before paint.

`AdminGate` (`src/components/admin/AdminGate.tsx`) restores a Cognito session, then either redirects to login, shows an unapproved account, shows the panel as unconfigured, or calls `GET /health`.

Navigation is the client list in `src/components/admin/panel/modules.ts`. `AdminPanel` switches on that id.

| Section | What the current source does |
| --- | --- |
| Overview | Reads `GET /enquiries/summary` when health is ok. Visitor and chatbot figures stay “Not connected”. |
| Visitors & Activity | `VisitorsBoard` calls `GET /analytics/visitors` and `GET /analytics/page-views`. |
| Aggregate Analytics | `AggregateBoard` calls `GET /analytics/summary`. |
| Enquiries | `EnquiryBoard` lists and reads leads, and can `PATCH` review status. |
| Chatbot Conversations | Fixed copy. No fetch. |
| Email Notifications | `NotificationBoard` reads the same enquiry list and shows notification status. This is not a separate email-tracking service. |
| Email Marketing | `MarketingDesk` calls `GET/POST /marketing/workspace`. Its SMTP tab mounts `MarketingBoard`, which calls `/marketing/settings`, senders, allowlist, test connection, and test email. |
| Chatbot Knowledge | Fixed copy. No fetch. |
| Admin Access, Settings & Audit | Fixed copy. It states the Cognito group name and does not call an API. |

API clients:

- `src/lib/admin/api.ts` — health, enquiries, aggregate summary, visitor activity. All use `adminApiBase()`.
- `src/lib/admin/marketing-api.ts` — marketing settings and workspace. Uses the same environment variable through its own `adminBase()`.
- `src/components/forms/ContactForm.tsx` — public contact form, `NEXT_PUBLIC_CONTACT_ENDPOINT`. Not an Admin client.
- `src/components/analytics/AnalyticsCollector.tsx` — `NEXT_PUBLIC_ANALYTICS_COLLECT_URL`.
- `src/components/analytics/AggregateMeasure.tsx` — `NEXT_PUBLIC_ANALYTICS_MEASURE_URL`. The Demo build script refuses to set this variable.

No Axios client exists under `src`. Admin calls use `fetch`.

## 3. Authentication flow

Cognito is used. `src/lib/admin/auth.ts` configures Amplify only when `NEXT_PUBLIC_COGNITO_REGION`, `NEXT_PUBLIC_COGNITO_POOL_ID`, and `NEXT_PUBLIC_COGNITO_CLIENT_ID` are set. `signInWithPassword` calls Amplify `signIn`. That request goes to Cognito, not to either HTTP API.

Tokens are stored by Amplify’s Cognito token provider. `createSessionKeyValueStorage()` backs that store with `window.sessionStorage` (`src/lib/admin/session-storage.ts`). The access token, ID token, and refresh token are one Amplify bundle. `currentAccessToken()` returns only the access token. The ID token is not read.

The frontend treats the access-token claim `cognito:groups` as the Admin check. The group string is `admin`. A signed-in user without that group is `unapproved` and sees “Ask Admin to Provide Access”. Registration does not add the group. The access page says membership is changed in the Cognito console.

Admin API calls add `Authorization: Bearer <access token>`. `fetchAdminHealth`, `readJson`, and the marketing `request` function all do this. They map HTTP 401 to signed out and HTTP 403 to forbidden.

The backend authorizer is `occasionfun-co-uk-demo-admin-authorizer`. `infra/admin/src/authorize.ts` verifies the access token with `aws-jwt-verify`, `tokenUse: "access"`, and `groups: "admin"`. A missing or invalid token is unauthorized. `CognitoJwtInvalidGroupError` is `forbidden` with reason `missing_admin_group`. `authorizerResponse` turns allow into `isAuthorized: true`, forbidden into `isAuthorized: false`, and other failures into `errorMessage: "Unauthorized"`.

The live authorizer is a REQUEST authorizer named `AdminAccessTokenAuthorizer` with simple responses enabled. On an HTTP API, that maps a missing-token response to 401 and `isAuthorized: false` to 403. This audit observed 401 for unauthenticated GETs. It did not submit a valid non-admin token, so a live 403 was not observed. The 403 behaviour is in the authorizer code and the live authorizer’s simple-response setting.

The Demo user pool `eu-west-2_Pw5MnHIuu` has one group, `admin`. The authorizer Lambda has environment names `COGNITO_CLIENT_ID`, `COGNITO_REGION`, `COGNITO_USER_POOL_ID`, and `ENVIRONMENT`. Values were not printed.

The login page and dashboard load without an Admin API base because they are static HTML. `LoginForm` never reads `NEXT_PUBLIC_ADMIN_API_BASE`. `AdminGate` checks Cognito first. If the session is valid and `isAdminApiConfigured()` is false, it renders `AdminPanel` with `health="unconfigured"` and does not call `/health`. Each section then shows its “not connected” state instead of fetching.

## 4. Admin feature-to-API mapping

| Admin feature | API endpoint | API Gateway | Authentication | Backend Lambda |
| --- | --- | --- | --- | --- |
| Sign-in, sign-out, registration, password reset | Cognito user pool `eu-west-2_Pw5MnHIuu`. No API Gateway URL. | Neither HTTP API | Cognito user-pool client `2coqaaar11pbtkrmqb7geprem9` | None |
| Session and group gate | Access-token claim `cognito:groups` contains `admin` | None | Local session check, then the authorizer on later calls | `occasionfun-co-uk-demo-admin-authorizer` for API calls |
| Dashboard health | `GET /health` | Admin `0yjlr5feea` | `AdminAccessTokenAuthorizer` | `occasionfun-co-uk-demo-admin-api` |
| Overview enquiry counts | `GET /enquiries/summary` | Admin `0yjlr5feea` | Same authorizer | `occasionfun-co-uk-demo-admin-api` |
| Enquiries | `GET /enquiries`, `GET /enquiries/{idempotencyKey}`, `PATCH /enquiries/{idempotencyKey}` | Admin `0yjlr5feea` | Same authorizer | `occasionfun-co-uk-demo-admin-api` |
| Email notification status | Same enquiry routes. No separate tracking endpoint. | Admin `0yjlr5feea` | Same authorizer | `occasionfun-co-uk-demo-admin-api` |
| Aggregate analytics | `GET /analytics/summary` | Admin `0yjlr5feea` | Same authorizer | `occasionfun-co-uk-demo-analytics-report` |
| Visitors and page views | `GET /analytics/visitors`, `GET /analytics/page-views` | Intended for Admin `0yjlr5feea`. Not deployed. | Would use the same authorizer in `template.yaml`. Live GET returns 404. | `AnalyticsActivityFunction` is in `template.yaml` and is not in the live stack. |
| Email Marketing workspace | `GET/POST /marketing/workspace` | Admin `0yjlr5feea` | Same authorizer | `occasionfun-co-uk-demo-admin-api` |
| Marketing SMTP settings, senders, allowlist, tests | `GET/POST /marketing/settings`, `POST /marketing/settings/test-connection`, `POST /marketing/settings/test-email`, `POST /marketing/senders`, `POST /marketing/senders/{senderId}`, `POST /marketing/allowlist` | Admin `0yjlr5feea` | Same authorizer | `occasionfun-co-uk-demo-admin-api` |
| Chatbot conversations | None | No backend API | None | None |
| Chatbot knowledge | None | No backend API | None | None |
| Admin access, settings, and audit screen | None | No backend API | Cognito session only | None |
| Public contact form, not an Admin screen | `POST /contact` | Public contact `0e6zpkvbkj` | No authorizer | `occasionfun-co-uk-contact` |
| Public consent page collection, not an Admin screen | `POST /analytics/collect` | Analytics `aemswyltyc` | No authorizer | `occasionfun-co-uk-demo-analytics-ingest` |
| Public aggregate measurement | `POST /analytics/measure` | Analytics `aemswyltyc` | No authorizer | `occasionfun-co-uk-demo-analytics-measure`. The Demo frontend build is required to leave its URL unset. |
| Public unsubscribe link, not called by the Admin panel | `GET /u/{token}` | Public marketing `ccye2r23v3` | No authorizer | `occasionfun-co-uk-demo-marketing-unsubscribe` |

Marketing send, schedule, and mail Lambdas are queue and EventBridge workers. They are not Admin browser routes.

A URL in source or JavaScript is not evidence that the call succeeds. The only live calls in this audit were unauthenticated GETs:

| Request | Status |
| --- | --- |
| `GET /health` | 401 |
| `GET /analytics/summary` | 401 |
| `GET /marketing/workspace` | 401 |
| `GET /analytics/visitors` | 404 |
| `GET /analytics/page-views` | 404 |
| `GET /contact` on the contact API | 404, because the only route is `POST /contact` |

401 means the authorizer rejected a missing token. It does not mean the Lambda completed a successful Admin read.

## 5. API Gateway separation

| Gateway | ID | Responsibility | Authorizer |
| --- | --- | --- | --- |
| Admin | `0yjlr5feea` | Health, enquiries, aggregate report, marketing workspace and settings | `AdminAccessTokenAuthorizer` on every deployed route |
| Public contact | `0e6zpkvbkj` | `POST /contact` only | None |
| Public analytics | `aemswyltyc` | `POST /analytics/collect`, `POST /analytics/measure` | None |
| Public unsubscribe | `ccye2r23v3` | `GET /u/{token}` only | None |

The stack is `UPDATE_COMPLETE`, last updated `2026-11-28T14:36:40Z`, output `DeploymentEnvironment=demo`. Outputs match the Admin, contact, and analytics collect URLs above. Production was not read.

`template.yaml` still defines `GET /analytics/visitors` and `GET /analytics/page-views` on `AnalyticsActivityFunction`. The isolated Demo template `template.demo-marketing.yaml` goes from `/analytics/summary` to `/marketing/settings` and does not define those two paths. The live route list matches the isolated template: those two routes are absent, and `AnalyticsActivityFunction` is not in the stack.

## 6. Amplify Demo environment variables

App `d2oib89bmco9su`, branch `demo`, stage `DEVELOPMENT`. Only these keys were read:

| Variable | Branch value | Meaning |
| --- | --- | --- |
| `NEXT_PUBLIC_ADMIN_API_BASE` | absent | Not stored on the branch |
| `NEXT_PUBLIC_CONTACT_ENDPOINT` | `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact` | Matches the Demo contact API |
| `NEXT_PUBLIC_SITE_URL` | absent | |
| `NEXT_PUBLIC_COGNITO_REGION` | absent | |
| `NEXT_PUBLIC_COGNITO_POOL_ID` | absent | |
| `NEXT_PUBLIC_COGNITO_CLIENT_ID` | absent | |
| `NEXT_PUBLIC_ANALYTICS_COLLECT_URL` | absent | |
| `NEXT_PUBLIC_ANALYTICS_MEASURE_URL` | absent | |

Nothing was changed. `amplify.yml` runs `scripts/amplify-public-env.mjs` before `npm run build`. For branch `demo`, that script fills a missing Admin base, Cognito pool, Cognito client, and analytics collect URL from `scripts/deployment-targets.mjs`. The stored branch variables can be empty while a build that runs this script still inlines the Demo Admin origin. That is a build-time fallback, not a value stored on the branch.

## 7. Live AWS verification evidence

Checked with read-only calls against the Demo stack, its four HTTP APIs, the Demo Cognito pool named by the stack output, the authorizer Lambda configuration names, and the Amplify demo branch. No permission error was returned.

- Four HTTP APIs and the routes in section 5 are deployed.
- Every Admin route uses `AdminAccessTokenAuthorizer`.
- Contact, analytics, and unsubscribe routes have no authorizer.
- Lambda targets are the names in section 4.
- Cognito group list for the Demo pool is `admin` only. Users were not listed.
- Authorizer environment names are the four names in section 3. Values were not printed.

## 8. Missing configuration and integration gaps

- The Amplify branch does not store `NEXT_PUBLIC_ADMIN_API_BASE`, the Cognito public settings, the site URL, or the analytics collect URL. A build that does not run `amplify-public-env.mjs` will not inline them. The GitHub Actions demo build step sets only the contact endpoint and the demo site URL.
- Local visitor screens call two Admin routes that the live API does not have. Unauthenticated GET returns 404, so this is not an authorizer rejection.
- Chatbot conversations, chatbot knowledge, and the access screen are frontend-only.
- The published marketing bundle is older than the local workspace. See section 9.
- Signed-in success, a real 403 for a non-admin user, and SMTP behaviour were not tested.

## 9. Is `NEXT_PUBLIC_ADMIN_API_BASE` shared?

It is the shared Admin API configuration. Both clients read it:

```14:16:src/lib/admin/api.ts
export function adminApiBase() {
  return (process.env.NEXT_PUBLIC_ADMIN_API_BASE ?? "").trim().replace(/\/$/, "");
}
```

```77:79:src/lib/admin/marketing-api.ts
function adminBase() {
  return (process.env.NEXT_PUBLIC_ADMIN_API_BASE ?? "").trim().replace(/\/$/, "");
}
```

Health, enquiries, notification status, aggregate analytics, visitor activity, marketing settings, and the marketing workspace all use that one origin. The contact form does not. Public analytics does not.

## 10. Published Demo frontend

Homepage `Last-Modified` is `Fri, 27 Nov 2026 12:58:42 GMT`. That matches Amplify demo job 31, which finished at `2026-11-27T12:58:54Z`. The Admin API routes were updated on 28 November, so this frontend is older than the current backend.

Twelve entry scripts linked from `/`, `/admin/login/`, `/admin/`, and `/contact/` contain:

| String | Occurrences |
| --- | --- |
| `0yjlr5feea` | 1 |
| `0e6zpkvbkj` | 1 |
| `analytics/summary` | 1 |
| `Email Marketing` | 1 |
| `Campaigns and suppressions.` | 1 |
| `Email marketing is not configured.` | 1 |
| `marketing/workspace` | 0 |
| `marketing/settings` | 0 |
| `analytics/visitors` | 0 |
| `analytics/page-views` | 0 |
| `aemswyltyc` | 0 |
| `k20xd6a2pd` | 0 |
| `ccye2r23v3` | 0 |

The login and admin entry scripts also contain the Demo pool `eu-west-2_Pw5MnHIuu` and client `2coqaaar11pbtkrmqb7geprem9` once each. Those identifiers are public client settings, not secrets.

The local source does not contain “Email marketing is not configured” or “Campaigns and suppressions.” The local marketing section label summary is “Contacts, campaigns, and marketing SMTP for the demo,” and `MarketingDesk` calls `marketing/workspace`. The published bundle is an older Admin frontend. Email Marketing on the hosted site is that older build, not the current workspace. Presence of `0yjlr5feea` does not prove a signed-in marketing call succeeds. No signed-in call was made.

Lazy chunks that are not named by those four HTML files were not scanned. The analytics collect id was not in the entry scripts that were scanned.

## 11. Recommended architecture and next steps

Keep the current split. Protected Admin features stay on `0yjlr5feea` with `AdminAccessTokenAuthorizer`. The contact form stays on `0e6zpkvbkj`. Public measurement stays on `aemswyltyc`. Unsubscribe stays on `ccye2r23v3`. Do not point Admin fetches at the public contact API.

Before another Demo publish, store `NEXT_PUBLIC_ADMIN_API_BASE=https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com` on the demo branch, with the Demo Cognito region, pool, and client. Then publish the current frontend only after that is approved. The publish is what replaces the 27 November marketing panel.

Decide separately whether visitor activity should be redeployed. The local panel calls routes that the isolated Demo template removed. Until those routes exist, the visitors screen cannot succeed against the live Admin API.

Do not treat SMTP setup as the next step. The hosted Admin frontend is not the current marketing workspace, and this audit did not open an authenticated session.

## Final verdict

**B. The Admin frontend uses multiple API Gateways.**

Protected Admin calls use the Admin API Gateway `0yjlr5feea`. The public contact form uses `0e6zpkvbkj`. Public analytics uses `aemswyltyc`. Unsubscribe uses `ccye2r23v3`. No Admin client sends a protected operation to the public contact API. The panel can still load when the Admin base is unset, visitor-activity routes are absent from the live Admin API, and the published Email Marketing UI is the 27 November build.
