# Email Marketing Demo deployment

Demo frontend publication for Amplify app `d2oib89bmco9su`, branch `demo`. No backend stack, API Gateway, Lambda, Cognito, DynamoDB, production resource, SMTP setting, or email send was changed.

## 1. AWS account and environment

| Check | Result |
| --- | --- |
| Account | `796174527529` |
| Caller | `arn:aws:sts::796174527529:assumed-role/AWSReservedSSO_AdministratorAccess_34a9613e80846402/nitin.bhatt` |
| Region | `eu-west-2` |
| Demo stack | `occasionfun-co-uk-contact`, `UPDATE_COMPLETE`, last updated `2026-11-28T14:36:40Z`, environment `demo` |
| Marketing Lambdas | `mail`, `send`, `schedule`, and `unsubscribe` are `Active` with last update `Successful` |
| Send reserved concurrency | `2` |

The stack timestamp was the same after the frontend release. No backend deployment was started.

## 2. Amplify app and branch

| Check | Result |
| --- | --- |
| App | `d2oib89bmco9su`, name `occasionfun.co.uk`, domain `d2oib89bmco9su.amplifyapp.com` |
| Branch | `demo`, stage `DEVELOPMENT` |
| Auto-build | `false` before and after the environment update |
| Previous successful job | `31`, commit `956f72fbc55d6fa7fcb21a4fec2f637d1f7feaad` |

## 3. Previous environment variable state

The demo branch had one variable:

- `NEXT_PUBLIC_CONTACT_ENDPOINT` = `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact`

`NEXT_PUBLIC_ADMIN_API_BASE` was absent. No other branch variables were present. Values of unrelated secrets were not printed because none were stored on the branch.

## 4. New environment variable configuration

`NEXT_PUBLIC_ADMIN_API_BASE` was added as `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com`.

Read-back:

| Variable | Present | Matches the Demo endpoint |
| --- | --- | --- |
| `NEXT_PUBLIC_ADMIN_API_BASE` | yes | yes |
| `NEXT_PUBLIC_CONTACT_ENDPOINT` | yes | yes |

No variable was removed. Auto-build stayed disabled, so the update did not start a build by itself.

## 5. Git branch and commit deployed

Branch `demo`, tracking `origin/demo`.

The Email Marketing workspace was only in the local working tree. Commit `956f72f` did not contain `MarketingDesk.tsx`, so an Amplify release of that commit would have republished the old “not configured” panel. The frontend source was committed and pushed before the release:

- Commit: `63ac013656ad2003801164c96599579a0754f998`
- Message: `feat: add the demo email marketing workspace to the admin panel`
- Remote: `956f72f..63ac013  demo -> demo`

The commit contains the Admin panel, marketing workspace, marketing API client, visitors board, and the cookie and analytics source those pages import. Backend templates, IAM, reports, and tests were left uncommitted.

## 6. Build validation

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm run build` | Passed. Static export, 38 pages, including `/admin` and `/admin/login` |
| Local `out` scan | `0yjlr5feea` 2, `0e6zpkvbkj` 1, `marketing/workspace` 1, `marketing/settings` 4, `enquiries/summary` 1, `Email Marketing` 1 |
| Production API id `k20xd6a2pd` | 0 in `out` |
| `occasionfun-co-uk-prod` | 0 in `out` |
| `smtpPassword` and `SMTP_PASSWORD` | 0 in `out` |

The build used the Demo Admin base, Demo contact endpoint, Demo site URL, Demo Cognito public client settings, and the Demo analytics collect URL. Company-placeholder text produced warnings only. `FAIL_ON_PLACEHOLDERS` was not set.

`npm run lint` exits 1 on this machine because gitignored generated bundles under `infra/contact-api/*-dist` are outside the `infra/**/dist/**` ignore. Those files are not in git and are not in the static site. `eslint src` reports 0 errors and 7 existing warnings, including one `react-hooks/exhaustive-deps` warning in `MarketingDesk.tsx`. That warning did not fail typecheck or the production build.

## 7. Amplify deployment

| Field | Value |
| --- | --- |
| Job ID | `32` |
| Type | `RELEASE` |
| Commit | `63ac013656ad2003801164c96599579a0754f998` |
| Status | `SUCCEED` |
| Started | `2026-11-28T16:02:08Z` |
| Ended | `2026-11-28T16:05:06Z` |
| URL | `https://demo.d2oib89bmco9su.amplifyapp.com` |

The release script confirmed this commit is the latest successful demo deployment. No backend stack was deployed.

## 8. Published frontend verification

Published HTML `Last-Modified` is `Sat, 28 Nov 2026 16:04:54 GMT`.

| Check | Evidence | Status |
| --- | --- | --- |
| Homepage loads | Browser and `GET /` returned 200. Title: `OCCASIONFUN LTD \| Technology services`. | PASS |
| Admin login loads | Unsigned `/admin/` changed to `/admin/login/` and showed `Administrator sign-in`. `GET /admin/login/` returned 200. | PASS |
| Unsigned dashboard returns to login | Client session check redirected `/admin/` to `/admin/login/`. The static file itself returns 200 before that script runs. | PASS |
| Demo Admin API is in the published JavaScript | `0yjlr5feea` appears twice in the entry scripts. | PASS |
| Email Marketing workspace is in the published JavaScript | `marketing/workspace` 1, `marketing/settings` 4, `Email Marketing` 1. The old sentence `Email marketing is not configured` is absent. | PASS |
| Production API identifier | `k20xd6a2pd` appears 0 times. | PASS |
| SMTP password strings | `smtpPassword` and `SMTP_PASSWORD` appear 0 times. | PASS |
| Signed-in Email Marketing screen | No operator session was available. No password or token was entered. | NOT VERIFIED |
| SMTP configuration or email sending | Not performed. | PASS |

Canonical links in the published HTML still point at `https://occasionfun.co.uk/...`. `NEXT_PUBLIC_SITE_URL` is not stored on the Amplify branch. The pages are served from the Demo host, and the API identifiers in the JavaScript are the Demo APIs.

## 9. Production isolation

- No production stack, API, or Amplify branch was read or changed.
- The published entry scripts do not contain `k20xd6a2pd`.
- The local build output does not contain `k20xd6a2pd` or `occasionfun-co-uk-prod`.
- The only branch updated was Amplify `demo`.
- The only git branch pushed was `demo`.

## 10. Outstanding items

Signed-in browser verification is still pending. Open `https://demo.d2oib89bmco9su.amplifyapp.com/admin/login/`, sign in through the page, and open Email Marketing. Confirm workspace requests go to `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com` and that none go to `k20xd6a2pd`. Do not paste a password or token into chat.

Do not start SMTP setup or API Gateway consolidation from this deployment.

## Phase results

| Phase | Result |
| --- | --- |
| 1. Pre-deployment verification | PASS |
| 2. Demo environment variable | PASS |
| 3. Frontend validation | PASS |
| 4. Demo deployment | PASS |
| 5. Post-deployment verification | PASS for the published site. Signed-in workspace use is NOT VERIFIED. |
