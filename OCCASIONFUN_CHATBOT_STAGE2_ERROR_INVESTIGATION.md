# OccasionFun chatbot Stage 2 error investigation

Date: 29 November 2026
Branch: `demo` (tracks `origin/demo`)
This stage did not change chatbot behaviour, environment files, or AWS. No conversation was created and no email was sent.

Labels: **Confirmed**, **Probable**, **Not verified**, **Blocked by missing access**.

## 1. Exact source of the error message

**Confirmed.** The sentence appears in one place:

`src/components/chat/EnquiryChat.tsx`, function `startChat`, lines 171–173.

```171:173:src/components/chat/EnquiryChat.tsx
    if (!base) {
      setErrors({ form: "Enquiry chat is not available from this page." });
      return;
    }
```

It is rendered only while the start form is visible, at lines 330–333, as a `role="alert"` paragraph. `base` is `chatbotApiBase()` at line 84. That function is `src/lib/chatbot/endpoint.ts` lines 1–5:

```1:5:src/lib/chatbot/endpoint.ts
export function chatbotApiBase(contactEndpoint = process.env.NEXT_PUBLIC_CONTACT_ENDPOINT ?? ""): string {
  const trimmed = contactEndpoint.trim().replace(/\/$/, "");
  if (!trimmed.endsWith("/contact")) return "";
  return trimmed.slice(0, -"/contact".length);
}
```

The message is not used for network failure, HTTP status codes, malformed JSON, or a missing token. Those paths use different sentences (section 3).

## 2. Frontend-to-backend request flow

**Confirmed** from source, and **confirmed** in the local browser for the failing path.

1. `SiteChrome` renders `EnquiryChat` on public pages. The launcher click at lines 417–421 toggles `open`. It does not check the API base.
2. With no `occasionfun-enquiry-chat` session, the panel shows the greeting and the name, email, phone, and company form. Opening the panel does not call the API.
3. Submit runs `startChat`. Zod validation runs first (`visitorDetailsSchema`). Invalid fields stop here with field errors.
4. If validation passes and `chatbotApiBase()` is `""`, lines 171–173 set the alert and return. `postJson` is not called.
5. Only a non-empty base continues. The request would be `POST ${base}/chat/conversations` with `content-type: application/json`, `credentials: "omit"`, and the parsed visitor object (`name`, `email`, `phone`, `companyName`, `companyWebsite: ""`).
6. A thrown `fetch` (including a CORS failure) is caught at lines 191–192 and shows “The conversation could not be started. Check your connection and try again.”
7. A response that is not OK, or that has no `token` and `conversation`, shows “Those details could not be accepted…” unless the body includes `errors`.
8. Success writes `{ conversationId, token }` to `occasionfun-enquiry-chat` and shows the returned messages.
9. Later routes (`/chat/history`, `/chat/messages`, `/chat/sync`, `/chat/end`, `/chat/reopen`) also return immediately when `base` is empty. They do not show this sentence.

The local reproduction reached step 4. There was no request URL, no HTTP status, and no response body.

## 3. All conditions that trigger this exact error

**Confirmed.** There is one condition: `startChat` has valid visitor details and `chatbotApiBase()` returns `""`.

`chatbotApiBase()` returns `""` when `NEXT_PUBLIC_CONTACT_ENDPOINT` is missing, blank, or does not end with `/contact` after trimming and removing one trailing slash. `https://host/contact/` is accepted and becomes `https://host`. `https://host/contact/extra` is rejected.

These do **not** show this sentence:

| Condition | Message |
| --- | --- |
| Invalid name, email, or phone | Field alerts from `formatVisitorErrors` |
| Existing session in `occasionfun-enquiry-chat` | Message composer. `startChat` is not mounted |
| `fetch` throws, including CORS | “The conversation could not be started. Check your connection and try again.” |
| HTTP error or body without `token` and `conversation` | “Those details could not be accepted…” or `body.errors` |
| History, send, end, or reopen while the base is empty | No request and no alert of this text |
| Cookie consent missing or present | Does not change `base`. The modal can block the click while it is open |

**Confirmed** in the browser: a stored essential consent did not remove the alert, and a stored synthetic session hid the start form so the alert was absent. Invalid details produced the three field messages and not this sentence. `console.error` was not called.

## 4. Local environment findings

**Confirmed.**

