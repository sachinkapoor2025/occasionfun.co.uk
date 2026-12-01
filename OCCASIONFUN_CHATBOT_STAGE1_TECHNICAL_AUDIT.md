# OccasionFun chatbot Stage 1 technical audit

Date: 29 November 2026
Branch: `demo` (tracks `origin/demo`)
This stage changed the cookie-modal delay only. Chatbot behaviour was not changed, and the reported chatbot error was not investigated or fixed.

Labels used below:

- **Verified fact** — read from the current source, or produced by a test run in this stage.
- **Code-level observation** — follows from that source, but was not executed against AWS.
- **Requires live verification** — cannot be confirmed from the repository. This stage did not call AWS, API Gateway, or the hosted Demo site.

## 1. Executive summary

The cookie modal delay is now 2,000 milliseconds. Consent choices, storage, focus locking, and the launcher are otherwise unchanged. Typecheck passed. Cookie and chatbot UI tests passed: 3 files, 28 tests.

The chatbot is a public enquiry widget, `EnquiryChat`, mounted only on non-admin pages. It talks to six `POST` routes on the existing contact HTTP API. Those routes are implemented in the contact Lambda, and conversations are rows in the existing leads table, separated by the key prefix `chat#` and by chat-only statuses. Replies are composed from the approved knowledge module. A model is used only if four server environment variables are set for an HTTPS OpenAI-compatible chat-completions endpoint. They are not set in the template. Cursor’s Agent SDK is a coding-agent API, not a website chat-completions endpoint, and the code rejects a Cursor provider.

Transcript email reuses the contact SMTP secret and `SMTP_TO`. `CHATBOT_EMAIL_DELIVERY` is `"disabled"`, so the send function is not called. Chat routes do not use the admin authorizer.

Whether the Demo API currently contains these routes was not checked live. The template and handlers exist in the working tree. Production is described in source as a separate stack with the chatbot flag forced off. This stage did not deploy or query either stack.

## 2. Frontend architecture

**Verified fact.** Public UI is `src/components/chat/EnquiryChat.tsx`, function `EnquiryChat`. `src/components/layout/SiteChrome.tsx` renders it after the footer, and returns children only when the path is `/admin`.

The launcher is a fixed circular button, accessible name `Ask OccasionFun`, `z-40`. It stays closed until clicked. The panel is `role="dialog"` with `aria-modal="false"`. Escape closes it and returns focus to the launcher. A `enquiry-launcher-float` animation moves it 10px vertically over 2.25 seconds and is disabled under `prefers-reduced-motion`. Cookie consent does not mount or unmount the widget. While the consent modal is open, the page behind it, including the launcher, is `inert`.

The greeting is `GREETING` in `src/lib/chatbot/copy.ts`. Before a server conversation exists, the panel shows that text locally. `createConversation` in `infra/contact-api/src/chatbot.ts` also stores it as the first assistant message.

Visitor details use `visitorDetailsSchema` in `src/lib/chatbot/visitor.ts`: name 2–120 characters, email, phone with 8–15 digits, optional company name, and a honeypot `companyWebsite`. The form submits the honeypot empty. Field errors come from `formatVisitorErrors`.

Session storage is `localStorage` key `occasionfun-enquiry-chat` (`CHAT_SESSION_KEY` in `src/lib/chatbot/endpoint.ts`). The value is `{ conversationId, token }`. The API base is `NEXT_PUBLIC_CONTACT_ENDPOINT` with a trailing `/contact` removed. If that value does not end in `/contact`, `chatbotApiBase()` returns `""` and the form shows “Enquiry chat is not available from this page.” This stage did not trace the current unavailable error beyond that code path.

User-facing messages in `EnquiryChat` include connection failures, a closed chat that can be continued within 30 days, a conversation that can no longer be continued, and end-chat failure. An open active chat calls `POST /chat/sync` every 30 seconds. Closing the panel does not delete the session.

Manual End Chat confirms, then `POST /chat/end`. Reopen calls `POST /chat/reopen`. Five-minute closure is not a browser timer. The client learns about it from message responses (`409` / `closed`) and from `/chat/sync`.

## 3. Backend architecture

**Verified fact.** `infra/contact-api/src/handler.ts` function `handler` sends any path starting `/chat/` to `handleChat`. Everything else stays on `processEnquiry`. `retryHandler` runs contact retry first, then `sweepChat` inside try/catch so a chat failure does not fail contact retry.

`handleChat` returns 404 when `CHATBOT_ENABLED` is not `"true"`, and 404 for any method other than `POST`. Routes, all in `handleChat`:

| Path | Function |
| --- | --- |
| `/chat/conversations` | `createConversation` |
| `/chat/messages` | `postMessage` |
| `/chat/history` | `readOrSync` with close-if-due false |
| `/chat/sync` | `readOrSync` with close-if-due true |
| `/chat/end` | `endConversation` |
| `/chat/reopen` | `reopenConversation` |

