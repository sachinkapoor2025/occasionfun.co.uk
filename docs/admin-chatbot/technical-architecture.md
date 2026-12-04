# OccasionFun Admin Panel and Website Chatbot — Technical Architecture

Status: specification only. No application code, AWS template, or AWS resource is created by this document.

Date: 19 November 2026. Revised the same day for Phase 1.1 review corrections, then for the user decision review. No resources were created. The user decision review overrides earlier proposals where they conflict.

Source reviewed: Git branch `demo`, commit `9fd725e`. Live AWS findings below are from the read-only audit of account `796174527529` in `eu-west-2` on the same date. This phase did not call AWS again.

## How to read this document

| Label | Meaning |
| --- | --- |
| Existing, verified | Seen in the current source and, where stated, in the live AWS audit. |
| Approved | A decision fixed for this release by the Phase 1 brief. |
| Proposed | A design this specification recommends. It has not been built. |
| Pending | A choice the brief left open. The build must not invent it. |

Naming rule for every proposed resource: include `demo` or `prod` in the name. The existing demo contact resources omit that infix (`occasionfun-co-uk-leads`, `occasionfun-co-uk-contact`). New modules must not copy that ambiguity.

Region for every new resource: `eu-west-2`. Account remains `796174527529` unless a later decision moves environments apart. This release does not create a second account.

---

## 1. Executive architecture overview

The public site stays a Next.js static export on the existing Amplify app. `/admin` is a new route in that same application. The browser downloads the admin screens as static files. Amplify cannot enforce a login on those files, so every protected action is an API call that API Gateway accepts only after this stack’s Lambda authoriser has validated the access token and seen `admin` in `cognito:groups`. The route Lambda does not verify the signature again and does not replace that claim with a membership table or a live group lookup.

Two new backends sit beside the contact pipeline and do not join its CloudFormation stacks:

- An admin backend for the dashboard, visitors, enquiry reading, transcript delivery status, marketing, manually entered knowledge, settings, and audit.
- A chatbot backend for visitor identity, conversations, closure, transcripts, and approved knowledge retrieval.

Demo and production each get their own Cognito pool, API, Lambdas, and tables. They do not share a pool or a table. New AI and marketing secrets are also per environment. The existing contact SMTP secret is the approved exception: both contact stacks already use it, and the chatbot transcript sender may read it. That sender must not modify it.

The contact pipeline is left as it is. Enquiry listing is a separate read-only role on the existing table. That role does not write, and the table does not gain an index.

The chatbot collects a valid email and phone before the conversation starts. Name is optional. A conversation closes when the visitor ends it, or when five minutes pass without a new message. Each new message resets that five-minute deadline. The close itself is one DynamoDB transaction that marks the conversation closed and inserts one outbox row. Snapshot generation and email delivery are later steps that can be repeated from that row. Each closure id produces one logical notification. A reopen followed by another close creates a new id. SMTP acceptance is not exactly-once. The same browser can reopen the conversation for 30 days and keep the history.

The model vendor is not chosen. Mailercloud is the preferred first marketing integration, behind a provider-neutral adapter. That preference is not a selection: no marketing provider is configured or verified, and its API contract is not assumed. Until a model is configured, the bot stores the conversation and answers with a fixed holding sentence that does not describe capabilities, clients, prices, or commitments. Until a marketing provider is configured and verified, campaigns can be drafted and consent can be stored, and nothing is sent.

Secrets stay in Secrets Manager. The static bundle receives only public identifiers: Cognito pool id, public app client id, hosted-UI domain, and API base URLs.

---

## 2. Current architecture and proposed architecture

### 2.1 Current architecture (existing, verified)

The site is a Next.js 16 App Router static export (`output: "export"`, `trailingSlash: true` in `next.config.ts`). There is one root layout and no `middleware.ts`. Routes are the public pages under `src/app/`. There is no `/admin` route and no `src/app/api` route. `src/server/contact-api.reference.ts` is not served.

The design system is Tailwind 4 in `src/app/globals.css` (navy, teal accent, Source Sans, Source Serif) plus the components under `src/components/ui/`. Navigation is `src/config/navigation.ts`. The public header has no admin link.

The contact form in `src/components/forms/ContactForm.tsx` posts JSON to `NEXT_PUBLIC_CONTACT_ENDPOINT`. Validation is Zod in `src/lib/validation.ts`. The live API is API Gateway HTTP API `POST /contact`, with no authoriser.

The contact SAM template is `infra/contact-api/template.yaml`. Demo physical names are literals in that file. Production names are rendered by `scripts/render-contact-template.mjs` from `scripts/deployment-targets.mjs`. The same source template now declares the demo admin Cognito pool, admin HTTP API, and admin Lambdas, and only when `Environment` is `demo`. Production rendering removes that region. The demo deploy refuses to create a missing stack. It refuses replacement or deletion of contact resources, and it refuses any addition that is not an explicit demo admin logical ID (`scripts/assert-safe-change-set.mjs`).

Cookie consent is stored in `localStorage` under `occasionfun-cookie-consent` as `essential` or `all` (`src/components/cookies/CookieBanner.tsx`). No analytics script is loaded.

CI is `.github/workflows/ci-cd.yml` plus `amplify.yml`. The frontend build writes only `NEXT_PUBLIC_*` values (`scripts/amplify-public-env.mjs`).

### 2.2 Live contact infrastructure (existing, verified on 19 November 2026)

These resources exist. This specification does not change them.

| Environment | Resource | Identifier |
| --- | --- | --- |
| Both | Account / region | `796174527529` / `eu-west-2` |
| Both | Amplify app | `occasionfun.co.uk`, `d2oib89bmco9su` |
| Demo | Amplify branch | `demo`, auto-build off, latest successful commit `9fd725e` |
| Production | Amplify branch | `main`, auto-build on, latest successful commit `eab17c5` |
| Production | Domain | `occasionfun.co.uk` associated; `www` verified to `main`; apex not verified |
| Demo | Contact stack | `occasionfun-co-uk-contact`, `UPDATE_COMPLETE` |
| Production | Contact stack | `occasionfun-co-uk-prod-contact`, `UPDATE_COMPLETE` |
| Demo | HTTP API | `0e6zpkvbkj`, `POST /contact`, authorisation `NONE` |
| Production | HTTP API | `k20xd6a2pd`, `POST /contact`, authorisation `NONE` |
| Demo | Lambdas | `occasionfun-co-uk-contact` (30s), `occasionfun-co-uk-contact-retry` (60s), `nodejs24.x`, `arm64`, 256 MB |
| Production | Lambdas | `occasionfun-co-uk-prod-contact`, `occasionfun-co-uk-prod-contact-retry`, same runtime shape |
| Demo | Table | `occasionfun-co-uk-leads` |
| Production | Table | `occasionfun-co-uk-prod-leads` |
| Both | SMTP secret name | `occasionfun-co-uk/contact/smtp` |
| Demo | Retry rule | `occasionfun-co-uk-contact-ContactRetryFunctionRetry-GHXjmJNlS8ce`, enabled, `rate(5 minutes)` |
| Production | Retry rule | `occasionfun-co-uk-prod-contact-retry`, enabled, `rate(5 minutes)` |
| Demo | Retry permission stack | `occasionfun-co-uk-contact-retry-permission`, `REVIEW_IN_PROGRESS`, change set not executed |
| Production | Retry permission stack | `occasionfun-co-uk-prod-contact-retry-permission`, `IMPORT_COMPLETE` |

Both lead tables use partition key `idempotencyKey`, GSI `notification-due` (`notificationStatus`, `notificationDueAt`), TTL `expiresAt`, point-in-time recovery, and the AWS-managed DynamoDB key. The live audit’s approximate item counts were 4 and 4. Those counts are not a scan of customer records.

There is no OccasionFun Cognito pool, no contact alarm, no dashboard, and no CloudTrail trail. Two `spicycorner` pools exist in the same account and are out of scope. Six IAM roles named `occasionfun-prod-*`, last used in `us-east-1`, are also out of scope. They are not part of this website’s contact stacks and this design does not attach to them.

### 2.3 Proposed architecture (not built)

```text
Browser (existing Amplify static site)
  public pages + cookie banner
  /admin client screens
  chatbot widget
        |
        | HTTPS, public config only
        v
Cognito user pool (custom SRP in the browser, group admin, no hosted UI)
        |
        v
Admin HTTP API                          Chat HTTP API
  JWT authoriser + admin group claim      public session routes
  authenticated routes only               JWT routes for operators
  no public route                         active knowledge retrieval
        |                                   |
        v                                   v
New DynamoDB tables and secrets           New DynamoDB tables and snapshot bucket
        |
        | GetItem / Scan / Query only
        v
Existing leads table (unchanged)

chat-notify Lambda, separate from the Chat HTTP API
  GetSecretValue only, no secret write
        |
        v
Existing contact SMTP secret (unchanged)
```

The admin UI and the chatbot widget call different APIs. The Chat HTTP API does not read the contact SMTP secret. Only the chat-notify Lambda does, and only to send a transcript. They share a Cognito pool inside one environment. Demo tokens are rejected by the production APIs because the issuer and app client differ.

---

## 3. System architecture diagram

```mermaid
flowchart LR
  subgraph site [Existing Amplify app d2oib89bmco9su]
    pages[Public pages]
    adminUi["/admin static UI"]
    widget[Chat widget]
  end

  subgraph identity [Proposed Cognito per environment]
    pool[User pool]
    group[Group admin]
    pool --> group
  end

  subgraph adminApi [Proposed admin API]
    authz[JWT authoriser and admin group claim]
    overview[Overview]
    visitors[Visitors]
    enquiries[Enquiry reader]
    notify[Transcript delivery status]
    marketing[Marketing]
    knowledgeAdmin[Manual knowledge]
    settings[Settings and audit]
  end

  subgraph chatApi [Proposed chatbot API]
    chatPublic[Session and messages]
    chatIdle[Idle closer]
    chatNotify[Transcript sender chat-notify]
    knowledge[Active knowledge read]
    model[Model adapter]
  end

  subgraph existing [Existing contact pipeline unchanged]
    contactApi[POST /contact]
    contactLambda[Contact and retry Lambdas]
    leads[(Leads table)]
    contactSecret[Contact SMTP secret]
  end

  adminUi --> pool
  adminUi --> authz
  widget --> chatPublic
  authz --> overview
  authz --> visitors
  authz --> enquiries
  authz --> notify
  authz --> marketing
  authz --> knowledgeAdmin
  authz --> settings
  knowledgeAdmin --> knowledge
  enquiries -->|read only| leads
  contactApi --> contactLambda --> leads
  contactLambda --> contactSecret
  chatPublic --> knowledge
  chatPublic --> model
  chatNotify -->|GetSecretValue only| contactSecret
```

`chat-idle` is in the chatbot subgraph and has no arrow to the contact SMTP secret. It does not receive that permission. The Chat HTTP API nodes do not either.

---

## 4. Demo and Production resource separation

Approved: every new class of resource is duplicated, except the existing contact SMTP secret and the account-level CloudTrail trail. A demo principal cannot read a production table or pool. The shared SMTP secret is the exception in section 17. Demo and production Content Security Policies are separate.

| Concern | Demo | Production |
| --- | --- | --- |
| Website origin | `https://demo.d2oib89bmco9su.amplifyapp.com` and `https://d2oib89bmco9su.amplifyapp.com` | `https://occasionfun.co.uk` and `https://www.occasionfun.co.uk` |
| Amplify branch | `demo` | `main` |
| Cognito pool | its own pool | its own pool |
| Admin API CORS | demo origins only | production origins only |
| Chat API CORS | demo origins only | production origins only |
| DynamoDB | `occasionfun-co-uk-demo-*` | `occasionfun-co-uk-prod-*` |
| Secrets | `occasionfun-co-uk/demo/...` | `occasionfun-co-uk/prod/...` |
| Enquiry read target | existing `occasionfun-co-uk-leads` | existing `occasionfun-co-uk-prod-leads` |
| Contact SMTP secret | read by the demo chat-notify role only, never written | read by the production chat-notify role only, never written |
| Content Security Policy | demo origins only | production origins only |

The demo contact API currently allows the production website origins. That is existing behaviour and stays untouched. The new admin and chat APIs must not copy it. A browser on `https://occasionfun.co.uk` must not be a permitted origin for the demo admin or demo chat API.

Public environment variables are branch-scoped in Amplify. The demo branch receives demo pool and API identifiers. The `main` branch receives production identifiers. The build fails if a demo value contains the production API id, or a production value contains the demo API id. This extends the existing check in `scripts/amplify-public-env.mjs`. It does not change the contact endpoint rules.

Both environments still share one AWS account and one Amplify app. That is existing fact, not a new decision. Isolation inside the account is by resource name, IAM, CORS, and Cognito issuer.

---

## 5. AWS resource inventory and naming conventions

Nothing in this section has been created. Names are proposals.

Prefix: `occasionfun-co-uk-{env}-` for resources, with `{env}` equal to `demo` or `prod`. Secrets use `occasionfun-co-uk/{env}/`. Log groups use `/aws/lambda/` plus the function name.

### 5.1 Stacks

| Proposed stack | Purpose | Owns | Depends on |
| --- | --- | --- | --- |
| Demo admin resources inside `occasionfun-co-uk-contact` | Protected demo admin API and Cognito identity. Public visitor ingest is a future separate function, not a route on this API. Enquiry reader, marketing, knowledge, settings, and audit are not in this integration. | Demo Cognito pool, public app client, group `admin`, a separate admin HTTP API, and separate admin Lambdas, log groups, and execution roles. No hosted UI domain. | The existing demo contact stack. Created only when `Environment` is `demo`. They do not read the leads table or the SMTP secret. |
| `occasionfun-co-uk-prod-admin` | Not implemented. Production admin infrastructure is not part of this task. | No production pool, client, group, or admin API is rendered into `occasionfun-co-uk-prod-contact`. | Do not add these resources to the production contact stack. |
| `occasionfun-co-uk-demo-chatbot` | Demo chat, outbox, snapshots, and transcript send | No Cognito resource. No SMTP secret. | Demo pool id and app client id; existing secret `occasionfun-co-uk/contact/smtp` as a read-only ARN parameter; `SmtpTo` and `SmtpFrom` copied from the contact template and checked before deploy |
| `occasionfun-co-uk-prod-chatbot` | Production twin | No Cognito resource. No SMTP secret. | Production pool id and app client id; the same existing secret as a read-only ARN parameter; `SmtpTo` and `SmtpFrom` copied from the contact template and checked before that deploy |
| `occasionfun-account-audit` | Account CloudTrail trail and its log bucket | The trail and the bucket in section 18. Not an environment stack. | None of the contact stacks |