- `.env`, `.env.development`, and `.env.development.local` are absent.
- `.env.local` exists. Its public keys are `NEXT_PUBLIC_COGNITO_REGION`, `NEXT_PUBLIC_COGNITO_POOL_ID`, `NEXT_PUBLIC_COGNITO_CLIENT_ID`, and `NEXT_PUBLIC_ADMIN_API_BASE`. `NEXT_PUBLIC_CONTACT_ENDPOINT` is not set. Values were not printed.
- `.env.example` tells a local developer to leave `NEXT_PUBLIC_CONTACT_ENDPOINT` empty. Next.js inlines that empty value into the client.
- `scripts/amplify-public-env.mjs` `resolvePublicEnv` fills the Demo endpoint only when the Amplify branch is `demo`. A local `next dev` process does not run that script.
- Demo source endpoint, `scripts/deployment-targets.mjs`: `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact`. Production source endpoint is a different host, `k20xd6a2pd`. Production was not queried.
- `tests/chatbot-ui.test.tsx` line 51 stubs `https://demo.example.com/contact`, so the UI tests never exercise the empty-base branch.

`http://localhost:3000/` returned HTTP 200 during this investigation.

## 5. Six-route contract comparison

**Confirmed** in source. The frontend and `handleChat` agree on method, path, JSON content type, and body fields. The deployed Demo API does not contain the routes (section 7).

| Route | Frontend | Backend `handleChat` | Success | Error bodies |
| --- | --- | --- | --- | --- |
| `POST /chat/conversations` | visitor fields, honeypot `""` | `createConversation` | 201 `{ ok, token, conversation }` | 400 `invalid_visitor`, 415 `unsupported_media`, 413 `too_large`, 400 `invalid_json` |
| `POST /chat/messages` | session, `message`, `clientMessageId` | `postMessage` | 200 `{ ok, conversation }` | 400 `invalid_message`, 404 `not_found`, 409 `closed` or `limit_reached`, 429 `rate_limited` |
| `POST /chat/history` | `{ conversationId, token }` | `readOrSync`, no close | 200 `{ ok, conversation }` | 404 `not_found` |
| `POST /chat/sync` | same | `readOrSync`, close if due | 200 `{ ok, conversation }` | 404 `not_found` |
| `POST /chat/end` | same | `endConversation` | 200 `{ ok, conversation }` | 404 `not_found`, 409 `closed` |
| `POST /chat/reopen` | same | `reopenConversation` | 200 `{ ok, conversation }` | 404 `not_found`, 409 `email_in_progress`, `reopen_expired`, or `closed` |

`handleChat` (`infra/contact-api/src/chatbot.ts` lines 260–277) returns 404 `{ ok: false, error: "not_found" }` when `CHATBOT_ENABLED` is not `"true"` or the method is not `POST`. A thrown handler error returns 500 `{ ok: false, error: "unavailable" }`. That JSON `error` field is not the sentence in the panel.

The token travels in the JSON body, not in a header. Later calls require a UUID and a token of at least 20 characters. The stored value is a SHA-256 hash. `publicConversation` returns `conversationId`, `status` (`ACTIVE` or `COMPLETED`), `emailDeliveryStatus`, `companyName`, and `messages` with `messageId`, `role`, `content`, and `createdAt`. Those names match the frontend `PublicConversation` type.

DynamoDB, in source only: `createDynamoChatStore` uses `LEADS_TABLE_NAME`, key `chat#{conversationId}`, and the `notification-due` index for the sweep. Create inserts one row. Messages append and update `lastMessageAt` and `notificationDueAt`.

Template CORS allows `POST` and `OPTIONS`, header `content-type`, and the Demo origins in `deployment-targets.mjs`. `http://localhost:3000` is not one of them. That would matter only after the base URL is set. It cannot cause this sentence, because the sentence is shown before `fetch`.

## 6. Local reproduction evidence

**Confirmed** on `http://localhost:3000/?stage2=2` with essential consent stored and chat storage cleared.

- Launcher opened the panel (`aria-expanded` became `true`).
- Synthetic name “Stage Two Tester”, email `stage2.synthetic@example.com`, and phone `07700900123` were submitted.
- The alert text was exactly `Enquiry chat is not available from this page.`
- The wrapped `window.fetch` list was empty. Performance resource entries contained no `/chat` or `execute-api` URL.
- No browser console error was recorded on the later session and validation checks.
- A synthetic session showed the message box and no alert, and still made no request.
- Invalid name, email, and phone showed the three field alerts only.

No local Lambda was running. Backend logs were not available.

The hosted Demo homepage HTML at `https://demo.d2oib89bmco9su.amplifyapp.com/` does not contain “Ask OccasionFun” or this sentence. **Probable:** the published Demo site does not include this widget, because the chatbot files are still untracked. The JS bundles were not downloaded one by one, so that hosted check is limited to the document HTML.

## 7. Demo AWS verification

**Confirmed.** Caller account `796174527529`, region `eu-west-2`. Read-only. Production was not queried. No POST was sent, so no chat row was written and CloudWatch was not searched for a test request.

API `0e6zpkvbkj` (`occasionfun-co-uk-contact`) has one route: `POST /contact` → `integrations/zd8biu4`. None of the six `/chat/*` routes exist.