Create stores a greeting, a random conversation id, and a random token. Only the SHA-256 of the token is stored (`hashToken`). Later calls require a UUID conversation id and a token of at least 20 characters. `authorised` loads the row and compares hashes with `timingSafeEqual`. A wrong token and a missing row both return 404. The public payload from `publicConversation` omits name, email, phone, and the token hash. The raw token is returned once, on create.

`postMessage` closes the row first if `closePatch` says inactivity is due. Otherwise it rejects a repeat `clientMessageId`, returns 429 when `withinMessageGap` fails (1.5 seconds), and returns 409 at 40 visitor messages. It then appends the visitor message and the assistant reply together and sets `lastMessageAt` and `notificationDueAt` to five minutes later (`inactivityDeadline`).

`closePatch` in `src/lib/chatbot/lifecycle.ts` moves an active row to `chat-email-pending`, increments `closureGeneration`, and records `MANUAL` or `INACTIVITY`. Inactivity close is conditional on `notificationDueAt` still being due, so a newer message wins the race. `sweepChat` performs the same close from the retry Lambda. The contact retry schedule in the template is `rate(5 minutes)`. The separate `rate(1 minute)` rule is `MarketingScheduleRule`, not the chatbot.

`reopenDecision` allows reopen for 30 days (`REOPEN_MS`). If the previous transcript was not sent, it decrements `closureGeneration` so that unsent closure is cancelled. `chat-email-sending` returns busy (`email_in_progress`). After 30 days the API returns `reopen_expired`.

Chat rows do not use contact statuses `pending`, `sending`, `sent`, or `failed`. **Code-level observation:** contact retry and admin enquiry queries that filter those statuses will not select chat rows. Chat rows also omit `expiresAt`, so they are not on the leads-table TTL.

## 4. API endpoint inventory

**Code-level observation.** The template adds the six routes to the existing `ContactHttpApi`, not a new gateway. Repository target for Demo, in `scripts/deployment-targets.mjs`:

- API id `0e6zpkvbkj`
- Contact URL `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact`
- Region `eu-west-2`
- Account `796174527529`

Chat URLs would be that host plus `/chat/...`. **Requires live verification** that API Gateway currently has those routes. This stage did not call the API.

Production contact API id in the same file is `k20xd6a2pd`, stack `occasionfun-co-uk-prod-contact`. **Requires live verification** that this stack was not updated.

There is no admin authorizer on the chat events in `template.yaml`. They are plain `POST` routes.

## 5. Database and data structure

**Code-level observation.** No new table. `createDynamoChatStore` in `infra/contact-api/src/chatbot-dynamo.ts` uses `LEADS_TABLE_NAME`.

Demo table name in source: `occasionfun-co-uk-leads`. Production: `occasionfun-co-uk-prod-leads`. Partition key `idempotencyKey`. Chat key is `chat#{conversationId}`. GSI `notification-due` on `notificationStatus` + `notificationDueAt`. `recordType` must be `"chat"`.

Stored fields include visitor name, email, phone, optional `companyName`, `tokenHash`, status, timestamps, `closureGeneration`, `emailedGeneration`, `emailAttemptCount`, optional `sendingOwner`, `visitorMessageCount`, and an ordered `messages` array (`messageId`, `role`, `content`, `createdAt`, `sequence`).

## 6. AI integration readiness

**Verified fact.** Default replies come from `composeEnquiryReply` in `src/lib/chatbot/respond.ts`, using facts from `src/lib/chatbot/knowledge.ts`. Knowledge categories are business identity, company relationship, services, technical capabilities, certificates, qualifications, policies, procurement, tender support, subcontracting, and enquiry process. Items are built from published company, service, and policy content. `lastReviewed` is null.

`defaultCompose` calls the model only when the draft is not `direct`. Injection, admin, existing-customer, and similar refusals are `direct: true` and are never sent to a model. `selectInference` in `src/lib/chatbot/inference.ts` rejects provider `cursor`, `cursor-agents`, and `cursor-sdk`. It accepts only `openai-compatible` with an `https` base URL, API key, and model, via `POST {baseUrl}/chat/completions`. None of `CHATBOT_INFERENCE_PROVIDER`, `CHATBOT_INFERENCE_BASE_URL`, `CHATBOT_INFERENCE_API_KEY`, or `CHATBOT_INFERENCE_MODEL` are set in the template, so the grounded composer is what runs.

`acceptModelReply` drops a model answer that mentions a system prompt, API key, SMTP, or a bearer token, and the grounded text is used instead. History passed to a future model would be the stored visitor and assistant turns plus the new message, with `inferenceSystemPrompt(draft.facts)` as the system text.

