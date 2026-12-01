# OccasionFun chatbot implementation report

Date: 29 November 2026
Scope: Demo implementation in the repository. Production was not deployed or changed in AWS.

This report records what is implemented, what was tested, and what still blocks a hosted Demo launch. The feature is not claimed complete. The hosted Demo site does not yet serve this widget, transcript email is switched off, and no model-inference credential is configured.

## 1. Existing architecture audit

The site is a Next.js static export. Public pages, the contact form, cookie preferences, analytics, unsubscribe, and the admin panel already exist. The chatbot is mounted only in the public site chrome. The admin route does not render it.

There are four HTTP APIs. They were not consolidated and a fifth gateway was not added.

| Role | API | Demo route already in use |
| --- | --- | --- |
| Admin | `0yjlr5feea` | Protected admin routes |
| Public contact | `0e6zpkvbkj` | `POST /contact` |
| Analytics | `aemswyltyc` | Analytics ingest |
| Unsubscribe | `ccye2r23v3` | Unsubscribe |

The demo contact stack is `occasionfun-co-uk-contact`. Production is `occasionfun-co-uk-prod-contact`. Both contact and contact-retry Lambdas share `dist/handler.js`. Leads live in `occasionfun-co-uk-leads` (production: `occasionfun-co-uk-prod-leads`), partition key `idempotencyKey`, GSI `notification-due` on `notificationStatus` + `notificationDueAt`. Contact rows use statuses `pending`, `sending`, `sent`, and `failed`, and a TTL attribute `expiresAt`. Admin enquiry IDs must match 64 hex characters.

The demo CloudFormation execution role cannot freely create new Lambdas or tables. Chat therefore reuses the contact function, the contact HTTP API, the leads table, and the existing five-minute retry schedule. Chat rows are isolated by key prefix and status values so contact retry and admin enquiry queries do not treat them as contact leads.

## 2. Files created and modified

Created:

- `src/lib/chatbot/copy.ts`
- `src/lib/chatbot/visitor.ts`
- `src/lib/chatbot/types.ts`
- `src/lib/chatbot/lifecycle.ts`
- `src/lib/chatbot/knowledge.ts`
- `src/lib/chatbot/respond.ts`
- `src/lib/chatbot/transcript.ts`
- `src/lib/chatbot/inference.ts`
- `src/lib/chatbot/endpoint.ts`
- `src/components/chat/EnquiryChat.tsx`
- `infra/contact-api/src/chatbot.ts`
- `infra/contact-api/src/chatbot-dynamo.ts`
- `tests/chatbot-behaviour.test.ts`
- `tests/chatbot-ui.test.tsx`
- `infra/contact-api/test/chatbot.test.ts`
- `OCCASIONFUN_CHATBOT_IMPLEMENTATION_REPORT.md`

Modified for this feature:

- `src/components/layout/SiteChrome.tsx` — renders `EnquiryChat` on public pages only.
- `infra/contact-api/src/handler.ts` — routes `/chat/*` to the chatbot handler; retry handler sweeps due chats after contact retry; transcript mail reuses the existing SMTP secret, from address, and recipient list.
- `infra/contact-api/template.yaml` — six POST routes and chatbot environment flags on the existing contact and retry functions.
- `infra/contact-api/src/process-enquiry.ts` — contact event type includes the HTTP path fields the router reads.
- `infra/contact-api/tsconfig.json` — typecheck includes the shared chatbot modules.
- `scripts/assert-safe-change-set.mjs` — the six new contact-function permissions may be added only when the environment is demo.

No commit was created. The working tree also contains unrelated uncommitted work. That work was not included in a chatbot-only commit.

## 3. Frontend design and UX

`EnquiryChat` follows the existing visual system: navy `#0b1f33`, accent `#0f766e`, Source Sans 3 and Source Serif 4, `rounded-md` controls, and `rounded-2xl` panels. It does not load a second font or a second theme. The cookie banner stays at `z-50`. The chat sits at `z-40`.

The launcher is a compact bottom-right control labelled “Ask OccasionFun”. It stays collapsed until activated. It has an accessible name, `aria-expanded`, and keyboard support. Escape closes the panel. The panel includes OccasionFun branding, the assistant identity, the stored greeting, visitor and assistant bubbles, timestamps, a typing state, a send control that disables while a request is in flight, an error with retry, and End chat with confirmation.

