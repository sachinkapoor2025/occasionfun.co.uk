# Email Marketing Step 2 — Demo Frontend Verification

Read-only check of Amplify app `d2oib89bmco9su`, branch `demo`, and the hosted site `https://demo.d2oib89bmco9su.amplifyapp.com`. No production change, Amplify publish, backend change, IAM change, SMTP configuration, or email send was made. No credentials or tokens were collected.

Evidence was read on 2026-11-28 in `eu-west-2`. Hosted behaviour was taken from the live site and its published JavaScript. It was not inferred from `.env.local` or the local `.next` build.

## 1. Hosted Amplify environment

App `occasionfun.co.uk`, default domain `d2oib89bmco9su.amplifyapp.com`, platform `WEB`.

Branch `demo` is stage `DEVELOPMENT`. The latest job is `31`, status `SUCCEED`, commit `956f72fbc55d6fa7fcb21a4fec2f637d1f7feaad`, message `GitHub Actions demo deployment`. It finished at `2026-11-27T12:58:54Z`. The homepage `Last-Modified` header is `Fri, 27 Nov 2026 12:58:42 GMT`, so the files being served are that deployment.

| Variable | Branch value | App value | Expected | Status |
| --- | --- | --- | --- | --- |
| `NEXT_PUBLIC_ADMIN_API_BASE` | absent | absent | `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com` | FAIL |
| `NEXT_PUBLIC_CONTACT_ENDPOINT` | `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact` | absent | Demo contact API | PASS on the branch |

The admin variable was not added or changed. `NEXT_PUBLIC_SITE_URL` is also absent on the branch. No other environment variables were recorded.

The published job 31 bundle still contains the Demo admin URL as an inlined string, `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com`. A later Amplify build reads `NEXT_PUBLIC_*` at build time. With the branch variable absent, the next publish would not keep that value unless the variable is set first.

## 2. Homepage and login

| Check | Evidence | Status |
| --- | --- | --- |
| Homepage loads | `GET /` returned 200. The page title is `OCCASIONFUN LTD \| Technology services` and the main heading is visible. | PASS |
| Admin login loads | `GET /admin/login/` returned 200. The page shows email, password, and Sign in. Unauthenticated `GET /admin/` changed to that login page after “Checking your session…”. | PASS |
| Email Marketing navigation before login | Public navigation has Home, Services, Our Work, Company, Public Sector, Trust, Policy, and Contact. Email Marketing is not shown. | PASS for the public pages. The admin nav is behind sign-in. |
| Obvious JavaScript errors before login | Homepage and login rendered with no Next.js error overlay. After the unauthenticated admin redirect, resource timing listed no request with status 400 or higher. A console-message hook did not attach, so individual `console` lines were not enumerated. | PASS for visible failures and failed resources |
| Demo deployment | The host is the Amplify demo domain, served by the succeeded demo job 31. Published scripts contain `0yjlr5feea` and `0e6zpkvbkj`. They do not contain production API `k20xd6a2pd`. Canonical links point at `https://occasionfun.co.uk/...` because the branch has no site URL. | PASS for the demo host and demo API identifiers |

## 3. Authenticated admin

The Cursor browser had no OccasionFun session. Opening `/admin/` returned to `/admin/login/`. No password or token was requested, entered, or stored.

| Check | Status |
| --- | --- |
| Admin login succeeds | NOT VERIFIED |
| Admin dashboard loads | NOT VERIFIED |
| Email Marketing opens the workspace after sign-in | NOT VERIFIED |
| Workspace calls use the Demo admin API after sign-in | NOT VERIFIED |
| No production API request after sign-in | NOT VERIFIED |
| No unexpected 401, 403, 404, or 5xx after sign-in | NOT VERIFIED |

Unauthenticated pages made no `execute-api` request, so they also made no production API request. That does not cover the signed-in workspace.

## 4. Published marketing code

The admin chunk `/_next/static/chunks/1dz-nl02-zezk.js` from the live demo host contains:

- the Demo admin API origin `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com`
- the navigation label `Email Marketing`
- the summary `Campaigns and suppressions.`
- the sentence `Email marketing is not configured. There is no campaign list, recipient snapshot, suppression list`

That same chunk does not contain `marketing/workspace`, `marketing/settings`, `Contacts, campaigns`, or `Save the marketing SMTP`. The contact chunk `/_next/static/chunks/1vv9podl86gq2.js` contains `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact`. Neither chunk contains `k20xd6a2pd`.

Those “not configured” sentences are not in the current source tree. Job 31 is the 27 November deployment, before the 28 November marketing backend update. The hosted admin bundle is the older panel, not the current Email Marketing workspace.

## 5. Screen-by-screen results

No signed-in session was available, and no data-changing control was used.

| Screen | Status |
| --- | --- |
| Marketing overview | NOT VERIFIED |
| Contacts / audience | NOT VERIFIED |
| Campaign workspace | NOT VERIFIED |
| Templates | NOT VERIFIED |
| Suppression list | NOT VERIFIED |
| Settings | NOT VERIFIED |

The published bundle’s own copy says the campaign list and suppression list are not configured. That is code content from job 31, not a signed-in screen test.

## 6. Browser console and network

| Observation | Status |
| --- | --- |
| Homepage rendered without an error overlay | PASS |
| Login page rendered without an error overlay | PASS |
| No resource status of 400 or higher on the login page after the admin redirect | PASS |
| Enumerated console warnings | NOT VERIFIED |
| Signed-in network calls | NOT VERIFIED |
| Production API request observed | none on the pages that were opened |

## 7. Check summary

| Check | Status |
| --- | --- |
| Branch `NEXT_PUBLIC_CONTACT_ENDPOINT` is the Demo contact API | PASS |
| Branch `NEXT_PUBLIC_ADMIN_API_BASE` is the Demo admin API | FAIL |
| Homepage loads on the demo host | PASS |
| Login page loads and unauthenticated `/admin/` returns to login | PASS |
| No obvious pre-login page failure | PASS |
| Hosted scripts use Demo API identifiers and not the production API | PASS |
| Hosted marketing UI is the current workspace | FAIL |
| Signed-in dashboard, workspace, and API calls | NOT VERIFIED |
| Overview, contacts, campaigns, templates, suppression, and settings screens | NOT VERIFIED |
| SMTP and email sending | NOT VERIFIED |

## Manual checks still required

These can be done only after the branch variable is set and an approved demo publish has completed. They were not run in this audit.

1. Open `https://demo.d2oib89bmco9su.amplifyapp.com/admin/login/` and sign in through the page. Do not paste the password or token into chat.
2. Confirm the administration sections render and that `Email Marketing` is one of them.
3. Open Email Marketing and confirm overview, contacts, campaigns, templates, suppression, and settings render without creating, editing, importing, deleting, scheduling, or sending.
4. In the browser network panel, confirm workspace requests go to `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com` and that no request goes to `k20xd6a2pd`.
5. Record any 401, 403, 404, or 5xx with the path and status only. Do not record contact details.

## Next action

Do not proceed to SMTP configuration. The demo branch is missing `NEXT_PUBLIC_ADMIN_API_BASE`, and the hosted site is still job 31 from 27 November, whose marketing panel says it is not configured. The next step is an approved correction of that branch variable to `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com`, followed by an approved Amplify publish of the demo branch. Signed-in browser verification comes after that publish.