**Verified fact about Cursor.** The Cursor SDK (`@cursor/sdk` / `cursor-sdk`) runs coding agents with `Agent.prompt`, `Agent.create`, and `Agent.send`, locally or on a Cursor-hosted VM. It is not a chat-completions endpoint for a website backend. A Cursor dashboard or Cloud Agents key does not satisfy the four inference variables above. No other provider was substituted.

To use a live model later, the four variables would be set on the contact and contact-retry functions, from a secret rather than the browser. The composer, `acceptModelReply`, and the direct-refusal path should stay in front of that call. That work is not part of this stage.

## 7. Email delivery

**Verified fact.** `sendChatMail` in `handler.ts` uses the same `smtpSettings()`, `SMTP_SECRET_ARN`, `SMTP_FROM`, and `SMTP_TO` as the contact form. The secret ARN in `scripts/deployment-targets.mjs` is `arn:aws:secretsmanager:eu-west-2:796174527529:secret:occasionfun-co-uk/contact/smtp-32Px2G`. The secret value was not read. `SMTP_TO` is the existing contact recipient list in `infra/contact-api/template.yaml`. It is not returned to the browser.

`transcriptText` and `transcriptHtml` include the conversation id, visitor details, optional company, times, closure reason, and the ordered transcript. HTML is escaped.

`CHATBOT_EMAIL_DELIVERY` is `"disabled"` on both contact functions. `deliver` returns immediately unless `emailDeliveryEnabled` is true, so SMTP is not called. Close still stores the row as `chat-email-pending`. `sweepChat` counts those as held and does not claim them.

When delivery is enabled, `claimEmailPatch` locks the row for 90 seconds, stops after 6 attempts, and `emailSentPatch` records `emailedGeneration` so the same closure is not sent twice. A send error calls `emailRetryPatch` and leaves the transcript on the item. Contact-form `sendMail` is a separate function and was not edited for chatbot content.

No email was sent in this stage.

## 8. Admin authentication and authorization

**Verified fact.** Admin API code is separate. `infra/admin/src/config.ts` exports `ADMIN_GROUP = "admin"` and reads `COGNITO_REGION`, `COGNITO_USER_POOL_ID`, and `COGNITO_CLIENT_ID`. Demo ids in `deployment-targets.mjs` are pool `eu-west-2_Pw5MnHIuu` and client `2coqaaar11pbtkrmqb7geprem9`. The frontend admin base is `NEXT_PUBLIC_ADMIN_API_BASE` (`src/lib/admin/api.ts`). Demo source value is `https://0yjlr5feea.execute-api.eu-west-2.amazonaws.com`.

`decide` in `infra/admin/src/authorize.ts` verifies a Cognito bearer JWT and requires the `admin` group. Missing or invalid tokens are `unauthorized`. A valid user without that group is `forbidden` / `missing_admin_group`. `authorizerResponse` turns allow into `hasAdmin: "true"`, forbidden into `isAuthorized: false`, and unauthorized into `errorMessage: "Unauthorized"`. `adminAccess` in `routes.ts` maps a missing `hasAdmin` claim to HTTP 401 and any other value to HTTP 403.

Chat routes do not call `decide`, `handleAdminApi`, or the admin base URL. A visitor using the chatbot does not receive an admin token. **Code-level observation:** chatbot requests cannot pass the admin authorizer because they never reach it. **Requires live verification** of a real 401/403 on the admin API; this stage did not send those requests.

## 9. Demo and Production deployment status

**Code-level observation.**

| Item | Demo source | Production source |
| --- | --- | --- |
| Stack | `occasionfun-co-uk-contact` | `occasionfun-co-uk-prod-contact` |
| Contact Lambda | `occasionfun-co-uk-contact` | `occasionfun-co-uk-prod-contact` |
| Retry Lambda | `occasionfun-co-uk-contact-retry` | `occasionfun-co-uk-prod-contact-retry` |
| Leads table | `occasionfun-co-uk-leads` | `occasionfun-co-uk-prod-leads` |
| HTTP API | `0e6zpkvbkj` | `k20xd6a2pd` |
| `CHATBOT_ENABLED` | `"true"` when `IsProduction` is false | `"false"` |
| `CHATBOT_EMAIL_DELIVERY` | `"disabled"` | `"disabled"` |
| Site | `https://demo.d2oib89bmco9su.amplifyapp.com` | `https://occasionfun.co.uk` |

`scripts/assert-safe-change-set.mjs` allows the six new chat route permissions only when the environment is `demo`.

**Requires live verification.** This stage did not describe the live stacks. The working tree contains the chat routes and is not committed. Hosted Demo and Production therefore cannot be assumed to be running this code. A later Demo release would need a contact-stack update for the Lambda and the six routes, plus an Amplify release of the frontend commit. Production should stay undeployed. No inference variables and no email-enablement change are required for the current grounded, non-email behaviour.