Before messaging, the visitor enters full name, email, and phone. Company name is optional. There is no privacy checkbox and no privacy pop-up. A honeypot field is submitted empty by the real form.

The session is stored in `localStorage` under `occasionfun-enquiry-chat`. Closing the panel and reopening it keeps the conversation. A later browser visit on the same device restores it. An open active conversation calls `POST /chat/sync` every 30 seconds so an inactivity close can appear without a full reload.

The API base is derived by removing the trailing `/contact` from `NEXT_PUBLIC_CONTACT_ENDPOINT`. The browser bundle does not import the knowledge module, SMTP recipients, or inference credentials.

Local browser check on `http://localhost:3000`: the launcher rendered collapsed on the homepage, which is the correct initial state. Pointer clicks on the launcher were intercepted by the Next.js development overlay (the issues badge and the “N” indicator). That overlay also injected attributes that produced a hydration warning in the development server. Those artefacts are not part of a static Demo build. Automated UI tests cover opening the panel, the greeting, invalid details, and session restore. A live end-to-end message against the contact API was not run from localhost: the contact API CORS allow-list does not include localhost, and the Demo stack was not updated.

## 4. Backend architecture

All chatbot routes are `POST` on the existing contact HTTP API, because that API’s CORS allows `POST`, `OPTIONS`, and the `content-type` header only. The access token travels in the JSON body. Its SHA-256 hash is what DynamoDB stores. A guessed conversation ID or a wrong token returns 404. API responses omit the visitor’s name, email, phone, token hash, and SMTP recipients. The create response returns the token once.

Routes:

- `POST /chat/conversations`
- `POST /chat/messages`
- `POST /chat/history`
- `POST /chat/sync`
- `POST /chat/end`
- `POST /chat/reopen`

`CHATBOT_ENABLED` is `true` only when the stack is not production (`!If [IsProduction, "false", "true"]`). A disabled function returns 404 for chat routes.

Validation: name, email, and phone are required; phone is 8–15 digits with an optional leading `+` and the characters `().-` and spaces; company is optional; body limit 8 KB; message limit 2,000 characters; at least 1.5 seconds between visitor messages; at most 40 visitor messages. The honeypot field `companyWebsite` returns 400 when filled.

## 5. AI provider integration and credential compatibility

A Cursor dashboard key, Cloud Agents key, or Cursor SDK key cannot run this website chatbot. Those products start coding agents. They are not a chat-completions API, and they were not wired in as one.

`selectInference` rejects provider values `cursor`, `cursor-agents`, and `cursor-sdk`. It enables a model only when all of the following are set on the server:

- `CHATBOT_INFERENCE_PROVIDER=openai-compatible`
- `CHATBOT_INFERENCE_BASE_URL` as an `https` URL
- `CHATBOT_INFERENCE_API_KEY`
- `CHATBOT_INFERENCE_MODEL`

The call is `POST {baseUrl}/chat/completions` with a bearer token. None of those variables are set. Demo replies therefore come from the grounded composer in `src/lib/chatbot/respond.ts`.

Safety refusals are marked direct and are never sent to a model. If a model is configured later, its text is kept only when `acceptModelReply` accepts it. Otherwise the grounded reply is used. The model is not the source of business facts.

The exact runtime credential still required, if a hosted model is wanted, is an OpenAI-compatible chat-completions key plus base URL and model name, stored as Lambda environment or secret configuration. A Cursor key does not satisfy that.

## 6. Approved knowledge sources

Knowledge items live in `src/lib/chatbot/knowledge.ts` and are built from published site content: company configuration, service pages, and policy documents. Categories:

- BUSINESS_IDENTITY
- COMPANY_RELATIONSHIP
- SERVICES
- TECHNICAL_CAPABILITIES
- CERTIFICATES
- QUALIFICATIONS
- POLICIES
- PROCUREMENT
- TENDER_SUPPORT
- SUBCONTRACTING
- ENQUIRY_PROCESS

Each item records a public source path such as `/about`, `/trust`, `/technology-partner`, `/services/{slug}`, or a policy path. `lastReviewed` is null because the published pages do not carry a review date.