The demo pool, app client, and `admin` group are declared in `occasionfun-co-uk-contact` and have not been deployed. No OccasionFun user pool exists in AWS today. This template does not create a hosted UI domain. The spicycorner pools are not reused and are not imported.

| Proposed identity resource | Owning stack | Name |
| --- | --- | --- |
| Demo user pool | `occasionfun-co-uk-contact` | `occasionfun-co-uk-demo-users` |
| Demo app client | `occasionfun-co-uk-contact` | `occasionfun-co-uk-demo-admin-web` |
| Demo group | `occasionfun-co-uk-contact` | `admin` |
| Production user pool | `occasionfun-co-uk-prod-admin` | `occasionfun-co-uk-prod-users` |
| Production app client | `occasionfun-co-uk-prod-admin` | `occasionfun-co-uk-prod-admin-web` |
| Production group | `occasionfun-co-uk-prod-admin` | `admin` |

The chatbot stack receives the issuer URL and app client id as parameters. It does not declare `AWS::Cognito::UserPool`, `AWS::Cognito::UserPoolClient`, `AWS::Cognito::UserPoolDomain`, or `AWS::Cognito::UserPoolGroup`. Deleting the chatbot stack does not delete the pool. Demo and production pools have no users, clients, or groups in common.

Demo admin infrastructure shares the existing CloudFormation stack `occasionfun-co-uk-contact`. It is not a second stack. `AdminDeploymentPhase=identity` creates only the pool, client, and group, with deletion protection inactive. `AdminDeploymentPhase=api` sets deletion protection active and creates the separate admin HTTP API, Lambdas, log groups, and execution roles. `none` creates neither. The contact API and the admin API stay separate: `POST /contact` remains on `ContactHttpApi` with no authoriser, and the admin API is `AdminHttpApi` with its Lambda authoriser as the default. Admin Lambdas use `AdminAuthorizerRole` and `AdminApiRole`. They do not use the contact function roles, the leads table, or the SMTP secret. Production rendering removes every admin resource and the phase parameter, so this task does not add admin infrastructure to `occasionfun-co-uk-prod-contact`.

The change-set guard still rejects replacement or deletion of the contact resources, and it rejects additions other than the explicit demo admin logical IDs. Chatbot stacks remain separate. The enquiry reader receives the existing table name as a parameter. It does not import or rewrite the contact stack.

Demo admin resources are updated by the existing role `occasionfun-cloudformation-demo`, because they belong to `occasionfun-co-uk-contact`. Future stacks use their own execution roles. The existing role `occasionfun-cloudformation-production` can call API Gateway on every API in the region. Those future stacks must not reuse it, and this task does not use it for the demo admin resources.

### 5.2 Shared shape of a stack

Each stack contains its HTTP API, Lambdas, log groups, tables, EventBridge rules, and the Lambda invoke permissions for those new rules. New rules can own their invoke permissions because they have no retained permission from an earlier deploy. The contact exception stays in the contact stacks only.

Runtime proposal, aligned with the contact functions: `nodejs24.x`, `arm64`, 256 MB, no VPC. Timeouts are per function in section 8. Log retention proposal: 30 days, matching the contact log groups.

---

## 6. Cognito authentication and authorisation flow

### 6.1 Approved rules

- One user pool per environment.
- Exactly one group, named `admin`.
- No Super Admin, Marketing Admin, or other group.
- Self-service registration stays enabled.
- Email verification is required before sign-in.
- Registration and email verification do not grant dashboard access.
- An authorised operator adds an approved user to `admin` in the AWS Cognito console.
- The same operator removes a user from `admin` in the AWS Cognito console.
- This release does not build grant or revoke controls, a user-admin screen, an access table, a membership reconciler, or a Lambda that changes group membership.
- Protected admin APIs accept a Cognito access token only when `cognito:groups` contains `admin`.
- The backend validates the JWT. The static page is not the security boundary.
- Removing a user from the group does not invalidate an access token that was already issued. That token keeps working until it expires. This limitation is accepted. This design does not add a revocation list to close that gap.

### 6.2 Proposed pool configuration

| Setting | Proposal |
| --- | --- |
| Pool name | The demo pool is a resource in `occasionfun-co-uk-contact`, named `occasionfun-co-uk-demo-users`. The production pool is not created by this task. |
| Group | `admin` only, created in the same admin stack as the pool |
| Username | email |
| Self-service sign-up | enabled |
| Email verification | required before sign-in |
| App client | public client, `GenerateSecret: false` |
| Hosted UI | none. No user-pool domain, no managed-login version, no callback or logout URL |
| OAuth | `AllowedOAuthFlowsUserPoolClient: false`. No authorisation-code flow and no PKCE |
| Explicit auth flows | `ALLOW_USER_SRP_AUTH` only. No password API, custom auth, or refresh-token API flow |
| MFA | `ON`, software token only |
| Access token lifetime | 15 minutes |
| ID token lifetime | 15 minutes |
| Refresh token lifetime | 12 hours, rotation on, grace period 0 seconds |
| Refresh API | `GetTokensFromRefreshToken`, not `REFRESH_TOKEN_AUTH` |
| Password policy | minimum 12 characters, upper case, lower case, numbers, and symbols |
| Deletion protection | `ACTIVE` |
| Region | `eu-west-2` only |
| Triggers | none. No post-confirmation trigger adds a group. |

Proposed pool names are not existing pools. The spicycorner pools stay unused.

The public site header does not link to `/admin` or to registration. A verified user who is not in `admin` can complete the custom sign-in and then receives `403` from every protected route. The screen says the account is not approved. The screen does not offer a way to join `admin`. The page guard is navigation only. It does not replace the API authoriser.

### 6.3 Sign-in flow

The browser signs in with the Amazon Cognito SRP API through `aws-amplify@6.22.2` (`@aws-amplify/auth@6.21.2`). Authentication calls are imported from `aws-amplify/auth`. There is no Cognito hosted page.

```mermaid
sequenceDiagram
  participant Browser
  participant Cognito
  participant Api as Admin API

  Browser->>Cognito: USER_SRP_AUTH
  Cognito-->>Browser: PASSWORD_VERIFIER
  Browser->>Cognito: password verifier
  alt authenticator already enrolled
    Cognito-->>Browser: SOFTWARE_TOKEN_MFA
    Browser->>Cognito: TOTP code
  else first sign-in
    Cognito-->>Browser: MFA_SETUP
    Browser->>Cognito: AssociateSoftwareToken
    Cognito-->>Browser: shared secret
    Browser->>Cognito: VerifySoftwareToken
  end
  Cognito-->>Browser: access, ID, and refresh tokens
  Browser->>Api: Bearer access token
  Api->>Api: JWT authoriser checks signature, issuer, client, token use, expiry, and cognito:groups
  alt cognito:groups contains admin
    Api-->>Browser: module data
  else verified user without the admin claim
    Api-->>Browser: 403
  end
```

`InitiateAuth` uses `USER_SRP_AUTH`. Cognito answers with `PASSWORD_VERIFIER`. The password does not travel as a plaintext `USER_PASSWORD_AUTH` parameter. After the verifier, Cognito returns `SOFTWARE_TOKEN_MFA` for an enrolled authenticator, or `MFA_SETUP` the first time. First-time setup calls `AssociateSoftwareToken` with the sign-in session, shows the authenticator URI and the manual shared secret, then `VerifySoftwareToken` through Amplify `confirmSignIn`. Amplify surfaces those steps as `CONFIRM_SIGN_IN_WITH_TOTP_CODE` and `CONTINUE_SIGN_IN_WITH_TOTP_SETUP`.

Password recovery uses `ForgotPassword` and `ConfirmForgotPassword` (`resetPassword` and `confirmResetPassword`). It does not require `ALLOW_USER_PASSWORD_AUTH`. Sign-out calls `signOut` with `global: true`. Section 6.3.3 records that a resolved call is not proof that other devices were revoked. The pages do not reveal whether an email address exists.

The pool id and client id are public. The browser never receives a client secret, an SMTP password, a model key, or a marketing token. Pages do not log passwords, TOTP secrets, access tokens, ID tokens, or refresh tokens.

`NEXT_PUBLIC` values per branch:

- `NEXT_PUBLIC_COGNITO_REGION`
- `NEXT_PUBLIC_COGNITO_POOL_ID`
- `NEXT_PUBLIC_COGNITO_CLIENT_ID`
- `NEXT_PUBLIC_ADMIN_API_BASE`
- `NEXT_PUBLIC_CHAT_API_BASE`

There is no `NEXT_PUBLIC_COGNITO_DOMAIN`, because there is no hosted UI domain. If the pool id or client id is empty, the admin screens show a configuration message and do not call Cognito. If `NEXT_PUBLIC_ADMIN_API_BASE` is empty, `/admin` renders a configuration message and does not call an API. The same pattern already exists for the contact form when its endpoint is missing.

### 6.3.1 Tokens, rotation, and concurrency

Amplify stores the access token, ID token, and refresh token as one bundle in its Cognito token store. The installed `@aws-amplify/auth@6.21.2` refresher calls `GetTokensFromRefreshToken` and is wrapped in a single in-flight promise (`deDupeAsyncFunction` around `refreshAuthTokens`). The token orchestrator writes the replacement refresh token immediately after that call succeeds. A definitive authentication failure, including `RefreshTokenReuseException` and `NotAuthorizedException`, clears the stored tokens and does not retry.

The application points that same Amplify store at `sessionStorage`. It does not keep a second token store. Splitting the access token into a separate memory store would race Amplify’s writer, so the whole bundle stays in Amplify’s store for the browser tab. `sessionStorage` is readable by script in the page. A static export cannot set an `httpOnly` cookie.

The admin session helper also shares one in-flight `fetchAuthSession` promise. That promise is in memory for the current document. Amplify's single-flight refresh and this application lock both serialise refresh calls within one browser document. Neither mechanism coordinates a duplicated browser tab.

A definitive authentication failure, including `RefreshTokenReuseException` and `NotAuthorizedException`, marks that tab signed out. Later reads in that tab do not call Cognito again, so a render loop cannot rotate or retry the same refresh token. A transient failure, such as a network or throttling error, does not set that block. The next explicit read can try again. The rotation grace period is 0 seconds. Cognito invalidates the submitted refresh token as soon as one rotation succeeds.

Duplicating a Chrome or Edge tab can copy that tab's `sessionStorage` at the moment of duplication. The two tabs then have independent `sessionStorage` areas. A `storage` event does not carry later writes from one of those areas to the other. After the copied access token expires, both tabs may call `GetTokensFromRefreshToken` with the same refresh token. One refresh can succeed and keep the replacement refresh token. The other receives `RefreshTokenReuseException`. The losing tab must sign in again. The first tab may remain authenticated with its replacement refresh token.

Accepted limitation: the current `sessionStorage` design does not guarantee that duplicated tabs remain authenticated independently after access-token expiry.

The following are intentionally not implemented. Sharing a refresh token by any of these means would broaden access to that credential beyond the individual Admin tab:

- Refresh-token sharing through `BroadcastChannel`.
- Refresh-token sharing through `localStorage`.
- `SharedWorker` token coordination.
- A backend session service.
- Increasing Cognito's refresh-token grace period.
- Cross-tab token synchronisation.

Web Locks are not an implemented solution. A lock can queue work across tabs, but it cannot provide the replacement refresh token to another tab under this isolated `sessionStorage` design.

### 6.3.2 What the browser may decide

The route guard reads `cognito:groups` from the access-token payload only to choose a screen. A missing `admin` claim shows the not-approved screen and does not call an admin API. That check is not authorisation. The API authoriser remains the boundary, as section 6.4 describes. An already-issued access token stays valid for up to 15 minutes after the group is removed. That limitation is accepted and is unchanged.

### 6.3.3 Sign-out

Sign-out calls Amplify `signOut({ global: true })`. Amplify asks Cognito to run `GlobalSignOut`, then clears the tokens stored for the current tab. A failed `GlobalSignOut` is caught inside Amplify. The JavaScript promise can still resolve, and the local tokens are still removed. A resolved Amplify sign-out promise is not evidence that Cognito revoked sessions on other devices.

Local sign-out is guaranteed by the application. Remote session revocation must not be claimed as guaranteed. Other devices may remain signed in. Access tokens already issued on those devices may remain usable until they expire. This design does not add a second, direct Cognito `GlobalSignOut` call. After sign-out, the screen says: "You are signed out on this device. Other devices may remain signed in."

### 6.4 What a protected Lambda checks

The admin HTTP API uses a Lambda authoriser, not API Gateway’s built-in JWT authoriser. The built-in authoriser matches the `aud` claim. A Cognito access token carries `client_id` and has no `aud`, and that built-in authoriser cannot require `token_use=access`. The Lambda authoriser verifies the bearer token with `aws-jwt-verify` and the user pool’s JWKS.

It checks the signature, the issuer for this environment’s pool, `client_id`, `token_use=access`, `exp`, and that `cognito:groups` contains `admin`. There is no access-table read. There is no `AdminListGroupsForUser` call on the request path. A live lookup would be a different revocation design, and this release does not add one.

A missing, malformed, expired, wrongly signed, wrong-issuer, wrong-client, or non-access token is an authoriser failure and receives `401`. A token that passes those checks without `admin` in `cognito:groups` receives `403`. A production token presented to the demo API fails the authoriser because the issuer and client id differ. The route Lambda does not verify the JWT again. It runs only after the authoriser allows the token, and it returns `401` when that authoriser context is missing. This authoriser is the HTTP API’s default authoriser, so a new route inherits it. The API does not define a public Lambda route. CORS preflight is not a data route.

### 6.5 Removal and the accepted delay

An operator removes the user from `admin` in the Cognito console for that environment’s pool. The application does not call `AdminRemoveUserFromGroup` or `AdminUserGlobalSignOut`.

Cognito puts `cognito:groups` on an access token when it mints that token. An access token that already contains `admin` remains valid until its `exp`, which is 15 minutes after it was issued. Refresh-token rotation does not shorten that token. When the client later uses the refresh token, Cognito mints a new access token. This design relies on Cognito omitting `admin` from that new token after the console removal. It does not keep its own record of the removal.

Consequence: a person removed in the console can keep calling protected APIs until the current access token expires. After expiry, a new access token without `admin` receives `403`. Stolen refresh tokens still last up to 12 hours, but a refresh after removal is not itself admin access unless the new access token contains `admin`.

There is no website route that adds or removes the group. A registered user cannot approve themselves.

### 6.6 Initial admin bootstrap

The admin stack creates the pool, the public app client, and an empty `admin` group. It does not create a hosted UI domain, a user, or a membership row. There is no membership table.

Demo and production are bootstrapped separately. A demo user is not copied into the production pool.