## 10. Privacy and compliance gaps

**Verified fact.** The chatbot collects name, email, phone, and optional company name, plus message text. The browser stores the conversation id and token. The leads table stores the personal details and the transcript. The email body would include those fields if delivery were enabled. It is not enabled.

`src/app/privacy/page.tsx` and `src/app/cookies/page.tsx` are drafts. They describe the contact form and optional analytics. They do not describe chatbot storage, transcript email, or a chatbot retention period. Chat rows do not set `expiresAt`. No retention period or lawful basis was added. Cookie consent is not treated as permission to start a chat.

## 11. Tests and results

**Verified fact.** This stage:

- `npx tsc --noEmit` passed.
- `npx vitest run tests/cookie-consent-ui.test.tsx tests/cookie-chat-launcher.test.tsx tests/chatbot-ui.test.tsx` passed: 3 files, 28 tests.

The delay test advances `CONSENT_PROMPT_DELAY_MS - 1` and expects no dialog, then 1 millisecond and expects the dialog. The constant is 2000. The remount test still checks that a remount continues the remaining time instead of starting another full delay.

On the local site, with consent storage cleared, the cookie dialog was present and no consent record was stored. A precise wall-clock measurement of the 2 second wait was not captured: the check ran after the dialog was already open. A saved-choice reload was not completed because the browser tab closed. The fake-timer tests are the timing evidence.

Existing chatbot HTTP tests in `infra/contact-api/test/chatbot.test.ts` were not re-run because chatbot backend code was not changed.

## 12. Files inspected

Frontend: `EnquiryChat.tsx`, `SiteChrome.tsx`, `src/lib/chatbot/endpoint.ts`, `copy.ts`, `visitor.ts`, `respond.ts`, `knowledge.ts`, `inference.ts`, `lifecycle.ts`, `types.ts`, `transcript.ts`, `CookieBanner.tsx`, `src/app/privacy/page.tsx`, `src/app/cookies/page.tsx`.

Backend: `infra/contact-api/src/chatbot.ts`, `chatbot-dynamo.ts`, `handler.ts`, `template.yaml`, `infra/admin/src/authorize.ts`, `authorizer.ts`, `routes.ts`, `config.ts`.

Deployment and SDK: `scripts/deployment-targets.mjs`, `scripts/assert-safe-change-set.mjs`, Cursor SDK skill for `@cursor/sdk`.

## 13. Files changed in this stage

- `src/components/cookies/CookieBanner.tsx` — `CONSENT_PROMPT_DELAY_MS` from 3000 to 2000.
- `tests/cookie-consent-ui.test.tsx` — the delay description and the remount wait now follow that constant.
- `OCCASIONFUN_CHATBOT_STAGE1_TECHNICAL_AUDIT.md` — this report.

Chatbot components, launcher position, bounce animation, consent schema, and backend files were not edited.

## 14. Outstanding questions and blockers

- **Requires live verification:** whether Demo API `0e6zpkvbkj` and Lambda `occasionfun-co-uk-contact` currently include `/chat/*` and `CHATBOT_ENABLED=true`.
- **Requires live verification:** whether Production stack `occasionfun-co-uk-prod-contact` has been left unchanged.
- The hosted Demo frontend will not show this widget until a commit is released by Amplify. The working tree is uncommitted.
- The current chatbot unavailable error was not diagnosed, by instruction.
- No approved inference credential exists. A Cursor key cannot fill that gap.
- Transcript email stays off until `CHATBOT_EMAIL_DELIVERY` is explicitly enabled.
- Privacy wording for chatbot storage and retention is still a legal decision. No period was invented.

## 15. Recommended Stage 2 investigation

Do not start from the model or the email flag.

1. Reproduce the unavailable message and record the exact UI string, HTTP status, and URL.
2. Check whether `NEXT_PUBLIC_CONTACT_ENDPOINT` is present in that build and ends with `/contact`. An empty base shows “Enquiry chat is not available from this page” before any request.
3. If a request is sent, check CORS on `0e6zpkvbkj` and whether the browser origin is allowed. Localhost is not in the Demo origin list in `deployment-targets.mjs`.
4. If the hosted Demo API returns 404, check whether the live Lambda has `CHATBOT_ENABLED=true` and whether the six routes exist. Source alone does not prove that.
5. Only after the request path works, decide whether a grounded reply is enough or whether an approved HTTPS chat-completions credential should be added. Do not use a Cursor agent key for that call.

## Git status

Branch `demo...origin/demo`. No commit, push, or deployment was made in this stage.

The working tree already contained a large amount of unrelated modified and untracked work, including marketing, analytics, admin, and the earlier chatbot implementation. This stage’s intended edits are the cookie delay, the cookie timing test, and this audit file. `git status` shows those among many other uncommitted paths. Nothing was staged or committed.