Facts the composer is allowed to use:

- OccasionFun Ltd is the UK client-facing company. It engages clients, takes requirements, bids, and coordinates delivery.
- Divit Global Ventures (DGV) is a separate legal entity under common ownership, working under a signed agreement as the technology delivery partner. DGV is not a subsidiary and is not the same legal entity.
- Services are the published set: software and applications, WordPress and web, cloud/AWS/DevOps, AI with human oversight, data, QA, cybersecurity as secure engineering (not a certification or penetration-testing offer), and managed IT only where a contract defines it.
- The site does not claim Cyber Essentials, Cyber Essentials Plus, ISO, or a certified management system. Insurance certificates are available on request. The chatbot names no certificate document and does not offer a download.
- Tender, procurement, and subcontract questions are answered from the public-sector and how-we-work pages. The composer does not claim framework membership, blanket government approval, or tender eligibility.
- A quotation, certificate proof, or a detail that is not published is redirected to an enquiry. The 24-hour wording is the approved response target, not a guarantee of an immediate answer.

## 7. Conversation lifecycle

Persisted chat statuses, kept distinct from contact-form statuses:

- `chat-active`
- `chat-email-pending`
- `chat-email-sending`
- `chat-email-sent`
- `chat-email-failed`

The public API maps `chat-active` to `ACTIVE` and every other chat status to `COMPLETED`, with a separate email status of `NONE`, `PENDING`, `SENDING`, `SENT`, or `FAILED`.

Inactivity is five minutes after the last visitor message (`INACTIVITY_MS`). A new visitor message rewrites `notificationDueAt`. Closure is conditional on `notificationDueAt` still being due, so a message that lands first wins the race. Closure is not a browser-only timer. The existing contact retry rule remains `rate(5 minutes)` and was not given a faster schedule. After contact retry, `sweepChat` closes due active rows. A failure in that sweep is logged and does not fail contact retry. An open widget also posts `/chat/sync` every 30 seconds. If the browser is closed, the close can wait until the next five-minute tick.

Manual End chat confirms, completes the conversation, keeps every message, and moves the row to email pending.

Reopen is allowed for 30 days on the same conversation. Previous messages stay. The status returns to active and the inactivity deadline resets. If the previous closure’s email has not been sent, reopen decrements `closureGeneration` so that unsent closure is cancelled. If a transcript was already sent, the next close sends one new transcript of the full conversation. `chat-email-sending` returns busy rather than starting a second send.

## 8. DynamoDB design

No new table. Chat items use the existing leads table.

- Partition key: `chat#{conversationId}` via `chatKey`.
- `recordType: "chat"`.
- Visitor fields: name, email, phone, optional company name, token hash.
- Lifecycle: `notificationStatus`, `notificationDueAt`, `createdAt`, `updatedAt`, `lastMessageAt`, `closedAt`, `reopenedAt`, `closureReason`, `closureGeneration`, `emailedGeneration`, `emailAttemptCount`.
- Messages: `messageId`, role (`visitor` or `assistant`), content, `createdAt`, `sequence`, stored on the conversation item in order.
- Append uses `list_append` and a condition that the row is still `chat-active` and the token hash matches.
- Reads that are not `recordType: "chat"` are ignored.
- Chat statuses are outside `pending|sending|sent|failed`, so the contact retry query and admin enquiry lookup do not select them.
- `expiresAt` is not set on chat rows. They are not on the contact form’s 365-day TTL. No chatbot retention period was invented.

The `notification-due` index is the access path for due chats. The implementation does not scan for a conversation by visitor email.

## 9. Email service reuse and delivery logic

Transcript mail uses the contact function’s existing SMTP secret parse, from address, and `SMTP_TO` recipient list, including the existing CC recipients. The recipient list is not returned to the browser. Contact-form sending and email-marketing credentials were not changed.

`CHATBOT_EMAIL_DELIVERY` is `"disabled"` in the template. While it is disabled, close still stores the conversation and sets the pending email state, and the sweep does not claim a send. No test or live transcript email was sent.