The first admin is an authorised console action, not a public registration side effect:

1. The operator uses self-service registration through Cognito `SignUp` on the custom page, or creates the user in the Cognito console. Email verification must be complete before sign-in. This authentication slice does not add a registration screen.
2. In the Cognito console, the operator adds that user to the single group `admin`. No other group is created.
3. The operator signs in through that environment’s custom SRP pages, completes software-token MFA, and calls `GET /settings`. The expected result is `200`.
4. A second verified user who was not added to `admin` signs in and calls `GET /settings`. The expected result is `403`.

Registration, email verification, and possession of a valid token do not write an access record and do not add the group. The website has no route that could do either.

### 6.7 What was removed

The earlier access table, `memberSince` comparison, `revokedAt`, directory-sync reconciler, grant and revoke Lambdas, and immediate denial of an already-issued token are not part of this release. Sections 9, 16, 19, 20, 21, 22, and 23 do not depend on them.

---

## 7. API endpoint catalogue

Two HTTP APIs per environment. Stage `$default`. CORS is listed in section 4. Throttle proposal: admin API burst 20 and rate 10; public chat and analytics routes burst 10 and rate 2 per route, with a per-IP limit inside the Lambda. These throttles are new. They do not change the contact API’s burst 10 and rate 5. This release does not add a WAF.

Authentication values:

- `public` — no Cognito token. A specific abuse control is stated on the row.
- `session` — chatbot session secret for that session id.
- `admin` — JWT authoriser plus the `admin` group claim in section 6.4.

### 7.1 Admin API

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `GET /health` | admin | Foundation status. Returns success only after the authoriser accepts an access token whose `cognito:groups` claim contains `admin`. No business data. |
| `GET /overview` | admin | Counts for enquiries, visitors, open chats, and failed transcript deliveries. |
| `GET /visitors` | admin | Paginated visitors for a day. |
| `GET /visitors/{visitorId}/activity` | admin | Page events for one visitor. |
| `GET /enquiries` | admin | Paginated read of the existing leads table. |
| `GET /enquiries/{idempotencyKey}` | admin | One existing lead by its real key. |
| `GET /conversations` | admin | Paginated chatbot conversations. |
| `GET /conversations/{conversationId}` | admin | Transcript and closure history. |
| `GET /notifications/deliveries` | admin | Closure-email status. Does not return SMTP credentials or edit the contact recipient list. |
| `GET /marketing/campaigns` | admin | List campaign drafts and send state. |
| `POST /marketing/campaigns` | admin | Create a campaign in `draft`. |
| `POST /marketing/campaigns/{campaignId}/cancel` | admin | Move `draft` or `sending` to `cancelled`. Does not recall a recipient the provider already accepted. |
| `POST /marketing/campaigns/{campaignId}/schedule` | admin | Freeze a recipient snapshot and move the campaign from `draft` to `sending`. Refuses unless the provider is configured and verified. |
| `GET /marketing/campaigns/{campaignId}/recipients` | admin | Per-recipient send status for that campaign. |
| `GET /marketing/suppressions` | admin | Unsubscribe, bounce, and complaint list. |
| `PUT /marketing/provider` | admin | Store marketing-provider credentials in Secrets Manager. The response says only whether a secret is stored and the provider name. It does not return the credential. |
| `POST /marketing/provider/verify` | admin | Run the adapter’s non-sending verification. Refuses while the provider contract is unconfirmed. |
| `GET /knowledge/entries` | admin | Manually entered FAQs, company information, and services, with status. |
| `POST /knowledge/entries` | admin | Create a draft text entry. No file upload. |
| `POST /knowledge/entries/{entryId}/approve` | admin | Human approval of that text. Does not make it retrievable. |
| `POST /knowledge/entries/{entryId}/activate` | admin | Make an approved entry retrievable. |
| `POST /knowledge/entries/{entryId}/retire` | admin | Remove an entry from retrieval. |
| `POST /privacy/deletion-requests` | admin | The only deletion route. Admin token required. Records the deletion-request row and an audit event, then applies section 15.1. Chat, analytics, and marketing are the accepted categories. Contact leads are rejected. There is no public deletion route and no session-only route. |
| `GET /privacy/deletion-requests` | admin | Deletion audit history without message bodies. |
| `GET /audit` | admin | Admin audit events. |
| `GET /settings` | admin | Non-secret description: region, pool id, which adapters are configured, and a statement that group membership is changed in the Cognito console. |

No route on this API writes to the leads table, changes group membership, or reads `occasionfun-co-uk/contact/smtp`. There is no grant route and no revoke route. The default authoriser applies to every route, so this API has no public route.

`POST /analytics/collect` is not a route on this API. It belongs to the future separate function `occasionfun-co-uk-{env}-analytics-ingest` and to that function’s own API. `POST /marketing/unsubscribe` and `POST /marketing/unsubscribe/one-click` belong to a future separate public function, not to `occasionfun-co-uk-{env}-admin-api`. `POST /marketing/webhooks/{provider}` is also deferred to a future separate function that checks the provider signature. None of those functions is in the current demo template.

### 7.2 Chatbot API

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `POST /sessions` | public | Create a session and a conversation in `awaiting_identity`. Returns a session secret once. |
| `POST /sessions/{sessionId}/identity` | session | Store email, phone, and optional name. Moves the conversation to `active` when validation passes. |
| `GET /sessions/{sessionId}` | session | Resume history for 30 days. |
| `POST /sessions/{sessionId}/messages` | session | Store a visitor message, reset the idle deadline, and return the assistant reply. |
| `POST /sessions/{sessionId}/end` | session | Manual close. Persists the outbox row in the same transaction as the state change. Does not send email inline. |

The chatbot HTTP API has no `/knowledge` route and no upload route. Knowledge create, approve, activate, and retire exist only on the admin API. The chat Lambda may read entries whose status is `active`. It has no permission to change that status.

Public chat routes accept `content-type` and `x-chat-session`. They do not accept the contact payload and they do not call the contact Lambda.

---

## 8. Lambda function responsibilities

Proposed functions. Permissions are the maximum set, scoped to that environment’s ARNs.

| Function | Stack | Timeout | Purpose | Permissions | Depends on |
| --- | --- | --- | --- | --- | --- |
| `occasionfun-co-uk-{env}-admin-authorizer` | admin | 5s | Verify the Cognito access token and the `admin` group claim once for every protected route. | Log writes on its own log group only. No DynamoDB, secret, or Cognito admin API. JWKS is fetched over HTTPS and is not an IAM action. | This stack’s user pool id and app client id |
| `occasionfun-co-uk-{env}-admin-api` | admin | 15s | Authenticated admin routes except enquiry scan. No group management. Sends marketing only after verify succeeds. | DynamoDB read/write on audit, knowledge, deletion, and marketing tables; `CreateSecret`, `PutSecretValue`, `DescribeSecret`, and `GetSecretValue` on that environment’s marketing secret only; no contact secret; no Cognito admin API | Cognito authoriser from this stack; marketing secret |
| `occasionfun-co-uk-{env}-enquiry-reader` | admin | 20s | Enquiry list and detail | `dynamodb:Scan` and `GetItem` on the existing leads table; `dynamodb:Query` on its `notification-due` index; no write; no secret | Existing leads table |
| `occasionfun-co-uk-{env}-analytics-ingest` | admin | 5s | Public consented events | `dynamodb:PutItem` on the visitors and page-view tables; `secretsmanager:GetSecretValue` on `occasionfun-co-uk/{env}/analytics/origin-verify` only; no write to that secret; no contact secret | Those tables and that origin-verify secret |
| `occasionfun-co-uk-{env}-chat-api` | chatbot | 30s | Session, identity, messages, manual end, resume. Manual end writes the outbox in the same transaction as the state change. | Read/write chat tables; read knowledge entries with status `active` only; read model secret when configured | Chat tables, knowledge table, model secret |
| `occasionfun-co-uk-{env}-chat-idle` | chatbot | 60s | Close due conversations with the same transaction the manual path uses, then build any snapshot that is still `recorded` | Transaction on conversation plus outbox; write snapshot objects; no SMTP | EventBridge `rate(1 minute)`, chat tables, snapshot bucket |
| `occasionfun-co-uk-{env}-chat-notify` | chatbot | 30s | Send a snapshot that is already `snapshot_ready`, then retry SMTP failures | Update closure rows; `secretsmanager:GetSecretValue` on `occasionfun-co-uk/contact/smtp` only; read snapshot object; no secret write; no invoke of the contact Lambdas | EventBridge `rate(5 minutes)`, existing SMTP secret |

The enquiry reader is a separate function so the public analytics function and the general admin function cannot scan leads. The chat notify function is the only new function that can read the contact SMTP secret. It cannot modify that secret. There is no knowledge Lambda and no upload bucket in this release.

The first deploy of `occasionfun-co-uk-{env}-admin-api` grants only log writes on its own log group. `GET /health` is its first route. The wider permissions in the table are added with the resources they name, not before those resources exist. Public analytics collection and public unsubscribe are not added to that function. They remain future separate functions, as section 7.1 records.

Overview counts for enquiries call the enquiry reader. They do not add a counter item to the leads table.

---

## 9. DynamoDB table designs

Billing proposal: on demand. Encryption: AWS-managed DynamoDB key, matching the leads tables. Point-in-time recovery: on. TTL attribute: `expiresAt`, where a TTL is listed. TTL deletion is asynchronous, as it already is on the leads tables.

### 9.1 Admin stack

**`occasionfun-co-uk-{env}-admin-audit`**

- Partition key `day` (S, `YYYY-MM-DD`).
- Sort key `occurredAtEventId` (S, ISO time plus an id).
- GSI `actor-history`: partition `actorSub`, sort `occurredAtEventId`.
- Attributes: `action`, `resourceType`, `resourceId`, `result`. No enquiry body, chat body, or secret.
- TTL: 400 days. This period was not part of the 90-day decision and is unchanged.
- Purpose: settings and audit history. It does not record group-membership changes, because the application does not make them.

**`occasionfun-co-uk-{env}-deletion-requests`**

- Partition key `requestId`.
- Attributes: `requestedBy` (the person named in the request), `actorSub` (the admin who recorded it), `requestedAt`, `categories`, `outcome`, `completedAt`.
- GSI `by-day`: partition `day`, sort `requestedAt`.
- No message body, no SMTP credential, and no contact-lead key.
- No TTL. The row is kept because it is the audit of the request. It is not a copy of the deleted chat. Aligning it later with the 400-day audit proposal is unresolved; this revision does not shorten it.
- Purpose: section 15.1.

**`occasionfun-co-uk-{env}-visitors`**

- Partition key `visitorId` (S), a random UUID created in the browser after consent.
- Attributes: `firstSeenAt`, `lastSeenAt`, `landingPath`, `browserFamily`, `deviceClass`, `language`.
- GSI `by-day`: partition `day`, sort `lastSeenAtVisitorId`.
- TTL: 90 days from `lastSeenAt`.
- Purpose: visitor list. No fingerprint hash, no raw IP, and no email.

**`occasionfun-co-uk-{env}-page-views`**

- Partition key `visitorId`.
- Sort key `occurredAtEventId`.
- GSI `by-day`: partition `day`, sort `occurredAtVisitorId`.
- Attributes: `path`, `referrer`, `utmSource`, `utmMedium`, `utmCampaign`, `utmTerm`, `utmContent`, `browserFamily`, `deviceClass`, `country`.
- `country` is a two-letter code taken only from a trusted CloudFront header, as in section 15. It is omitted when that header is not trusted. City, coordinates, and IP are not attributes.
- TTL: 90 days.

**`occasionfun-co-uk-{env}-campaigns`**

- Partition key `campaignId`.
- Attributes: `name`, `status` (`draft`, `sending`, `sent`, `partial`, `failed`, `cancelled`), `subject`, `bodyRef`, `audienceRule`, `providerCampaignId`, `createdAt`.
- There is no `scheduled` status. `POST /marketing/campaigns/{campaignId}/schedule` is the action that moves `draft` to `sending`.
- Recipient rows use a different set: `pending`, `sending`, `sent`, `skipped`, `failed`. Those values are not campaign statuses.
- GSI `by-status`: partition `status`, sort `createdAt`.
- No TTL while the campaign is an operator record. Pending if drafts should expire.

**`occasionfun-co-uk-{env}-marketing-consent`**

- Partition key `email`.
- Sort key `purpose` (S). Initial purpose value: `marketing`.
- Attributes: `status` (`granted`, `withdrawn`), `source`, `updatedAt`, `tokenHash` for the unsubscribe confirmation. The raw token is not stored.
- No TTL. A withdrawal is kept so a later campaign can honour it. An approved deletion request is the exception in section 15.1.

**`occasionfun-co-uk-{env}-suppressions`**

- Partition key `email`.
- Attributes: `reason` (`unsubscribe`, `bounce`, `complaint`), `updatedAt`, `providerEventId`.
- No TTL. Unsubscribe, bounce, and complaint rows stay so a later campaign can skip that address.
- An approved deletion request removes this row as well. Section 15.1 records the legal-review flag. This design does not secretly keep the row.

**`occasionfun-co-uk-{env}-campaign-recipients`**

- Partition key `campaignId`.
- Sort key `email` (normalised lowercase).
- Attributes: `sendStatus` (`pending`, `sending`, `sent`, `skipped`, `failed`), `attempts`, `providerRequestId`, `skipReason`.
- GSI `by-email`: partition `email`, sort `campaignId`. Deletion uses this index. Campaign sends still query by `campaignId`.
- Purpose: one logical send per campaign and email. Written when a campaign is frozen. Not a vendor-specific table.

### 9.2 Chatbot stack

**`occasionfun-co-uk-{env}-chat-sessions`**

- Partition key `sessionId`.
- Attributes: `secretHash`, `previousSecretHash`, `previousSecretExpiresAt`, `conversationId`, `visitorId`, `createdAt`, `lastSeenAt`, `expiresAt`. The raw secret is never stored.
- GSI `by-conversation`: partition `conversationId`.
- TTL: `expiresAt`, set to 30 days after the last successful session use. Each resume refreshes `expiresAt`.
- Purpose: bind a browser to one conversation. The raw secret is not stored.

**`occasionfun-co-uk-{env}-chat-conversations`**