`GET https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/chat/conversations` returned HTTP 404 `{"message":"Not Found"}`. That body is API Gateway’s missing-route response, not the Lambda body `{ "ok": false, "error": "not_found" }`.

`OPTIONS` with the Demo origin returned 204 and `access-control-allow-origin` for that origin, methods `OPTIONS,POST`, header `content-type`. The same preflight with `Origin: http://localhost:3000` returned 204 and did not echo that origin.

Live CORS origins are `https://occasionfun.co.uk`, `https://www.occasionfun.co.uk`, `https://d2oib89bmco9su.amplifyapp.com`, and `https://demo.d2oib89bmco9su.amplifyapp.com`.

Lambda `occasionfun-co-uk-contact`, last modified `2026-11-16T10:35:21Z`, runtime `nodejs24.x`, handler `handler.handler`. Environment names present: `LEADS_TABLE_NAME`, `LEAD_RETENTION_DAYS`, `NOTIFICATION_SUBJECT_PREFIX`, `SMTP_SECRET_ARN`, `SMTP_FROM`, `SMTP_TO`. `CHATBOT_ENABLED` and `CHATBOT_EMAIL_DELIVERY` are absent. `LEADS_TABLE_NAME` is `occasionfun-co-uk-leads`. Secret values were not read.

Table `occasionfun-co-uk-leads` is `ACTIVE`, partition key `idempotencyKey`.

## 8. Confirmed root cause

The panel shows this sentence because the local client has no usable contact endpoint. `NEXT_PUBLIC_CONTACT_ENDPOINT` is unset, `chatbotApiBase()` returns `""`, and `startChat` returns before any HTTP request.

The missing Demo routes are a separate, confirmed deployment gap. They do not produce this sentence. Once a base URL is present, a missing route would be an HTTP 404 and the panel would show “Those details could not be accepted…”. A browser CORS block would show “The conversation could not be started…”.

## 9. Contributing issues

- **Confirmed.** `.env.example` says to leave the contact endpoint empty locally, and Amplify’s Demo fallback is not applied by `next dev`.
- **Confirmed.** UI tests stub a valid endpoint, so they do not fail when the local variable is missing.
- **Confirmed.** Demo API Gateway has only `POST /contact`. The six chat routes exist in `infra/contact-api/template.yaml` and are not deployed. The live Lambda has no `CHATBOT_ENABLED`.
- **Confirmed.** Localhost is not a Demo CORS origin, so a later local browser call to the Demo API would fail before the Lambda.
- **Probable.** The published Demo site does not yet contain the widget, because the chatbot source is uncommitted. HTML evidence only.

## 10. Recommended minimal fix

Do not treat an environment edit as enough for a working chat.

1. Keep this sentence, or make it explicit that the contact endpoint is not configured. The current check is the right gate.
2. For a local Demo session, set `NEXT_PUBLIC_CONTACT_ENDPOINT` to `https://0e6zpkvbkj.execute-api.eu-west-2.amazonaws.com/contact` and restart `next dev`. That removes this sentence. It does not make chat succeed.
3. To make Demo chat succeed, deploy the existing contact-stack chat routes and Lambda to Demo only, with `CHATBOT_ENABLED=true` and `CHATBOT_EMAIL_DELIVERY` left `disabled`. Add `http://localhost:3000` to CORS only if local browser calls are required. Then release a frontend build whose public endpoint ends with `/contact`.
4. Add one UI test that leaves `NEXT_PUBLIC_CONTACT_ENDPOINT` empty and expects this alert, so the local failure stays visible.

None of that was done in this stage.

## 11. Risks and regression tests

- Deploying the template also carries the other uncommitted contact-stack changes. A chat-only change set needs a separate review.
- Enabling `CHATBOT_EMAIL_DELIVERY` would send transcripts. Leave it disabled.
- Production `CHATBOT_ENABLED` is `"false"` in the template. Do not deploy this stack to Production as part of the fix.
- A localhost CORS origin must not be copied into the Production origin list.
- After a fix, test: empty endpoint still shows this sentence; a valid endpoint posts to `/chat/conversations`; a 404 does not show this sentence; an existing session does not show it; contact `POST /contact` still works.

## 12. Items requiring further approval

- Approval to put the Demo contact URL in local `.env.local`.
- Approval to deploy the six routes and updated contact Lambda to Demo.
- Approval to add a localhost CORS origin, if local browser calls are required.
- Approval to commit and release the frontend. Amplify will not show the widget until that happens.
- No approval is needed to keep transcript email disabled.

## Files changed

`OCCASIONFUN_CHATBOT_STAGE2_ERROR_INVESTIGATION.md` was created. No application, environment, or AWS file was edited. No temporary file was left behind.

## Tests executed

No automated suite was re-run. Chatbot code was not changed. The evidence is the browser reproduction and the read-only AWS calls above.

## Git and deployment

No commit, push, deployment, or AWS modification was made. Production was not queried.