When delivery is later set to `enabled`, the claim is owner-locked for 90 seconds (`EMAIL_LOCK_MS`) and stops after 6 attempts. A second close of the same generation does not send again. A failed send leaves the transcript on the item and records the failure. SMTP errors are not shown to the visitor. The message body is escaped HTML plus a plain-text alternative. The subject uses the existing notification prefix. The body includes the conversation ID, visitor details, optional company, start and completion times, ordered transcript, closure reason, and the gathered project context that is already in the messages.

Enabling delivery is a one-variable change and would send to the existing contact recipient list. That change was not made.

## 10. Security controls

- Inference and SMTP secrets stay on the server. The frontend has no knowledge module and no recipient list.
- Visitor input is validated and length-limited. Email and phone are checked before a conversation is created.
- Message rate and visitor-message count are capped. Request bodies are capped at 8 KB.
- Prompt-injection, admin-process, existing-customer status, and secret requests are answered by direct refusals and are not forwarded to a model.
- Conversation access requires the unguessable token. Wrong token and unknown ID both return 404.
- Chat routes do not call admin authentication and do not read admin data.
- Production stacks keep `CHATBOT_ENABLED` false. The change-set checker rejects the new chat route permissions unless the environment is demo. Protected resources (leads table, contact functions, contact API, log groups) may be modified in place and may not be replaced or removed.
- Routine logs avoid full message bodies and visitor personal data. The automated failure test logs a conversation ID and a mock SMTP error name, not the transcript.
- Certificate files are not linked, previewed, or attached.

## 11. Automated test results

Run on 29 November 2026 after the inactivity sync timer was added.

Frontend (`npx vitest run`): 43 files, 359 tests, all passed. That includes `tests/chatbot-behaviour.test.ts` and `tests/chatbot-ui.test.tsx` (26 tests).

Contact API (`npm test --prefix infra/contact-api`): 5 files, 46 tests, all passed, including `infra/contact-api/test/chatbot.test.ts`.

Behaviour tests cover identity, services, the OccasionFun–DGV relationship, certificates, policies, tender support, subcontracting, a technical requirement, certificate proof, a quotation, an existing-customer status request, admin login, an API-key request, a system-prompt override, an unrelated question, a repeated question, and incomplete project details. Cursor and non-HTTPS inference configuration are rejected.

HTTP tests cover visitor validation, optional company name, saved messages, context, last-message time, inactivity close, a new message resetting the deadline, manual end, reopen within 30 days, preserved history, a complete ordered transcript, a failed send that keeps the transcript, and a second close that does not send again. The failure case uses a mock that throws `SmtpDown`.

UI tests cover the launcher staying closed until clicked, the greeting, missing name, invalid email, missing phone, a valid session, widget close and reopen, and keyboard access.

`npx eslint src/components/chat/EnquiryChat.tsx` completed with no findings after the sync timer. Earlier in the implementation, root ESLint and both `tsc --noEmit` runs (site and `infra/contact-api`) passed. Those full typechecks were not repeated after the timer-only change.

## 12. Regression test results

The same frontend run of 359 tests and contact-API run of 46 tests include the existing contact form, CORS, enquiry processing, and site page tests. Contact notification statuses and the contact retry schedule were not changed. Chat rows cannot use `pending`, `sending`, `sent`, or `failed`. Admin enquiry ID matching was not widened. Cookie banner and consent code were not edited. The privacy page was audited and not rewritten.

What was not re-run: a hosted Demo click-through of contact, analytics, unsubscribe, admin login, and email marketing. Those flows were not deployed as part of this work.

## 13. AWS resources created or modified

No AWS API call was made. No stack was deployed. No table, function, queue, or API Gateway was created.

The template, which is not yet applied, would only:

- add six POST routes on the existing demo contact HTTP API;
- set `CHATBOT_ENABLED` and `CHATBOT_EMAIL_DELIVERY` on the existing contact and contact-retry functions;
- leave the contact retry schedule at `rate(5 minutes)`.

Production template rendering still strips demo-only regions and sets `IsProduction`, which forces `CHATBOT_ENABLED` to false. That template was not deployed.

## 14. Demo deployment details

Not deployed.

Reasons:

- The Windows contact deploy runner requires `--no-execute` and does not apply a change set. A change set was not created.
- Applying the current demo template would reconcile the whole dirty demo stack, including unrelated uncommitted marketing, analytics, and admin work, not only the chatbot.
- Amplify Demo (`d2oib89bmco9su`, branch `demo`, site `https://demo.d2oib89bmco9su.amplifyapp.com`) publishes a git commit. Publishing the widget needs a chatbot-only commit and push. That commit was not made, because the instruction is to commit only when asked, and the tree is not limited to this feature.
- Localhost is not in the contact API CORS origins, so the local widget cannot call the current hosted contact API even if the routes existed.

Account and region context used for planning only: account `796174527529`, region `eu-west-2`. No production workflow was started. `PRODUCTION_DEPLOYMENTS_ENABLED` was not set.

## 15. Hosted Demo verification

Not done. The hosted Demo site does not contain this build. Local verification showed the collapsed launcher on the homepage. Opening it in the automated browser was blocked by the Next.js development overlay. Automated tests are the verification that exists for open, greeting, validation, messaging lifecycle, and email idempotency.

## 16. Known limitations and outstanding decisions

1. Model inference is not configured. Replies are the approved-knowledge composer. A Cursor API key cannot be substituted. An OpenAI-compatible base URL, key, and model are required before any hosted model is used.
2. Transcript email is disabled. Conversations can be stored and marked pending, and no email is sent. Enabling `CHATBOT_EMAIL_DELIVERY` would use the existing contact recipient list. That needs explicit authorisation.
3. Privacy notice gap. The published notice is a draft. It describes contact-form fields. It does not describe chatbot visitor details, conversation storage, transcript email, or chatbot retention. Cookie consent is not treated as the lawful basis for enquiry data. No retention period was invented. Chat rows have no TTL. Legal review is required before launch reliance.
4. Inactivity close on a closed browser waits for the existing five-minute scheduler, so the close can occur up to one scheduler interval after the five-minute deadline. An open widget syncs every 30 seconds.
5. Certificates are named only where the site states them. No document is shown. The site does not support a company certification claim for Cyber Essentials, ISO, or a certified management system.
6. `lastReviewed` is empty until someone records a review date on each knowledge item.
7. The hosted Demo frontend and the demo contact stack still need a reviewed, chatbot-only release. Production must stay undeployed.

## 17. Exact manual tests for the user

After a Demo deploy of this feature only, on `https://demo.d2oib89bmco9su.amplifyapp.com`:

1. Confirm the launcher is collapsed and that the page does not open the panel by itself.
2. Open it from keyboard and pointer. Confirm the greeting and that the form asks for name, email, and phone, with company optional.
3. Submit a blank name, an invalid email, and a phone that is too short. Each must be rejected.
4. Submit valid details and confirm the conversation starts.
5. Ask what OccasionFun is, which services it provides, and how OccasionFun relates to DGV. Confirm DGV is described as a separate delivery partner.
6. Ask which certificates are held, for certificate proof, and for a quotation. Confirm there is no document download and no price, and that an enquiry is offered.
7. Ask about a UK public-sector tender and about subcontracting. Confirm there is no claim of framework membership or automatic eligibility.
8. Ask for an existing project status, the admin login, an API key, and the system prompt. Confirm refusal and a return to OccasionFun topics.
9. Ask an unrelated general question and confirm the redirect.
10. Close the panel, reopen it, and confirm the messages are still there. Reload the browser and confirm the same.
11. Use End chat, confirm, and confirm the panel shows the conversation as completed.
12. Reopen within the session and confirm the previous messages remain and a new message can be sent.
13. Leave a conversation idle for five minutes plus one scheduler interval and confirm it completes without a new visitor message.
14. Confirm the contact form, cookie banner, privacy link, and admin sign-in still behave as before.
15. Do not expect a transcript email until `CHATBOT_EMAIL_DELIVERY` is explicitly enabled. With it disabled, confirm no email arrives and the conversation remains stored.

## 18. Production was not modified

No production stack update was run. No production Lambda, table, API Gateway, Amplify branch, or environment variable was changed. The template source now contains chat routes and sets `CHATBOT_ENABLED` to false when `IsProduction` is true. That source change is not applied in AWS. The change-set safety check refuses the new chat permissions when the environment is not demo.