- Partition key `conversationId`.
- Attributes: `state`, `generation`, `email`, `phone`, `name`, `openedAt`, `lastMessageAt`, `idleDeadline`, `closureSequence`, `sessionId`. `generation` starts at 1 when identity is accepted and increases by 1 on each reopen.
- GSI `by-state-deadline`: partition `state`, sort `idleDeadline`. The idle worker queries `state=active` and `idleDeadline <= now`.
- GSI `by-opened`: partition `openedDay`, sort `openedAt`. Supports the admin list.
- GSI `by-email`: partition `email`, sort `openedAt`. Deletion uses this index. It is not an index on the leads table.
- TTL: 90 days on `expiresAt` from `openedAt`. This is the conversation retention. It is separate from the 30-day session recovery TTL on `chat-sessions`. A session can expire after 30 days of no use while the conversation remains until the 90-day TTL, so an admin can still read it. After 90 days the conversation, its messages, and its closures expire. DynamoDB TTL deletion is asynchronous.

**`occasionfun-co-uk-{env}-chat-messages`**

- Partition key `conversationId`.
- Sort key `sentAtMessageId`.
- Attributes: `role` (`visitor`, `assistant`, `system`), `kind` (`message`, `identity`, `closed`, `reopened`), `generation`, `clientMessageId`, `text`, `passageIds`, `modelId`.
- TTL: the same 90-day `expiresAt` as the parent conversation.
- Purpose: ordered history. Lifecycle rows live here too so the transcript is one query.

**`occasionfun-co-uk-{env}-chat-closures`**

- Partition key `closureId` (`conversationId#sequence`). One item is one logical notification.
- Attributes: `conversationId`, `sequence`, `generation`, `reason` (`manual` or `idle`), `stage` (`recorded`, `snapshot_ready`), `notificationStatus` (`blocked`, `pending`, `sending`, `sent`, `failed`, `cancelled`), `attempts`, `notificationDueAt`, `snapshotKey`, `snapshotChecksum`, `claimVersion` (number), `claimToken` (string, present only while `sending`).
- `blocked` means the outbox row exists and email must not be attempted until `stage` is `snapshot_ready`.
- GSI `notification-due`: partition key `notificationStatus`, sort key `notificationDueAt`. Each Query uses one partition value. A query for `pending` does not return `sending` rows, and the reverse is also true.
- GSI `by-stage`: partition key `stage`, sort key `notificationDueAt`. The snapshot worker queries partition `recorded` only.
- GSI `by-conversation`: partition key `conversationId`, sort key `sequence`. Deletion uses this index.
- While `notificationStatus` is `pending`, `notificationDueAt` is the earliest send time. While it is `sending`, `notificationDueAt` is the lease expiry. While it is `failed`, `sent`, or `cancelled`, `notificationDueAt` is the time of that outcome.
- TTL: the same 90-day `expiresAt` as the parent conversation. A deletion request may remove the row earlier. The snapshot object uses the same 90-day expiry.

**`occasionfun-co-uk-{env}-knowledge-entries`**

- Partition key `entryId`.
- Attributes: `title`, `sourceType` (`faq`, `company`, or `services`), `status` (`draft`, `approved`, `active`, or `retired`), `body`, `approvedBy`, `approvedAt`, `activatedAt`, `updatedAt`.
- GSI `by-status`: partition `status`, sort `updatedAt`. The retriever queries `status=active` only.
- No file key, checksum, scanner result, or upload bucket.
- No TTL. Retirement is a status, not a silent expiry.

There is no knowledge-chunks table and no knowledge bucket in this release. An active entry is one retrievable passage.

### 9.3 Existing tables

`occasionfun-co-uk-leads` and `occasionfun-co-uk-prod-leads` keep their current keys, index, TTL, and encryption. No new attribute is required for the reader. `leadId` remains a non-key attribute. Detail reads use `idempotencyKey`.

---

## 10. Existing contact enquiry read-only integration

Approved constraint: do not modify the contact Lambdas, the contact APIs, the lead tables or their schemas, the SMTP secret, the recipient list, the retry Lambdas, or the EventBridge retry rules.

### 10.1 Why a normal date query is unavailable

The partition key is `idempotencyKey`, the SHA-256 of the UTC day plus the submitted fields (`infra/contact-api/src/process-enquiry.ts`). `leadId` is a UUID and is not a key. The only index is `notification-due`, whose sort key `notificationDueAt` is rewritten when a send is claimed or deferred. `GetItem` works only when the caller already has `idempotencyKey`. `Query` cannot return “newest enquiries” in submission order. `Scan` is the only complete read that does not change the table.

The contact function’s role does not include `Scan` or `Query`. The new reader role does. Adding `Scan` to the contact function is rejected by this design.

Enabling DynamoDB Streams on the leads table would also be a modification. This design does not enable streams and does not copy enquiries into a new table.

### 10.2 Listing strategy

`GET /enquiries` is served by the enquiry reader. The contact table is not modified. The 2,000-item cap stays. The live audit saw about four items in each table, so the cap is a safety bound rather than an expected size. A human contact form with a 365-day TTL should remain under it. If it does not, the response says so, and a later index needs its own approval.

Unfiltered list:

1. Scan with `Limit` 100 on each Scan request. That limit is the internal page, not the API page. Follow `LastEvaluatedKey` until the table ends or 2,000 items have been accumulated, whichever comes first.
2. Do not use `FilterExpression` on this path. DynamoDB applies `Limit` before a filter, which would return short or empty API pages.
3. Sort the accumulated items by `createdAt` descending, then by `idempotencyKey` ascending.
4. The API page size defaults to 25 and is at most 50. A larger `pageSize` is `400`.
5. Walk the sorted list until the cursor, then return the next page. The cursor is base64url JSON `{ "v": 1, "createdAt", "idempotencyKey" }` of the last item returned. The next request scans and sorts again, then skips every item that sorts at or before that cursor.
6. Stop adding items to the JSON body at 1,000,000 bytes. If the page is cut for that reason, set `pageTruncatedBySize: true` and still return a cursor for the last item that fitted.
7. If the scan stops at 2,000 items while `LastEvaluatedKey` is still present, set `truncated: true`.

The admin UI shows a visible banner when `truncated` is true: “This list stopped at 2,000 enquiries and is incomplete.” It shows a separate visible note when `pageTruncatedBySize` is true. A flag that exists only in JSON is not enough.

Status filter (`pending`, `sending`, `sent`, or `failed`):

1. Query GSI `notification-due` with that `notificationStatus`.
2. Page with the index `LastEvaluatedKey`. Each query uses `Limit` 50, matching the maximum API page.
3. The UI states that the order is `notificationDueAt`, the notification schedule, not the time the form was submitted.
4. This path does not use the 2,000-item sort buffer. It can still be long. The response includes the index cursor and does not claim chronological order.

Detail:

1. `GetItem` on `idempotencyKey` taken from the list response.
2. Return the stored fields. Do not log them.

The reader never calls `PutItem`, `UpdateItem`, or `DeleteItem`. A missing key returns 404. TTL can remove a row after `expiresAt`, and that deletion can lag. The UI treats a 404 as “no longer available”.

### 10.3 Concurrent writes, duplicates, and gaps

Each API request scans again. It is not a frozen snapshot of the previous page.

`createdAt` and `idempotencyKey` do not change after insert, so an item that was already returned does not move to a later sort position. The cursor skip is strict: an item is skipped when its `createdAt` is newer than the cursor, or when `createdAt` is equal and `idempotencyKey` is less than or equal to the cursor key under the ascending tie-break. The cursor item itself is not repeated.

A new enquiry that sorts after the cursor can appear on the next page. A new enquiry that sorts before the cursor belongs on an earlier page. It is missing from later pages until the operator reloads from the start. The UI says that new enquiries during paging appear on refresh, and it offers that refresh.

Duplicates across pages are avoided by the strict cursor. Duplicates inside one response are avoided because the sort key is unique. The same enquiry can appear twice only if the operator refreshes and the new scan includes it on page 1 after they already saw it, which is a new query rather than a continuation.

Items removed by TTL between page 1 and page 2 disappear. If the cursor item itself has expired, the skip still works from the cursor values, and later items are returned. Nothing is synthesised to fill the gap.

### 10.4 Performance and a future index

Each unfiltered page reads the whole table up to the cap. At a few dozen enquiries the cost is small on on-demand capacity. At the cap, one page reads 2,000 items. The route requires an admin token and uses the admin API throttle.

Enquiry bodies are personal data. The reader does not cache them across invocations, and the browser does not write them to `localStorage`.

A future `createdAt` index would remove the full sort and the cap. Adding it changes `occasionfun-co-uk-leads` or `occasionfun-co-uk-prod-leads` and therefore the contact stack. That change is not part of this release. It needs a separate approval, a reviewed change set, and a decision to relax the demo guard that currently rejects table additions. Until that approval, the reader keeps scanning.

---

## 11. Chatbot conversation lifecycle and state transitions

### 11.1 Identity before chat

`POST /sessions` creates `sessionId` and the session secret on the server. The client cannot supply either value. The secret is returned once. Section 11.6 describes where the browser keeps it and the trade-off that choice makes. The server stores only a SHA-256 hash.

`POST /sessions/{sessionId}/identity` accepts:

| Field | Rule |
| --- | --- |
| Email | Required, trimmed, valid email, maximum 200 characters. |
| Phone | Required. Accept UK national numbers and `+` international numbers. Store E.164. Reject fewer than 10 digits and more than 15 digits after normalisation. |
| Name | Optional, trimmed, 1 to 120 characters when present. |

Validation failure does not change state and does not call a model. The widget cannot send a chat message while the state is `awaiting_identity`.

The chat session is functional storage. It is independent of analytics consent. Refusing analytics cookies does not block the chat. The chat does not read the analytics visitor id unless consent is `all`, and even then it does not need to.

### 11.2 States

```mermaid
stateDiagram-v2
  [*] --> awaiting_identity: session created
  awaiting_identity --> active: valid email and phone
  active --> closed: manual end or idle deadline
  closed --> active: same session resumes within 30 days
  closed --> [*]: session TTL after 30 days of no use
```

`active` means identity is stored and messages may be accepted. `closed` means the close transaction has committed. The snapshot may still be incomplete. Email is a later step. Callers treat `closed` as “no new messages”, not as “the transcript has already been sent”.

### 11.3 Concurrency rules

Every visitor message, assistant message, manual close, and idle close that changes the conversation uses a DynamoDB transaction on the conversation item. A message row is written only inside that same transaction. Two transactions that update the same conversation item cannot both commit.

Visitor message, for a known `generation` and a client `messageId`:

```text
TransactWriteItems
  Update conversation
    Condition: state = active AND generation = :generation
    SET lastMessageAt = :now, idleDeadline = :now plus 5 minutes
  Put message
    Condition: attribute_not_exists(conversationId)
    Item: role = visitor, generation, clientMessageId, sentAt
```

The sort key is `sentAt#clientMessageId`. A retry of the same `messageId` uses a condition that the existing row’s `clientMessageId` matches, and it does not insert a second row.

Assistant message, only after the visitor transaction has committed, and only for that same `generation`:

```text
TransactWriteItems
  Update conversation
    Condition: state = active AND generation = :generation
    SET lastMessageAt = :now, idleDeadline = :now plus 5 minutes
  Put message
    Condition: attribute_not_exists(conversationId)
    Item: role = assistant, generation, inReplyTo = clientMessageId
```

If closure has already committed, this transaction cancels. The assistant text is discarded. It is not stored and it is not shown. The model call is not started unless the visitor transaction committed. If the model call is in flight when closure wins, its later write still fails the condition.

Manual close and idle close use one shared transaction. Idle close adds the deadline check. Manual close does not.

```text
TransactWriteItems
  Update conversation
    Condition:
      state = active
      AND generation = :generation
      AND closureSequence = :sequence
      AND (manual OR idleDeadline = :observedDeadline)
    SET state = closed, closureSequence = :sequence + 1, closedAt = :now
  Put closure
    Condition: attribute_not_exists(closureId)
    closureId = conversationId#(:sequence + 1)
    stage = recorded
    notificationStatus = blocked
```

Consequences:

| Race | Result |
| --- | --- |
| Message transaction commits, then close commits | The message is in the table before the close. The later snapshot query includes it. |
| Close commits first | The message transaction is cancelled. The API returns `409`. The message is not stored, so it cannot appear in the snapshot. |
| Assistant write after close | Cancelled. No assistant row is added after the winning close. |
| Manual close and idle close together | Both use `closureSequence` and `attribute_not_exists(closureId)`. One transaction commits. The other is cancelled. One outbox row exists. |
| Message changes `idleDeadline` while idle close holds the old value | The idle condition fails. The conversation stays open. |

`idleDeadline` moves only inside a committed visitor or assistant message transaction. Lifecycle rows do not move it.

The idle worker runs every minute. It queries `by-state-deadline` for `state=active` and `idleDeadline` in the past, then runs the transaction above with the deadline it read.

### 11.4 Reopen and 30-day recovery

Recovery of the widget requires the current session secret. Presenting the email address alone does not reload a transcript.

While the session row exists, `GET /sessions/{sessionId}` returns the history, including messages from before a close. A new visitor message on a `closed` conversation, with a valid current secret, is a transaction:

1. Condition: `state=closed` and the session hash matches.
2. Set `state=active`, increment `generation`, set a new `idleDeadline`, and append a `reopened` message row.
3. Replace the session secret hash as described in section 11.6.
4. Do not delete or rewrite the previous closure row. Its snapshot and email continue on their own.

The next close uses the new `closureSequence` and a new `closureId`. Messages from the earlier generation remain in the partition and are included in the new snapshot, because the snapshot query reads the whole conversation after the new close transaction commits.

When the session TTL passes, the secret hash is gone. The conversation row remains available to admins until the 90-day conversation TTL. The visitor starts a new session and a new conversation. Old history is not attached to the new session. Session recovery and data retention are separate: 30 days of no use ends the browser session; 90 days from open ends the stored conversation.

### 11.5 Message records

Visitor and assistant rows are created only by the transactions in section 11.3. Identity acceptance, close, and reopen append their own lifecycle rows in the transaction that changes state. The sort key orders them. If the model call fails before a write is attempted, the visitor row remains and an error placeholder is stored by a transaction that still requires `state=active` and the same `generation`. If closure won during the model call, that placeholder is not written. The idle deadline was already reset by the visitor transaction.

### 11.6 Session secret

The product requires the same browser to resume a chat for 30 days, including after the tab is closed. `sessionStorage` ends with the tab, so it cannot meet that requirement. The secret is kept in `localStorage` on the site origin.

Trade-off: any script that runs on that origin can read `localStorage`. A cross-site `HttpOnly` cookie set by API Gateway would not be attached to the Amplify origin in a way the static widget can rely on without extra cookie and CORS machinery. This release accepts `localStorage` and treats XSS as the main exposure. The browser policy that reduces that exposure is section 20.1. The secret is never placed in a query string, a referrer, or a log.

The secret is 32 bytes from a CSPRNG, 256 bits of entropy, encoded base64url. The server stores SHA-256 of those bytes and compares in constant time. A 256-bit value does not need a pepper to resist guessing. A table read does not reveal a usable secret.

The client cannot choose `sessionId` or the secret. `POST /sessions` ignores both if a caller sends them. That is the fixation control.

Replacement: on identity acceptance and on reopen, the server returns a new secret once, stores its hash, and keeps the previous hash valid for 5 minutes. The overlapping window exists so a client that loses the response can retry once with the old secret. After 5 minutes only the new hash matches. The server does not rotate on every message.

If browser storage is cleared, the widget cannot resume. There is no email link and no phone code in this release. The admin transcript remains. The visitor starts a new conversation.

Expiry: `expiresAt` is 30 days after the last successful authenticated request and is refreshed on that request. DynamoDB TTL deletes the session row. Later requests receive `401`. Ending a chat does not delete the session, because reopen needs it.

There is no separate admin action that deletes only the session and leaves the conversation. The authorised deletion is `POST /privacy/deletion-requests` in section 7, specified in section 15.1. It requires an admin access token. It is not public. When the request includes chat, it deletes the session, the conversation, its messages, its closures, and its snapshot, and it writes the deletion-request row and an audit event. It does not delete contact-form leads. A visitor cannot call it.

---

## 12. Transcript notification and retry design

Approved: every closure produces one logical transcript notification. The recipient list and the from-address are deployment parameters copied from the contact template. They are not read from the contact Lambda at send time. Demo and production each have their own copy of those two parameters. Both environments read the existing secret `occasionfun-co-uk/contact/smtp` and do not create a chatbot mailbox or a chatbot SMTP secret. The subject and body identify a chatbot conversation transcript. The subject still contains the environment prefix (`[DEMO]` or `[PROD]`) and the `closureId`. SMTP acceptance is not exactly-once. A crash after the mail server accepts a message and before the row is marked `sent` can cause a second copy. The visitor is not a recipient.

### 12.1 Durable outbox

The close transaction in section 11.3 is the only way a closure comes into existence. It writes the conversation change and the outbox item together. `closureId` is `conversationId#sequence`. The item starts at `stage=recorded` and `notificationStatus=blocked`.

`blocked` means “do not send email”. The notify Lambda ignores any row that is not `snapshot_ready`. A later reopen does not update this row. The next close allocates a new sequence and a new `closureId`.

There is one logical notification per `closureId`. The conditional put `attribute_not_exists(closureId)` and the conversation condition on `closureSequence` together stop manual and idle close from creating two rows for the same close.

### 12.2 Snapshot, independent of email

The idle worker, and a retry of the same worker, queries `by-stage` for `stage=recorded`. For each row it:

1. Queries the message partition for that `conversationId`. New messages cannot commit after the close transaction, so the query is stable.
2. Writes `s3://occasionfun-co-uk-{env}-chat-snapshots/closures/{closureId}.json` with a checksum of the bytes. The object key is the `closureId`, so a repeated write replaces the same object. The bucket is private. Objects expire after 90 days, matching conversation retention. A deletion request deletes the object sooner.
3. Updates the outbox only if `stage=recorded`: set `stage=snapshot_ready`, `notificationStatus=pending`, `snapshotKey`, `snapshotChecksum`, and `notificationDueAt` to now.

The email sender does not build snapshots. The snapshot worker does not call SMTP.

### 12.3 Discovering work

GSI `notification-due` is queried twice. Each call names one partition key. Query cannot return another partition’s items.

| Discovery | Query |
| --- | --- |
| Due to send | Partition `notificationStatus=pending`, sort `notificationDueAt <= now`, and the item’s `stage` is `snapshot_ready`. |
| Lease expired | Partition `notificationStatus=sending`, sort `notificationDueAt <= now`. |

`blocked`, `sent`, `failed`, and `cancelled` are not returned by those two queries. The snapshot worker uses GSI `by-stage` partition `recorded` and does not use `notification-due`. A deletion sets `cancelled` so a later notify pass does not send.

### 12.4 Claiming a send

A claim stores a new `claimToken` (a new UUID) and sets `claimVersion` to the previous version plus one. The first claim starts from `claimVersion=0`, written when the snapshot becomes ready. Every later update by that worker repeats the token and the version it received.

Claim a due `pending` row:

```text
Condition:
  notificationStatus = pending
  AND stage = snapshot_ready
  AND claimVersion = :seen
  AND attempts < 6
Update:
  notificationStatus = sending
  claimVersion = :seen + 1
  claimToken = :newToken
  notificationDueAt = now + 90 seconds
  attempts = attempts + 1
```

Reclaim an expired `sending` row with the same update, except the condition is:

```text
notificationStatus = sending
AND claimVersion = :seen
AND notificationDueAt <= now
AND attempts < 6
```

The 90-second `notificationDueAt` is the lease. While it is in the future, the `sending` query does not return the row, and the reclaim condition fails. When it is in the past, the row is discoverable again. The worker does not infer expiry from its own start time.

`attempts` increases once per successful claim, not once per SMTP connection. A claim may try SMTP twice. The claim conditions above allow attempts 1 through 6 only. They do not allow a seventh claim.

SMTP failure on the claim that set `attempts` to 1, 2, 3, 4, or 5 returns the row to `pending`. The stored `claimVersion` and `attempts` stay as they are. The active `claimToken` is removed. The next due time is five minutes ahead:

```text
Condition:
  notificationStatus = sending
  AND claimVersion = :versionHeld
  AND claimToken = :tokenHeld
  AND attempts = :attemptNumber
Update:
  notificationStatus = pending
  claimToken removed
  notificationDueAt = now + 5 minutes
  claimVersion unchanged
  attempts unchanged
```

`:attemptNumber` is 1, 2, 3, 4, or 5. The next discovery is the `pending` query, once `notificationDueAt` is due.

SMTP failure on the claim that set `attempts` to 6 marks the row `failed` immediately. It does not return to `pending` and it does not create another claim:

```text
Condition:
  notificationStatus = sending
  AND claimVersion = :versionHeld
  AND claimToken = :tokenHeld
  AND attempts = 6
Update:
  notificationStatus = failed
  claimToken removed
  notificationDueAt = now
  claimVersion unchanged
  attempts unchanged
```

`notificationDueAt` on that failed row is the failure time.

If that sixth-claim worker crashes before the completion write, the row stays `sending`, with `attempts=6` and that worker’s `claimToken`, `claimVersion`, and lease. After the lease is in the past, a recovery worker reads it from the `sending` query and marks it `failed` without a new claim and without a seventh attempt:

```text
Condition:
  notificationStatus = :seenStatus
  AND claimVersion = :seenVersion
  AND claimToken = :seenToken
  AND notificationDueAt = :seenDueAt
  AND notificationDueAt <= now
  AND attempts = 6
Update:
  notificationStatus = failed
  claimToken removed
  notificationDueAt = now
  claimVersion unchanged
  attempts unchanged
```

`:seenStatus` is `sending`. `:seenVersion`, `:seenToken`, and `:seenDueAt` are the values just read. A newer claim has a different token, version, or due time, so this condition fails and that newer claim is left unchanged.

If the SMTP secret cannot be read, or the recipient parameter is empty, the worker does not claim. The row stays `pending`, with `notificationDueAt` five minutes ahead, under a condition on the version it read. The deliveries screen shows that wait. The worker does not invent a recipient, does not call the contact Lambda, and does not write a different list.

### 12.5 Fencing

Worker A’s lease can expire while SMTP is still running.

If `attempts` is 1 through 5, worker B reclaims with the reclaim condition in section 12.4. B’s update matches A’s version, writes a new token, and sets `claimVersion` to A’s version plus one. A later tries to mark the row `sent` or `failed`, or to return it to `pending`:

```text
Condition:
  notificationStatus = sending
  AND claimVersion = :versionA
  AND claimToken = :tokenA
```

B has changed both the version and the token, so the condition fails. A does not retry that write and does not start another claim for the same attempt. B’s state remains. A stale worker cannot overwrite a newer claim.

If `attempts` is already 6, B does not reclaim and does not send. B uses the recovery update in section 12.4. That update matches the observed `notificationStatus`, `claimVersion`, `claimToken`, and `notificationDueAt`, and it requires that observed due time to be in the past. A newer claim has different values, so the condition fails and B does not overwrite it. B does not write a new token and does not change `claimVersion` or `attempts`.

SMTP acceptance followed by a failed DynamoDB update is not exactly-once delivery. The accepted message cannot be withdrawn. When the lost update is the `sent` write and `attempts` is still below 6, a later claim can send a second copy. A second SMTP try inside the same claim can also duplicate a message the server already accepted. On attempt 6, recovery does not send another copy, but the row can still become `failed` after the server has accepted the message. The subject still contains the `closureId`.

### 12.6 Admin visibility, mailbox, and recipients

`GET /notifications/deliveries` runs one query per requested status. The default screen queries partition `failed`, then `pending`, then `sending`, each with a limit of 50 and the newest `notificationDueAt` first. It does not use a “not sent” filter. `sent` is available with the same query shape when the operator asks for it. The payload contains `closureId`, status, `attempts`, `notificationDueAt`, and an error name. It does not contain the transcript or the SMTP password. There is no settings route that replaces recipients.

The sender reads `occasionfun-co-uk/contact/smtp` with `GetSecretValue`. The contact template describes that secret’s JSON keys as `hostname`, `port`, `username`, and `password`. This document does not read or restate the secret value. Only `occasionfun-co-uk-{env}-chat-notify` has that read. `chat-idle` and the Chat HTTP API do not.

`SmtpFrom` is a chatbot stack parameter. Its initial value is copied from `SMTP_FROM` in `infra/contact-api/template.yaml`, which is `enquiries@occasionfun.co.uk`. It is not a new mailbox, and it is not read from the running contact Lambda. `SmtpTo` is a second parameter. Its initial value is copied from `SMTP_TO` in that same template. This document does not repeat those addresses. The secret does not contain the recipient list.

Before a demo deploy, and again before a production deploy, the chatbot parameters must match the contact template exactly: `SmtpTo` equals that template’s `SMTP_TO`, and `SmtpFrom` equals that template’s `SMTP_FROM`. The check reads the template in the repository. It does not call AWS and it does not change the contact stack. A mismatch stops that environment’s chatbot deploy. If the parameter is empty at runtime, the worker does not send.

These parameters are copies. They are not a live shared configuration. If the contact template later changes and the chatbot parameter is not updated and redeployed, the lists diverge. A change made only in the AWS console to a contact Lambda’s environment is also invisible to the template check. Both cases are operational risks. The contact template and the live contact configuration are not modified to prevent them.

The message subject is `[DEMO] Chatbot conversation transcript` or `[PROD] Chatbot conversation transcript`, followed by the `closureId`. The body says it is a chatbot conversation transcript. It is not the contact-form notification. The visitor is not copied.

The notify rule is a new EventBridge schedule, `rate(5 minutes)`, and it targets only this function. It does not target the contact retry Lambda.

Security consequence of the shared secret: the chat-notify role can use the same mailbox password as the contact pipeline. A compromise of that role is a compromise of the contact mailbox credential. The role’s identity policy allows `secretsmanager:GetSecretValue` on that secret’s ARN and no other secret. It denies `PutSecretValue`, `UpdateSecret`, `DeleteSecret`, and `RotateSecret`. The browser never receives the secret. Demo and production contact stacks already share this secret; both chatbot notify roles would share it too. Whether the secret has a resource policy that would deny the new role was not re-checked. If it does, transcripts stay `pending` until a separate approved change adds the new role. This design does not make that change and does not modify the contact roles.

### 12.7 Recovery between steps

| Failure point | What is durable | Recovery |
| --- | --- | --- |
| Close transaction cancelled or timed out | Conversation still `active`. No outbox row. | No email. Manual end can be retried. Idle close runs again on the next minute. |
| Transaction committed, process dies before snapshot | Conversation `closed`. Outbox `recorded` / `blocked`. | Next snapshot pass rebuilds the object and moves the row to `snapshot_ready`. Email has not been attempted. |
| S3 put succeeded, stage update failed | Object at the stable key. Row still `recorded`. | The pass writes the same key again and retries the conditional stage update. |
| Stage is `snapshot_ready`, SMTP not started | Status `pending`, `claimVersion` 0. | The `pending` query finds it. A claim that does not match `claimVersion` is rejected. |
| SMTP fails on attempts 1–5 | Status `pending`. `claimToken` removed. `claimVersion` and `attempts` unchanged. `notificationDueAt` is five minutes ahead. | The holding worker’s conditional update. The `pending` query finds the row when it is due. |
| SMTP fails on attempt 6 | Status `failed` immediately. `claimToken` removed. `claimVersion` and `attempts` unchanged. `notificationDueAt` is the failure time. | The holding worker’s conditional update on its `claimToken` and `claimVersion`. No seventh claim. |
| Worker crashes during attempt 6 | Row stays `sending` with `attempts=6` and that claim’s token, version, and lease. | After the lease expires, recovery sets `failed` without a new claim. The condition is the observed status, version, token, and due time. A newer claim is not overwritten. |
| Worker A’s lease expires during attempts 1–5 and worker B reclaims | B holds the new `claimToken` and `claimVersion`. | A’s later `sent`, `failed`, or `pending` write fails its condition. |
| SMTP accepted, then the DynamoDB update fails | The accepted message cannot be withdrawn. | Not exactly-once. A later claim can send a second copy while `attempts` is below 6. Attempt 6 recovery does not send again. The subject’s `closureId` identifies a copy. |
| Reopen after a close | Previous outbox row unchanged. | That notification still completes. The next close creates a new `closureId` and a new logical notification. |

---

## 13. Knowledge management and AI integration architecture

### 13.1 Approved sources

This release retrieves only entries an admin typed and then approved. The source type is one of:

- FAQs.
- Company information.
- Services.

There is no upload UI, upload API, upload bucket, document parser, or malware scanner. A future document-upload feature needs its own decision and security review. It is not designed in this release.

The admin API is the only management interface. The chatbot HTTP API does not expose knowledge routes. `KnowledgeRetriever` queries `by-status` for `status=active` and no other status.

### 13.2 Manual entry and approval

An admin creates a draft with a title, a source type, and a body. The body is text. The API rejects a file part.

Approval records the operator and the time and sets `approved`. It does not make the entry retrievable. Activate is a second action. It is refused unless the status is `approved`. It sets `active`. Retire sets `retired`. Retrieval never sees `draft`, `approved`, or `retired`.

Each transition is an audit event with actor, previous status, and new status. The audit row does not need a checksum or a scanner result, because there is no file.

### 13.3 Approval states

`draft` → `approved` → `active`, and `retired` from `active`. Existing chat messages keep the passage ids they already stored after an entry is retired.

### 13.4 Provider boundary

```text
Visitor message
  -> orchestration Lambda
      -> KnowledgeRetriever.retrieve(query) -> ApprovedPassage[]
      -> policy check
      -> ChatModel.reply({passages, history, message}) -> {text, modelId}
      -> store assistant message
```

`KnowledgeRetriever` and `ChatModel` are interfaces inside the chatbot Lambda. The first retriever is a keyword lookup over knowledge entries whose status is `active`. It needs no vendor. The provider behind `ChatModel` is not chosen. No provider name or model id is assumed. A later adapter may replace the keyword lookup with a vector index without adding a knowledge route to the chatbot API.

`ChatModel` reads its credential from Secrets Manager at runtime. The browser never calls the vendor. No vendor SDK is the system of record. The configured `modelId` is stored on the message row.

Until a model secret exists, `ChatModel` returns one fixed sentence: the visitor’s message has been recorded and OccasionFun will review it. That sentence does not list services, clients, certifications, prices, or dates.

### 13.5 Refusal rules inside the orchestrator

The orchestrator, not the vendor prompt alone, enforces the following:

- If no approved passage supports a factual answer, the reply says the information is not published and points at the contact page.
- The reply must not add certifications, clients, projects, experience, results, prices, contractual terms, or delivery commitments that are absent from the passages.
- Passages from retired or unapproved entries are not requested.
- The model has no tool that can write enquiries, send marketing, or change knowledge.
- A prompt that asks the bot to ignore these rules is treated as a normal visitor message and does not change the system instruction.

Vendor output is stored and shown as the assistant message only after this check. If the check fails, the stored reply is the “not published” sentence and the audit row records `model_output_rejected` without the rejected text in CloudWatch.

---

## 14. Email notification and marketing architecture

Three mail paths stay separate.

| Path | Existing or proposed | Credential | Who is emailed |
| --- | --- | --- | --- |
| Contact form notification | Existing, unchanged | `occasionfun-co-uk/contact/smtp` | The current contact recipient list, unchanged |
| Chat transcript on closure | Proposed | The same existing secret, read only by `chat-notify` | `SmtpTo`, a copy of the contact template’s `SMTP_TO`, checked before each environment deploy |
| Marketing campaign | Proposed | `occasionfun-co-uk/{env}/marketing/provider` | Consented addresses that are not suppressed |

The admin “Email notifications” module shows closure delivery status. It does not edit `SMTP_TO`, `SmtpTo`, `SmtpFrom`, or the contact secret.

The admin “Email marketing” module creates drafts, stores consent, stores suppressions, and accepts marketing-provider credentials. Those credentials are a provider account, not SMTP mailbox settings. Schedule calls a `MarketingProvider` adapter. With no provider configured and verified, schedule returns a controlled error and the campaign stays `draft`. Nothing is sent.

### 14.1 Credential shapes

Chat transcripts do not have their own secret. Section 12.6 is the read path for the existing contact secret.

The marketing secret is per environment. An admin saves it with `PUT /marketing/provider`. The request body is the credential. The API writes it to Secrets Manager and responds with `configured: true` and the provider name. The response, later GET calls, logs, and the browser store do not contain the credential. The admin API role may create and update only `occasionfun-co-uk/{env}/marketing/provider`. It cannot update the contact SMTP secret.

Mailercloud is the preferred first adapter. No provider has been selected, configured, or verified. The adapter interface stays provider-neutral so a later provider can replace Mailercloud:

```text
MarketingProvider.verify()
MarketingProvider.send(campaign, recipients)
MarketingProvider.verifyWebhook(headers, body)
```

This document does not define Mailercloud URLs, authentication headers, batch sizes, webhook signatures, or account fields. Those details are a dependency on official Mailercloud documentation. Until that contract is confirmed and `verify()` succeeds without sending a campaign, schedule refuses to send. The form fields for the credential are taken from that documentation, not invented here.

OAuth refresh, if the confirmed contract uses it, runs in the Lambda. The refresh token is not sent to the browser.

### 14.2 Consent and unsubscribe

Chatting, or submitting the contact form, is not marketing consent. The contact form’s consent covers a reply to that enquiry. The chat identity covers the conversation and the operator transcript.

A marketing send requires `marketing-consent.status=granted` for purpose `marketing` and no suppression row.

The message footer links to the static page `/unsubscribe/?token=...`. Opening that URL, including an email-security scanner following the link, only renders a confirmation page. The page does not call the API on load. Withdrawal happens when the person submits the form, which is `POST /marketing/unsubscribe` with the token. The handler hashes the token, finds the consent row, sets `withdrawn`, and inserts a suppression with reason `unsubscribe`. Repeating the POST is a success and does not create a second suppression reason.

GET on `POST /marketing/unsubscribe` and on `/marketing/unsubscribe/one-click` is not implemented as a withdrawal. The one-click route returns `405` for GET. Mail clients that implement RFC 8058 send `POST /marketing/unsubscribe/one-click` with `List-Unsubscribe=One-Click`. The message also carries `List-Unsubscribe` pointing at that HTTPS URL and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. The POST checks the same token hash and performs the same withdrawal. No vendor-specific one-click format is added until a vendor is chosen. The RFC 8058 POST is the shape this design will offer that vendor.

The raw token is 32 CSPRNG bytes. Only its SHA-256 is stored. The public routes cannot list recipients.

### 14.3 Campaign send reliability

No provider is configured or verified. Mailercloud remains the preferred adapter to implement first, and the interface still allows a different provider. The adapter receives a batch and returns a per-recipient result. The reliability rules sit in front of that adapter.

Campaign status and recipient status are different.

| Campaign status | Meaning |
| --- | --- |
| `draft` | Created. No recipient snapshot. Nothing is sent. |
| `sending` | Snapshot frozen and delivery is in progress. `schedule` moves a verified campaign here from `draft`. A later retry of `failed` or `partial` returns here. |
| `sent` | Every frozen recipient is `sent` or `skipped`. |
| `partial` | At least one recipient is `sent` and at least one is `failed`. |
| `failed` | The run finished and no recipient is `sent`. |
| `cancelled` | An admin stopped a `draft` or `sending` campaign. Further claims stop. |

There is no `scheduled` status. The schedule route is the transition into `sending`, not a waiting state.

`POST /marketing/campaigns/{campaignId}/cancel` requires an admin token. It is allowed only from `draft` or `sending`. Pending recipient rows become `skipped`. Rows already `sent` stay `sent`. A provider acceptance that is already in flight can still finish. The route does not delete contact leads.

Recipient status, stored on `campaign-recipients`, is `pending`, `sending`, `sent`, `skipped`, or `failed`. `sending`, `sent`, and `failed` are names at both levels and they are not interchangeable: a campaign status describes the run, and a recipient status describes one address. A campaign is never `pending` or `skipped`. A recipient row is never `draft`, `partial`, or `cancelled`.

Schedule freezes eligibility into `campaign-recipients`:

1. Normalise the email to lowercase and trim it.
2. Drop invalid addresses.
3. Require consent `granted` for `marketing`.
4. Drop any address with a suppression row.
5. Keep one row per `campaignId` and email. A repeated address in the source list becomes one item.
6. Write each row as `pending` with a condition that the sort key does not already exist.

The campaign moves from `draft` to `sending` only after that freeze, and only when the provider is configured and `verify()` has succeeded. Otherwise schedule returns an error and the campaign stays `draft`. No recipient rows are sent.

The batch size of 50 and the one-second pause are local safety limits, not a Mailercloud quota. If official Mailercloud documentation requires a different limit, the adapter uses that limit. This document does not guess it.

Each send attempts one row:

- Conditional update `pending` to `sending`, or reclaim `sending` when the lock is older than 15 minutes.
- Re-read consent and suppression immediately before the provider call. If either check now fails, mark `skipped` and do not call the provider.
- Pass idempotency key `campaignId#email` to the adapter. Whether the future vendor honours it is unknown. Our row lock is what prevents a second logical attempt while the lock is fresh.
- Batches contain at most 50 rows. The worker waits one second between batches until a vendor documents a different limit.
- A transient provider error retries that row up to three times with backoff, then marks `failed` and continues the batch.
- A success marks `sent` and stores `providerRequestId` when the adapter returns one.

Campaign status after the run: `sent` when every frozen row is `sent` or `skipped`; `partial` when at least one is `sent` and at least one is `failed`; `failed` when none are `sent`. A later retry of the campaign processes only `failed` and stale `sending` rows. It does not create a second recipient item.

A crash after the provider accepts a recipient and before the row is marked `sent` can cause the vendor to receive the same recipient again when the lock expires. That residual duplicate is the same class of limit as SMTP. This design does not claim exactly-once delivery.

Bounce and complaint webhooks are `POST /marketing/webhooks/{provider}`. Until the Mailercloud contract, or a later provider’s contract, is confirmed, the route rejects every call. When an adapter exists, the Lambda checks that adapter’s signature and writes a suppression (`bounce` or `complaint`) using the provider event id as a conditional put. Duplicates of that event id do nothing. The matching recipient row, if the campaign id is present, is marked `skipped`. A bounce or complaint does not delete a contact lead and does not stop an operator transcript. The signature algorithm itself is part of the provider-contract dependency.

---

## 15. Visitor analytics and privacy architecture

Approved direction: first-party, consent-aware measurement. No invasive fingerprinting. No non-essential analytics before consent.

The current banner stores `essential` or `all` under `occasionfun-cookie-consent` and loads no tracker. This design extends that record. It does not replace the two choices.

Stored shape, version 1:

```text
{
  "version": 1,
  "value": "essential" | "all",
  "categories": { "essential": true, "analytics": false | true },
  "updatedAt": "YYYY-MM-DDTHH:mm:ss.SSSZ"
}
```

`essential` sets `analytics` to false. `all` sets `analytics` to true. `updatedAt` is the time of that choice. A stored object with no `version`, or with an older version than the current policy version, is treated as missing. The banner is shown again. Analytics events are not sent on the strength of a legacy `all` value. That preserves the existing buttons and withholds collection until the current statement has been accepted.

Withdrawal is choosing `essential` again. The client sets `analytics` to false, writes a new `updatedAt`, and deletes the local analytics visitor id. It sends no further events. Rows already stored expire by the 90-day TTL. Withdrawal does not by itself delete chat transcripts. An audited deletion request can, as section 15.1 describes.

The collector on the page runs only when `version` is 1, `categories.analytics` is true, and `updatedAt` is present. Otherwise it does not call the API.

`POST /analytics/collect` requires `consent.version`, `consent.analytics`, and `consent.updatedAt` in the body. It stores an event only when version equals the server’s current consent version (1), `analytics` is true, and `updatedAt` parses as ISO-8601 UTC and is not more than five minutes in the future and not more than a year in the past. Any other body is discarded. The response is `204` so a bad client does not retry forever. Nothing is written.

This check rejects missing and malformed consent context. It cannot prove a human pressed the banner, because the route is public and a client can send the same JSON. The site’s own script is what withholds the call. That limit is accepted for a first-party beacon.

What a consented event may contain:

| Field | Rule |
| --- | --- |
| `visitorId` | Random UUID generated after consent and stored locally. Not derived from the device. |
| `sessionId` | Random UUID for a browser tab session. Separate from the chat session id. |
| `occurredAt` | Client timestamp, checked against a sane skew window. |
| `path` | Path on this site only. |
| `referrer` | Referrer URL, truncated. |
| UTM fields | From the query string, length-capped. |
| `browserFamily`, `deviceClass`, `language` | Coarse values. The raw User-Agent is not stored. |
| `country` | Two-letter country code only, and only from a trusted `CloudFront-Viewer-Country` header. Never from the JSON body. No city, coordinates, or IP. |

The site does not already put CloudFront in front of the analytics API. A browser call straight to API Gateway can send `CloudFront-Viewer-Country` itself, so that header is not trusted on its own. Country is stored only when all of the following are true:

1. Analytics consent version 1 was accepted, under the same rules as the other fields.
2. The request entered through that environment’s CloudFront distribution, whose origin is only the analytics route.
3. CloudFront’s origin request policy forwards `CloudFront-Viewer-Country`. CloudFront replaces a viewer-supplied value of that header.
4. The request also carries the origin custom header that only that distribution adds. The header value is a secret in `occasionfun-co-uk/{env}/analytics/origin-verify`. The ingest Lambda compares it and then discards it. A direct call to API Gateway does not have this header, so a forged country is ignored and the event is stored without `country`.
5. The resulting value is exactly two letters. Any other value is omitted.

Caching on that distribution is disabled for the collect route. Demo and production have separate distributions and separate verify secrets. The distribution hostname is not invented here. When it exists, section 20.1 adds only that environment’s hostname to `connect-src`. There is no geo-IP database.

The ingest Lambda rejects bodies that contain extra keys, a fingerprint hash, a canvas hash, a precise geolocation, a country, or a full IP. It does not log the body. API Gateway access logs for this route, if enabled later, must exclude the body and should avoid storing the full source IP. That access-log decision is pending with the wider logging choice in section 18.

Visitor and page-view retention is 90 days via TTL. That period is separate from the 30-day chat session recovery. Lead retention stays 365 days and is not changed.

Analytics data is not a knowledge source and is not a marketing audience.

### 15.1 Individual deletion requests

An admin records a deletion request with `POST /privacy/deletion-requests`. This is the only deletion action, including the chat-session removal described in section 11.6. The caller must present an admin access token. The row stores who the request is for, the admin’s `sub`, the request time, the categories, the outcome of each category, and the completion time. The same call writes an audit event. The body of a chat message is not stored in either row. There is no public route.

Accepted categories are chatbot conversations and visitor details, analytics records linked to the individual, and marketing contact and consent records. A request that names contact-form leads is rejected. The handler has no `DeleteItem` permission on either leads table and does not call the contact Lambdas.

Chat, when the category is selected:

1. Query `by-email` on conversations.
2. For each conversation, query closures by `conversationId`. A closure still `blocked`, `pending`, or `sending` is set to `cancelled` with a condition on the status and `claimVersion` just read. `cancelled` is not a partition the notify worker queries. A send already in flight can still finish. A closure already `sent` is recorded as `already_sent`; the mailbox copy cannot be recalled.
3. Delete the snapshot object, the closure rows, the message rows, the session row, and the conversation row.

Analytics, when the category is selected: visitor and page-view rows do not store an email. This release does not join chat identity to `visitorId` and does not scan visitors to guess a person. If the request includes a `visitorId`, those rows are deleted. If it does not, the outcome for analytics is `no_linked_record`.

Marketing, when the category is selected: delete the consent row, the suppression row, and campaign-recipient rows found through `by-email`. The user’s preference is that no suppression record remains after an approved deletion. This design follows that preference. It does not keep a hidden suppression. Applicable e-marketing law may still require a narrow record so the address is not mailed again. That exception is not applied here. It needs a legal review before production marketing sends, and it is listed as unresolved. Deleting the local suppression means a later import of the same address can become eligible again if new consent is stored.

The external marketing account is a dependency. This document does not define a Mailercloud delete call. The local outcome can be `deleted` while the provider outcome is `provider_deletion_unconfirmed`. The design does not claim the provider copy is gone.

Backups and logs:

- DynamoDB point-in-time recovery can restore a deleted item until the recovery window ends. A restore is an operational action and is not a way to undo a deletion quietly. This design does not turn point-in-time recovery off.
- Snapshot objects are deleted. The snapshot bucket expires objects after 90 days. A deletion does not wait for that expiry. This design does not enable a separate backup copy of the snapshot.
- CloudWatch logs are not rewritten. The log allow-list in section 18 excludes message text, email, and phone. Log groups expire after 30 days. That period was not changed.
- The deletion-request row itself is kept. It identifies the requester and the admin. It is the audit of the deletion, not a copy of the deleted chat.
- CloudTrail, once enabled, can show that a delete API was called. It does not contain the deleted item. Section 18 retains those logs for 90 days.
- A transcript already accepted by the mail server remains in the recipients’ mailboxes.

Contact leads with the same email are left in place.

---

## 16. IAM permission boundaries

Each Lambda role trusts `lambda.amazonaws.com` and has log write access only to its own log group, plus the action list in section 8. No role is shared across demo and production. The chat-notify role is the only new role that can read the contact SMTP secret, and only with `GetSecretValue`.

Additional boundaries:

| Principal | Allowed | Refused |
| --- | --- | --- |
| Enquiry reader | Scan, GetItem, Query on one existing leads table and its `notification-due` index | Writes, secret read, chatbot tables, deletes |
| Analytics ingest | PutItem on the visitor and page-view tables; GetSecretValue on that environment’s origin-verify secret | Cognito, contact secret, marketing secret, any write to the origin-verify secret |
| Admin API role | Audit, knowledge, deletion, and marketing tables; create and update only the marketing secret | Cognito group APIs; contact secret; lead writes and deletes |
| Chat API role | Chat and knowledge tables; model secret when the secret exists | Contact secret, marketing secret, lead table |
| Chat notify role | Closure table and snapshot bucket; GetSecretValue on `occasionfun-co-uk/contact/smtp` | Any write to that secret; invoke of contact Lambdas; model secret |
| New CloudFormation deploy role | The new stack’s resources | Contact stacks, contact functions, lead table deletion, website buckets, the contact secret |

The GitHub deploy user `occasionfun-github-deploy` can today change the contact stacks and can start Amplify jobs only on `demo`. A new IAM policy, attached beside the existing one, should allow change sets only on the new stack names and should pass only the new CloudFormation roles. The existing contact policy stays as it is. Creating that policy is future work, not part of this phase.

Operator audit events are written by the admin API role for enquiry detail reads, knowledge approve, activate, and retire, marketing credential updates without the secret value, campaign schedule, and deletion requests. The event stores ids, not message bodies. Group membership changes are not an application event, because they happen in the Cognito console.

---

## 17. Secrets management

| Secret | Status | Who can read it |
| --- | --- | --- |
| `occasionfun-co-uk/contact/smtp` | Existing, shared by the contact stacks | Existing contact and retry roles, plus the chat-notify role in each environment, read only |
| `occasionfun-co-uk/demo/ai/provider` | Proposed, created only after a vendor is chosen | Demo chat API role |
| `occasionfun-co-uk/prod/ai/provider` | Proposed, same condition | Production chat API role |
| `occasionfun-co-uk/demo/marketing/provider` | Proposed, written from the admin settings screen | Demo admin API role. The browser is not a reader. |
| `occasionfun-co-uk/prod/marketing/provider` | Proposed, same condition | Production admin API role |
| `occasionfun-co-uk/{env}/analytics/origin-verify` | Proposed, created with the analytics CloudFront distribution | That environment’s ingest Lambda |

There is no `occasionfun-co-uk/{env}/chat/smtp` secret.

Secret JSON is never an environment variable printed to the browser, never a `NEXT_PUBLIC` value, and never a CloudFormation output. Lambdas call `GetSecretValue` at runtime. Logs must not include the secret string, the SMTP username, or the vendor token. A marketing credential crosses the admin API once, over HTTPS, and the response does not echo it.

Rotation is off on the existing contact secret. This design does not rotate it and does not grant the chatbot role permission to rotate it. New secrets should be created with rotation disabled until an owner and a rotation method exist. That is pending.

Cognito app clients are public clients, so there is no client secret to store.

The shared SMTP secret means a chat-notify credential leak exposes the contact mailbox password. It does not let the chatbot change that password. Demo and production already share this one secret for contact mail. Extending read access to two more roles widens that blast radius. That is the accepted cost of reusing the mailbox.

---

## 18. Logging, monitoring, alarms and audit requirements

Proposed for each new function:

- Log group `/aws/lambda/{function-name}`, retention 30 days.
- Structured logs contain request id, route, status, and error name.
- Logs omit email, phone, message text, enquiry body, transcript body, tokens, and secret fields.
- API Gateway access logs are off in the first release, matching the contact APIs, unless a later review enables them with a redacting format. Pending.

Proposed alarms, which do not exist for the contact API today and would be new:

| Alarm | Signal |
| --- | --- |
| Admin API errors | Lambda errors over 5 minutes |
| Enquiry reader errors | Lambda errors |
| Chat API errors | Lambda errors |
| Idle worker errors | Lambda errors or a failed run |
| Transcript failures | Closure rows reaching `failed`, custom metric from the notify Lambda |
| Public throttle | API Gateway 429 on chat session create and analytics collect |

No dashboard exists in the account today. A single CloudWatch dashboard per environment is proposed, showing the alarms above and the contact API’s existing detailed metrics without changing the contact stack.

Application audit rows are the audit table in section 9.1. They do not replace CloudTrail.

### 18.1 Account CloudTrail

The live audit found no CloudTrail trail. This release proposes one and does not create it.

The trail is account-level, home region `eu-west-2`, multi-region, with global service events included. It records management events. It does not enable data events, so DynamoDB item contents are not in the trail. The owning stack is `occasionfun-account-audit`, not a contact stack and not one of the environment admin stacks. The name does not contain `demo` or `prod` because there is one trail for the account.

Log bucket, proposed name `occasionfun-co-uk-cloudtrail-logs`:

- Dedicated to this trail. No website assets and no chat snapshots.
- Block Public Access enabled for all four settings.
- Encryption with Amazon S3 managed keys (SSE-S3).
- Versioning enabled, so a manual delete does not remove the only copy before the lifecycle runs.
- TLS required. The bucket policy denies `s3:*` when `aws:SecureTransport` is false.
- CloudTrail log-file validation enabled.

Delivery permissions on the bucket, and no broader write:

- `cloudtrail.amazonaws.com` may `s3:GetBucketAcl` on the bucket when `aws:SourceArn` is `arn:aws:cloudtrail:eu-west-2:796174527529:trail/occasionfun-account-trail`.
- `cloudtrail.amazonaws.com` may `s3:PutObject` on `arn:aws:s3:::occasionfun-co-uk-cloudtrail-logs/AWSLogs/796174527529/*` when that same source ARN matches and `s3:x-amz-acl` is `bucket-owner-full-control`.
- No chatbot role, contact role, or public principal is granted `s3:GetObject`.

Lifecycle: current objects expire after 90 days, and noncurrent versions expire after 90 days. Incomplete multipart uploads are aborted after 7 days. Log-file validation can check a file only while that file and its digest still exist. After the lifecycle deletes them, there is nothing left to validate. That is the accepted limit of a 90-day store.

This trail is not deployed. Enabling it does not change the contact pipeline.

---

## 19. Error handling and idempotency

| Operation | Idempotency |
| --- | --- |
| Enquiry read | Safe to retry. No write. |
| Analytics collect | Client sends `eventId`. PutItem condition `attribute_not_exists(eventId)` on the sort key. Retries do not double-count. |
| Create chat session | Client sends `requestId`. A repeated id returns the same session and does not return the secret a second time if the first response was stored; if the browser did not store it, it must start a new request id. |
| Identity submit | Repeated identical submit while already `active` returns success and does not duplicate the identity event. |
| Visitor message | Client message id is the sort-key suffix. A retry stores one row. |
| Manual end and idle close | One transaction. One `closureId`. The loser is cancelled. |
| Snapshot build | Retried while `stage=recorded`. The object key is the `closureId`. |
| Transcript send | Separate queries for `pending` and expired `sending`. A stale `claimVersion` cannot mark `sent`. SMTP may still duplicate after acceptance. Recipients and the from-address are the copied parameters, not a live read of the contact Lambda. |
| Knowledge activate | Conditional status change from `approved` to `active`. A repeat does not create a second entry. |
| Marketing webhook | `providerEventId` conditional put. |
| Deletion request | One `requestId`. Repeating it does not delete contact leads. A closure is cancelled only while its observed claim still matches. |

Public errors are generic. Validation errors name the field. `401` means the token is missing or rejected by the authoriser. `403` means the token is valid and its `cognito:groups` claim does not contain `admin`, or the chat session secret does not match. The contact form’s response shapes are unchanged.

---

## 20. Security and threat considerations

| Threat | Control in this design |
| --- | --- |
| `/admin` HTML is public because the site is a static export | No personal data in the static files. APIs require a valid access token whose `cognito:groups` claim contains `admin`. |
| Stolen access token | 15-minute lifetime. Removing the group does not revoke this token early. |
| Stolen refresh token | 12-hour lifetime and rotation. This design does not call global sign-out. A refresh after console removal is useful only if the new access token still contains `admin`. |
| Verified user expects dashboard access | The group is never added by confirmation. The API checks the group claim. The Cognito console is the only membership control. |
| Demo token used on production | Separate issuers and app clients. |
| Production website calling the demo admin API | Demo CORS excludes production origins. CORS is not the only control; the JWT issuer check stands behind it. |
| Enquiry scan exposed publicly | Separate Lambda, admin auth, no `Scan` on the contact role. |
| Chat transcript fetched by guessing `conversationId` | 256-bit secret, stored only as a SHA-256 hash. Email alone does not resume. XSS can read `localStorage`. Section 20.1 is the browser policy, rolled out in report-only mode before enforcement. |
| Prompt injection | Orchestrator refusal rules and approved entries only. |
| Uploaded document | Not in this release. There is no upload route and no upload bucket. |
| Marketing sent to chatbot emails | Separate consent. Chat identity does not grant `marketing`. Campaigns do not send until the provider is verified. |
| Contact pipeline regression | No template, IAM, or code change to that pipeline. The chat-notify role receives read-only access to the existing SMTP secret. |
| Shared SMTP secret | Chat-notify can read the contact mailbox password and cannot change it. See section 17. |
| Secret in the Amplify bundle | Only public Cognito and URL identifiers are `NEXT_PUBLIC`. Build check rejects secret-looking names. Marketing credentials are not returned after they are saved. |
| Shared production CloudFormation role editing the new API | New execution roles, not `occasionfun-cloudformation-production`. |
| PII in CloudWatch | Log allow-list in section 18. |
| Forged visitor country | Country is omitted unless the CloudFront origin-verify secret matches. The JSON body cannot set country. |

The contact API remains an unauthenticated `POST`. This release does not add a WAF to it, and it does not add a WAF to the new public routes. Those routes use the new API Gateway throttles and the per-IP limit in the Lambda. The contact API’s burst 10 and rate 5 stay as they are.

### 20.1 Content Security Policy

The current site is a static export (`next.config.ts`, `output: "export"`). Response headers from a Next.js `headers()` function are not served for that export. The repository has no `customHttp.yml`. Amplify publishes the `out/` directory (`amplify.yml`). A future policy is therefore an Amplify custom-header file, not a change to page layout or components.

This phase does not add that file and does not enforce a policy. The directive shape below is the target once the prerequisites are done. It does not permit `unsafe-inline` or `unsafe-eval`.

| Directive | Target |
| --- | --- |
| `base-uri` | `'self'` |
| `object-src` | `'none'` |
| `frame-ancestors` | `'none'` |
| `frame-src` | `'none'`. |
| `script-src` | `'self'` plus SHA-256 hashes for inline scripts that a build inventory shows are stable. |
| `connect-src` | `'self'`, that branch’s existing contact API origin, `https://cognito-idp.eu-west-2.amazonaws.com`, and, when those stacks exist, that branch’s admin API and chat API origins only. |
| `form-action` | `'self'`. Sign-in is a script call to the Cognito identity endpoint, not a hosted-UI form. |

`connect-src` for the demo policy includes `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com`, `https://cognito-idp.eu-west-2.amazonaws.com`, and, when they exist, the demo admin API, the demo chat API, and the demo analytics CloudFront hostname. It does not include a Cognito hosted-UI origin. It does not include `https://k20xd6a2pd.execute-api.eu-west-2.amazonaws.com`, the production pool, or any production API or CloudFront hostname. The production policy is the mirror and does not include the demo origins. The existing contact form must keep working, so each policy keeps that branch’s contact origin. Demo and production must not share one policy.

Implementation prerequisites, to be answered from a build and from the Amplify app before any hash is written down and before either policy is enforced:

1. Export the current public site and list every inline `<script>`, including the JSON-LD script in `src/components/seo/OrganisationJsonLd.tsx`. Also record any inline script that Next.js 16.4.5 adds to the static export. This document does not invent those hashes and does not claim the export has none.
2. Confirm that Amplify app `d2oib89bmco9su` can serve a different `Content-Security-Policy` on branch `demo` and branch `main`. Enforcement requires that confirmation. If the app cannot serve different headers per branch, neither policy is enforced. A shared policy that lists both environments is not an acceptable fallback.

Rollout, after those answers, and without changing the current pages:

1. Send `Content-Security-Policy-Report-Only` on demo only.
2. Open every current public route: home, about, services and a service detail, our work and a case study, public sector, trust, policies, contact, privacy, cookies, and terms. Submit nothing that would create a new enquiry.
3. Enforce on demo only when that pass reports no violations from those pages.
4. Do not enforce on `main` in the same change. `main` auto-build would publish it. Enforcement on production waits for a separate decision after demo is clean.

If the inventory finds an inline script whose bytes change on every build, a hash cannot be maintained and a static host cannot supply a per-request nonce. That result blocks enforcement. It is not a reason to add `unsafe-inline` or `unsafe-eval`.

---

## 21. Testing strategy

Existing contact tests stay the regression gate. `npm test` and `npm test --prefix infra/contact-api` must keep passing. The contact SAM template declares the demo admin resources in two phases, `identity` and `api`, and only when `Environment` is `demo`. Production rendering removes them and the phase parameter. Contact resource behaviour is unchanged.

New modules, when implementation starts, get their own test projects. They are not added to the contact package.

| Area | Tests |
| --- | --- |
| Auth decisions | A token whose `cognito:groups` claim contains `admin` is allowed. A verified token without that claim receives `403`. An expired or wrong-issuer token receives `401`. No test calls a membership table or a grant route, because those routes do not exist. Tokens are fixtures. |
| Enquiry reader | Internal scan limit 100, API page size 25 and a 400 above 50, cursor skip, a concurrent insert that sorts before the cursor and is absent from the next page, truncation at 2,000, the 1 MB body cut, and a policy unit test that the reader role has no write and no secret action. |
| Chat lifecycle | Identity validation, reject message before identity, message transaction cancelled after close, assistant write cancelled after close, idle condition on the observed deadline, one closure id when manual and idle race, reopen incrementing `generation`. |
| Closure | Outbox inserted in the same transaction as `state=closed`. Crash after that transaction leaves `recorded` and a later pass builds one snapshot. Notify does not send while `blocked`. A second close after reopen uses a new `closureId`. Worker B’s claim stops worker A from writing `sent`. The sender role can `GetSecretValue` on the contact secret and cannot `PutSecretValue`. |
| Session secret | Client-supplied session id is ignored. Lost `localStorage` cannot resume. Previous secret works for 5 minutes after rotation and then fails. |
| Knowledge | A `draft` or `approved` entry is not returned to the bot. An `active` FAQ, company, or services entry is. There is no upload route. |
| Marketing | GET of the unsubscribe URL does not withdraw. POST does, and a second POST is idempotent. One-click GET returns 405. Schedule without a verified provider does not send. Duplicate emails become one recipient row. A suppressed address is skipped on the pre-send re-check. A saved marketing credential is not present in the GET response. |
| Deletion | A request naming contact leads is rejected. A chat deletion cancels a `pending` closure and does not delete a lead with the same email. Analytics without a `visitorId` records `no_linked_record`. |
| Analytics | Legacy `all` without version 1 does not collect. Missing `updatedAt` is discarded. `essential` is discarded. A body field `country` is discarded. A `CloudFront-Viewer-Country` header without the origin-verify secret is discarded. |
| Static admin routes | See section 21.1. |
| Deploy safety | A fixture change set that adds an unlisted resource, or that replaces or deletes a contact resource, is rejected. The allowlist is the demo admin logical IDs, including the SAM stage `AdminHttpApiApiGatewayDefaultStage`. The Cognito pool is declared in `infra/contact-api/template.yaml` under `IsDemo`. |

### 21.1 Static routes and environment isolation

These tests are specified here and are not implemented in this phase. Nothing is merged and nothing is published. Production `main` has Amplify auto-build enabled, so a merge to `main` would publish the site. That merge is out of scope.

Each admin screen is a real `page.tsx` under `src/app/admin/`, not a client-only path on a single page. With `trailingSlash: true`, the export writes `out/admin/index.html` and, for a nested screen, `out/admin/enquiries/index.html`. Tests assert those files exist after `next build`.

Direct navigation and refresh:

- A request for `/admin/` is served by `out/admin/index.html`.
- A refresh of `/admin/enquiries/` is served by `out/admin/enquiries/index.html`, not by a catch-all rewrite to the site root.
- An unknown path under `/admin/` is a 404. The design does not add an Amplify rewrite that sends every deep link to one `index.html`.

Missing configuration:

- When `NEXT_PUBLIC_ADMIN_API_BASE` is empty, the admin pages render the not-configured state and do not call `fetch`.
- When `NEXT_PUBLIC_CHAT_API_BASE` is empty, the widget is not shown and does not call `fetch`.

Environment isolation, extending `scripts/amplify-public-env.mjs` in a future change:

- Branch `demo` fails the build if any new public variable contains the production API id `k20xd6a2pd` or the production pool name.
- Branch `main` fails the build if any new public variable contains the demo API id `0e6zpkvbkj` or the demo pool name.
- The existing contact endpoint checks stay as they are.

No test in this programme calls the live leads tables or `GetSecretValue`.

---

## 22. Demo-to-Production deployment strategy

Order inside one environment:

1. Account audit stack: the CloudTrail trail and private log bucket in section 18.1. This is once per account, not once per environment. It is not part of a contact stack. It has not been created.
2. Demo admin resources, added to the existing stack `occasionfun-co-uk-contact` when `Environment` is `demo`. They create the demo Cognito pool, public app client, and the single empty group `admin`. They do not create a hosted UI domain or an access table. Production admin infrastructure is not included and is not rendered into `occasionfun-co-uk-prod-contact`. The chatbot stack does not create those Cognito resources.
3. Chatbot stack, parameterised with that pool’s issuer and app client id, the existing SMTP secret ARN, and the copied `SmtpFrom` and `SmtpTo` parameters. Before this step, those parameters are checked against `SMTP_FROM` and `SMTP_TO` in `infra/contact-api/template.yaml`. A mismatch stops the deploy. No new SMTP secret is created and the contact template is not edited.
4. Amplify branch variables for the public identifiers.
5. Static site release that contains `/admin` and the widget. Public navigation and footer do not gain an Admin link.
6. In the Cognito console, add the first verified user to `admin`, as in section 6.6. Confirm `GET /settings` returns `200`.
7. Confirm a verified user who was not added to `admin` receives `403`.

Demo is first. Production repeats steps 2 through 7 only after demo is accepted. Production data is not copied from demo. Demo Cognito users are not copied. The CloudTrail trail is not created a second time.

The Amplify app already builds `main` when that branch moves, because auto-build is on. A merge to `main` will publish `/admin` and the widget to the production site. The pages must stay inert until `NEXT_PUBLIC_ADMIN_API_BASE` and `NEXT_PUBLIC_CHAT_API_BASE` are set on `main`. Those variables are set only after the production stacks exist. The public navigation component is not given an Admin item.

The GitHub production job currently does not call Amplify. Production UI publication will still happen through Amplify auto-build on `main`. That is existing behaviour. This release does not turn it off and does not turn demo auto-build back on.

Deployment mechanics:

- Demo admin resources are declared in `infra/contact-api/template.yaml` under `IsDemo`. Production rendering removes them. Chatbot and other future modules still do not deploy onto `occasionfun-co-uk-contact` or `occasionfun-co-uk-prod-contact`.
- The demo change-set guard allowlists those admin additions. It still refuses replacement or deletion of contact resources, and it still refuses any other addition.
- Change sets for a future new stack may add resources, because that stack is new. They still may not name the existing lead tables as resources they own.
- The enquiry reader’s IAM policy contains the existing table ARN as a string parameter. CloudFormation does not need to modify that table to attach an identity policy in the same account.

Rollback of a new stack does not roll back the contact stack. Removing `/admin` from the site is a frontend release. It does not delete conversations or leads.

---

## 23. Implementation phases and dependencies

| Phase | Builds | Depends on | Blocked by |
| --- | --- | --- | --- |
| A | This specification | Completed audits and the user decision review | Review of this document |
| B | Demo admin stack, including its Cognito pool, empty group `admin`, custom SRP sign-in, and `/admin` shell using the current design tokens. No hosted UI, no access table, and no grant or revoke UI. | Phase A approval | Nothing technical |
| C | Audit table, deletion-request table, and protected empty overview | Phase B | |
| D | Enquiry reader | Phase B | |
| E | Consented visitor ingest, 90-day analytics retention, and visitor screens. Country only after that environment’s CloudFront distribution and origin-verify secret exist. | Phase B, cookie banner already present | CloudFront distribution hostname |
| F | Chat session, identity, messages, manual end, idle close, reopen, 30-day session recovery, 90-day conversation retention | Phase B | Model vendor, for real answers only |
| G | Closure snapshots and transcript mail through the existing SMTP secret and the copied `SmtpTo` and `SmtpFrom` parameters | Phase F | Secret resource policy, if one denies the new role; pre-deploy check against the contact template |
| H | Manual FAQ, company, and services entries, plus the keyword retriever | Phase F | |
| I | Model adapter, still provider-neutral, holding reply until a secret exists | Phase H | Vendor selection |
| J | Marketing drafts, consent, suppressions, Mailercloud-first adapter, write-only credential settings | Phase B | Official Mailercloud API contract and a successful verify call |
| K | Alarms, dashboard, and the account CloudTrail trail | The functions they watch, for the alarms | CloudTrail is specified and not deployed |
| L | Deletion workflow in section 15.1 | Phases C, E, F, and J for the categories those phases store | Provider-side deletion behaviour; legal review of the suppression preference |
| M | Production twin of B through J and L | Demo acceptance of that slice | Production Cognito console bootstrap and `main` Amplify variables |

Phases D, E, F, and H can proceed in parallel after B. I waits on a model vendor. J waits on the Mailercloud contract. G does not wait on a new mailbox. Document upload is not a phase.

The contact pipeline has no phase. It is not in the plan of work except as the read target in phase D and as the SMTP secret the notify role reads in phase G.

---

## 24. Open decisions and risks

### 24.1 Pending decisions

| Topic | Why it is open | Interim behaviour |
| --- | --- | --- |
| AI vendor and model | Approved as undecided | Keyword retrieval over active manual entries, and a fixed holding reply |
| Mailercloud API contract | Preferred provider, but URLs, authentication, batch limits, webhooks, and deletion are not taken from official documentation yet | Drafts and consent can be stored. Verify and schedule refuse to send. |
| Marketing-provider deletion | No confirmed provider delete call | Local marketing rows are deleted. Outcome `provider_deletion_unconfirmed`. |
| Legal review of suppression after deletion | The user asked not to keep a suppression. E-marketing law may require a narrow exception. | The suppression row is deleted. No hidden row is added. Production marketing waits on this review. |
| Analytics link to a person | Visitor rows have no email | Email-only deletion records `no_linked_record` unless a `visitorId` is supplied |
| Contact SMTP resource policy | Not re-checked in this revision | If it denies the new role, transcripts stay `pending`. The contact stack is not changed to fix that. |
| CloudFront analytics hostname | No distribution exists in front of the API | Events are stored without `country` until the distribution and origin-verify secret exist |
| Branch-specific CSP on one Amplify app | Not confirmed for app `d2oib89bmco9su` | No enforcement, and no shared policy that lists both environments |
| Inline-script hashes | Not taken from a static export in this phase | No `unsafe-inline` and no invented hashes |
| Audit retention beyond the decided 90-day stores | The 400-day audit proposal was not part of the retention decision | Left unchanged |
| Secret rotation owner | No rotation method is chosen | Rotation stays off, including on the contact secret |

### 24.2 Risks

- `main` auto-build will publish new UI as soon as it is merged. The inert-UI rule in section 22 is the mitigation.
- The apex domain was not verified at audit time. Admin callbacks must include the origins that actually serve the site. `www` is verified. The apex should be added only when it resolves.
- Enquiry listing cost grows with the table. The cap and the truncation flag make that visible. A future index would be a contact-table change and needs a separate decision.
- TTL will drop enquiries and, later, chats without an archive. Streams are intentionally not enabled.
- SMTP can still double-send a transcript if a worker dies after the server accepts the message. The outbox prevents a second logical closure id. It does not make SMTP exactly-once. `closureId` in the subject makes the duplicate obvious.
- The chat-notify role can read the contact mailbox password. It cannot change the secret. That shared credential is an accepted risk of reusing the existing mailbox.
- `SmtpTo` and `SmtpFrom` are copies. They can drift from the contact template, or from a console change to the live contact Lambda, until someone updates the chatbot parameters and passes the pre-deploy check. The contact system is not changed to remove that risk.
- Removing a user from `admin` in the Cognito console does not stop an access token that was already issued. Access can continue until that token expires, up to 15 minutes. There is no access table and no global sign-out in this design.
- The chat session secret in `localStorage` is readable by any script on the site origin. Section 20.1 withholds enforcement until a demo report-only pass is clean, and demo and production policies stay separate. Clearing site data ends widget recovery on purpose.
- A deletion removes local chat, linked analytics, and marketing rows, including suppressions. Point-in-time recovery can restore them. A message the mail server already accepted cannot be recalled. The provider copy may remain until a confirmed delete API exists. Contact leads are not deleted.
- Enquiry pages can skip a row that arrives during paging if it sorts before the cursor. The list tells the operator to refresh. The 2,000 cap remains.
- The production contact CloudFormation role is broader than one API. New stacks must not assume it.
- The September `occasionfun-prod-*` roles in `us-east-1` are unexplained by this repository. They must not be reused as the admin or chatbot roles.
- Placeholder company fields and the absence of a selected model both increase the chance of an over-claiming bot. The holding reply and the passage check are the controls until content and a vendor are approved. Manual entries are the only knowledge source in this release.
- There is still no alarm on the existing contact API. This programme adds alarms for the new functions and leaves the contact alarms as a separate decision.
- The new public routes have no WAF. Throttling and the application rate limit are the controls. The contact API throttle is unchanged.
- CloudTrail is specified and not deployed. Until the trail exists, management events are not in the proposed bucket.

### 24.3 Contradictions carried forward from the audit

Source at `9fd725e` still matches the contact design the audits described. Two documentation statements do not match the live audit, and this architecture treats the live audit as the deployment fact:

- `DEPLOYMENT.md` describes demo Amplify auto-build as on. The live branch `demo` had auto-build off.
- `DEPLOYMENT.md` says not to attach `occasionfun.co.uk` yet. The domain association exists, `www` is verified to `main`, and the apex is not verified. `main` auto-build is on, and Amplify has published commit `eab17c5`.

Those contradictions affect release sequencing. They do not change the contact data model.

---

## Appendix A. Admin screens and the design system

Approved modules, and only these, inside `/admin`:

1. Overview.
2. Website visitors and activity.
3. Website enquiries.
4. Chatbot conversations.
5. Email notifications, limited to delivery status. It does not edit recipients or SMTP settings.
6. Email marketing, including write-only provider credentials.
7. Chatbot knowledge management for manually entered FAQs, company information, and services.
8. Settings and audit history. This screen does not list users, grant access, or revoke access. Group membership is changed in the Cognito console.

The screens use the existing tokens in `src/app/globals.css` and the existing `Button`, `Container`, and form field styles. They do not introduce a second visual system. The public header and footer do not gain an Admin link. The public `mainNav` is unchanged.

## Appendix B. What this phase did not do

This revision edited only this document. No application source, SAM template, package file, workflow, or environment file was edited. No dependency was installed. No AWS command in this phase created, updated, or deleted a resource. No secret value was read. No commit, push, merge, or deployment was made. The contact pipeline is unmodified.
