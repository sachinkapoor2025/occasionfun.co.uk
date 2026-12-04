# OccasionFun cookie consent and chatbot UI audit

Date: 29 November 2026
Mode: repository inspection only. No application code, packages, environment variables, AWS resources, Demo, or Production were changed.

Classifications used below:

- **CONFIRMED** — read directly from the current source.
- **LIKELY** — follows from that source, but this audit did not measure it in a browser.
- **UNKNOWN** — not decidable from the repository alone.

## 1. Executive summary

The cookie interface is a full-width bottom banner, not a modal and not a drawer. It appears after hydration when this browser has no valid version-1 choice. Visitors can keep using the site without choosing. There is no dismiss control that leaves the choice unset. “Essential only” and “Allow analytics” are the only choices. Later changes are on `/cookies`, not in the footer itself.

Optional page-view collection is first-party and starts only after “Allow analytics”. Rejecting analytics does not send that collector’s events. The separate aggregate measurement client does not read consent, but it sends nothing unless `NEXT_PUBLIC_ANALYTICS_MEASURE_URL` is set. The repository’s deploy checks refuse to set that variable.

The Ask OccasionFun launcher is not hidden by cookie consent. `EnquiryChat` does not read consent, and it is mounted on every public page. While the banner is on screen it covers the launcher: the banner is `fixed` at `z-50` across the bottom, and the launcher sits at `bottom-4 right-4` with `z-40`. After either a valid essential or analytics choice, the banner unmounts and the launcher is no longer covered by it.

The published cookie and privacy notices are drafts. They describe the consent-gated page-view collector. They do not describe the chatbot’s browser session or server transcript, the pending page-view session key, or the inactive aggregate measurement path.

## 2. Actual existing cookie architecture

**CONFIRMED.** Public chrome is assembled in `src/app/layout.tsx`, function `RootLayout`. Order inside `<body>`:

1. `AnalyticsCollector` (`src/components/analytics/AnalyticsCollector.tsx`)
2. `AggregateMeasure` (`src/components/analytics/AggregateMeasure.tsx`)
3. `SiteChrome` (`src/components/layout/SiteChrome.tsx`)
4. `CookieBanner` (`src/components/cookies/CookieBanner.tsx`)

`SiteChrome` renders `Header`, `main`, `Footer`, then `EnquiryChat`. On `/admin` it returns the page children only, so the chatbot is not mounted there. `CookieBanner` stays in the root layout, so the banner can still appear on admin pages.

Consent state lives in `src/lib/consent.ts`. The React hook is `useConsent` in `src/components/cookies/useConsent.ts`. It uses `useSyncExternalStore` with `getConsentSnapshot` on the client and `getServerConsentSnapshot` on the server. The server snapshot is the string `"server"`. `readConsentView` treats that as `ready: false` and `analyticsGranted: false`.

`CookieBanner` returns `null` unless `consent.ready` is true and either `outcome === "pending"` or `saveError === "save-incomplete"`. On the server, and on the first client render before the store snapshot, the banner is not in the tree. After hydration, a missing, legacy, invalid, or unreadable record shows the banner.

There is no delay timer. There is no separate customise modal. `CookiePreferences` in `src/components/cookies/CookiePreferences.tsx` is an in-page section on `src/app/cookies/page.tsx`, not a second overlay.

The footer does not embed preference buttons. `src/components/layout/Footer.tsx` renders `legalNav` from `src/config/navigation.ts`. That list links to `/privacy`, `/cookies`, `/terms`, and `/policies`. The settings controls are the two buttons inside `CookiePreferences` on the cookie notice page.

No Google Analytics, Google Tag Manager, or other third-party analytics script is referenced under `src`. A cookie UI test asserts that choosing analytics does not insert a `googletagmanager` script (`tests/cookie-consent-ui.test.tsx`).

## 3. Actual consent choices and their behaviour

**CONFIRMED.** `ConsentChoice` is `"essential"` or `"all"` (`createConsentRecord` in `src/lib/consent.ts`).

| Visitor action | Stored record | Banner | Analytics collector |
| --- | --- | --- | --- |
| No choice, empty storage, legacy record, invalid JSON, or unreadable storage | Unchanged, or unreadable | Shown | `isAnalyticsConsentGranted()` is false. `AnalyticsCollector` calls `collector.abandon()`. |
| Essential only | `value: "essential"`, `categories.analytics: false` | Hidden | Stays off. `clearAnalyticsIdentifiers()` removes the visitor and session ids. |
| Allow analytics | `value: "all"`, `categories.analytics: true` | Hidden | The next consent event and the next pathname effect call `collector.sync()`. |
| Save throws | Previous record kept | Stays open, with `CONSENT_SAVE_ERROR` | Stays off. |
| Analytics choice saved but the withdrawal flag cannot be cleared | Choice may be stored | Stays open (`save-incomplete`) | Stays off while the flag or in-memory block is active. |

There is no third “customise” category. Essential is always `true` in a valid record and cannot be switched off. Optional means the analytics category only.

Visitors can use the site before choosing. **CONFIRMED:** the banner does not set `aria-modal`, does not mark the rest of the page `inert`, and does not lock `document` scroll. Links and controls outside the banner remain in the tab order.

Visitors cannot dismiss the banner without a successful choice. **CONFIRMED:** `CookieBanner` has no close button and no Escape handler. A failed save keeps it open (`tests/cookie-consent-ui.test.tsx`).

Changing the choice later is **CONFIRMED** on `/cookies` through `CookiePreferences`. If the current outcome is `"analytics"`, “Essential only” calls `withdrawAnalytics`. Otherwise it calls `saveConsent("essential")`. “Allow analytics” always calls `saveConsent("all")`.

`CookieBanner` and `EnquiryChat` do not import each other. The chatbot does not read `useConsent` or `isAnalyticsConsentGranted`.

## 4. Consent persistence mechanism and expiry

**CONFIRMED.** The choice is not an HTTP cookie. `writeConsent` stores JSON in `localStorage` under `occasionfun-cookie-consent` (`CONSENT_STORAGE_KEY`).

A valid record is version `1` (`CURRENT_CONSENT_VERSION`), `value` of `"essential"` or `"all"`, `categories.essential === true`, a boolean `categories.analytics` that matches the value, and an ISO UTC `updatedAt`. A record without `version` is `"legacy"`. Any other mismatch is `"invalid"`. A storage read that throws is `"unreadable"`. Legacy, invalid, and unreadable records do not grant analytics, and the banner asks for a new choice.

There is no consent `max-age`, expiry field, or scheduled deletion. The record remains until the visitor clears site data, the key is removed, or a future version is no longer accepted by `validRecord`.

The same browser keeps the choice across Next.js client navigations and full reloads because both read `localStorage`. A different browser, private window, or cleared storage is a new pending state. The `storage` event in `subscribeConsent` updates other tabs on this origin.

Withdrawal uses a second key, `occasionfun-analytics-withdrawal-blocked` (`WITHDRAWAL_BLOCK_KEY`), only when replacing the consent record fails. The value is `"1"`. It stores no identifier. `isAnalyticsConsentGranted` returns false while that flag is present or while the in-memory `pageAnalyticsBlocked` flag is set. If both the record write and the flag write fail, `withdrawAnalytics` returns `"withdraw-unpersisted"`: analytics is off for the current page only, and a reload can restore the previous stored choice. The cookie notice describes this key.

Analytics identifiers:

- `occasionfun-analytics-visitor-id` in `localStorage`
- `occasionfun-analytics-session-id` in `sessionStorage`

They are created inside `buildPayload` in `src/lib/analytics/collector.ts`, which returns null unless a verified analytics consent record is present. Essential-only and `abandon()` remove the visitor id, the session id, and the pending payload key.

## 5. Analytics and visitor tracking implementation

**CONFIRMED.** Two clients exist. Only one is consent-gated.

### Individual page-view collector

`AnalyticsCollector` builds one module-level collector with `createPageCollector`. The endpoint is `process.env.NEXT_PUBLIC_ANALYTICS_COLLECT_URL`. The request is `POST` JSON, `credentials: "omit"`, `keepalive: true`, to that first-party URL. No third-party script is loaded.

`sync` records one page view per path after consent. `src/lib/analytics/collector.ts` function `buildPayload` sends:

- random `visitorId`, `sessionId`, and `eventId`
- `occurredAt`
- normalised `pagePath`
- `source` derived from UTM or referrer host (`campaign`, `direct`, `internal`, `search`, `social`, `referral`)
- `referrerHost` (host only, or `internal` after the first page in the tab)
- optional `utmSource`, `utmMedium`, `utmCampaign`, `utmTerm`, `utmContent` when they match a short safe pattern
- coarse `deviceCategory` and `browserCategory` computed in the browser from `navigator.userAgent`
- a copy of the consent record

The raw user agent, full URL query, and IP address are not fields in `canonicalPayload`. The collect Lambda `handleCollect` in `infra/analytics/src/handler.ts` does not read `sourceIp`. It stores the posted body through `ingestPageView`.

`normalisePagePath` in `src/lib/analytics/event-core.ts` drops `/admin` and any path not in the allow-list, so an admin URL does not become a stored page view. Server sanitising also requires `consentAccepted`.

Stored individual and aggregate analytics rows use `expiresAt` from `retentionInstant` / `expiresAtFromInstant` in `src/lib/analytics/dates.ts`: `RETENTION_SECONDS = 90 * 86400`, added to London midnight for a reporting day, or to the event instant. The cookie notice’s “up to 90 days” matches this constant. DynamoDB TTL deletion can lag after `expiresAt`; that lag is not described in the notice.

### Aggregate measurement client

`AggregateMeasure` calls `client.record()` on every pathname change. `createMeasureClient` in `src/lib/analytics/measure-client.ts` returns `"inactive"` when `NEXT_PUBLIC_ANALYTICS_MEASURE_URL` is empty, before it reads storage or calls `fetch`. The file states that this client does not read consent.

If that URL were set, `record` would `POST` `{ pagePath, landing }` with `referrerPolicy: "no-referrer"`. The server handler `handleMeasure` in `infra/analytics/src/measure.ts` would then derive country from `requestContext.http.sourceIp`, and source, device, and browser from the `referer` and `user-agent` headers. The IP itself is not logged (`infra/analytics/src/country.ts`).

`scripts/amplify-public-env.mjs` and `scripts/deploy-contact-stack-windows.mjs` throw if `NEXT_PUBLIC_ANALYTICS_MEASURE_URL` is set. **UNKNOWN** whether a live Amplify environment has that variable despite those guards. It is not in the repository’s committed public env for the intended Demo build.

### What is not tracking

Contact form, chatbot messages, and the consent record are operational storage, not the analytics collector. The chatbot key `occasionfun-enquiry-chat` (`CHAT_SESSION_KEY` in `src/lib/chatbot/endpoint.ts`) stores `conversationId` and `token` in `localStorage`. It is written when a conversation starts, regardless of the cookie choice.

Essential website functions are not classified as optional analytics. The contact form is described as essential in the cookie notice. The chatbot is not mentioned there. The analytics collector is the only optional category in the consent record.

Rejecting optional cookies drops new individual page views. `abandon` clears `occasionfun-analytics-pending-page-view` from `sessionStorage`. Events that were already accepted by the API remain until their `expiresAt`. The notice says that. Events never sent because consent was withheld are not queued for later.

## 6. Tracking behaviour before and after consent

**CONFIRMED** for the individual collector.

Before a valid analytics grant, including during the server render and while the banner is visible:

- `isAnalyticsConsentGranted()` is false.
- `AnalyticsCollector` calls `abandon()`, which aborts an in-flight collect request and removes the pending payload.
- `buildPayload` is not reached, so visitor and session ids are not created.
- Choosing “Allow analytics” in the banner test does not call `fetch` by itself (`tests/cookie-consent-ui.test.tsx`). Collection starts when `subscribeConsent` sees the grant and calls `sync`, or on a later pathname change while the grant is present.

After “Allow analytics”, each allowed path can send one page view. A later navigation in the same tab is marked `referrerHost: "internal"`. Returning to essential calls `withdrawAnalytics` or `saveConsent("essential")`, which clears the ids and causes `abandon`.

Before consent, the aggregate client still runs its effect, but with an empty endpoint it returns `"inactive"` and does not call `fetch`. **CONFIRMED** in `createMeasureClient`. **LIKELY** for the intended Demo and Production builds because the deploy scripts refuse the URL. If that URL were present, this client would send before any cookie choice. That path must stay unset. This audit does not recommend enabling it to recover page views.

No tracking script is injected ahead of the consent check. Both collectors are React effects, not blocking `<script>` tags in `RootLayout`.

## 7. Cookie Policy and Privacy Policy comparison

Both pages are labelled drafts and include `ReviewWarning`.

`src/app/cookies/page.tsx` matches the implementation on these points:

- Essential storage covers the consent record and is available without analytics.
- The choice is versioned local storage in this browser. An older unversioned choice does not grant analytics.
- Optional analytics is a first-party page view after consent, with page, time, coarse device and browser category, referring site name, and a random visitor reference.
- It states that Google Analytics, Google Tag Manager, and other third-party analytics are not used.
- Essential only stops further collection and removes the analytics references from the browser.
- Already stored analytics records are kept for up to 90 days. The code constant is 90 days. The notice does not mention possible DynamoDB TTL deletion delay.
- The inventory lists `occasionfun-cookie-consent`, `occasionfun-analytics-visitor-id`, `occasionfun-analytics-session-id`, and `occasionfun-analytics-withdrawal-blocked`.
- It says additional third-party cookies are not enabled.
- It does not state a reviewed lawful basis. That is explicit in the page, not an accidental omission.

Gaps between the notice and the code, as technical mismatches. Whether each needs new legal wording is a legal-review item, not a conclusion of this audit:

| Topic | Code | Notice |
| --- | --- | --- |
| Consent lifetime | No expiry. Lasts until cleared or the version is rejected. | Says the choice is stored in this browser. Does not state that it has no expiry. |
| `occasionfun-analytics-pending-page-view` | `sessionStorage` payload written only while sending an already consented page view. Removed on withdraw. | Not in the inventory. |
| `occasionfun-enquiry-chat` | `localStorage` conversation id and access token. Written without reading cookie consent. | Not listed. Essential copy mentions the contact form, not the chatbot. |
| Chat transcript on the server | Conversation row in the leads table. Chat rows do not set `expiresAt`. | Not described. |
| Aggregate client | Mounted, consent-blind, inactive unless a public measure URL exists. If active, the server would derive a country from the connection address. | Not described. The “no IP address” sentence matches the individual collector’s JSON body, not this inactive server path. |
| Cookie versus local storage | Nothing in this system sets `document.cookie` for consent. | The page title is “Cookie notice” and the banner says “Cookie preferences”, while the inventory correctly says local storage and session storage. |

`src/app/privacy/page.tsx` describes the contact form (name, organisation, work email, optional phone, enquiry type, message) and says the deployed contact service does not store an IP address for analytics or rate limiting. It describes optional analytics in similar terms to the cookie notice, including the 90-day expiry and the statement that the notice is a draft without a reviewed lawful basis, processor list, or international-transfer mechanism. It does not mention chatbot visitor details, conversation content, or transcript email. The privacy page says cookie consent is not asserted as a lawful basis for enquiry processing; the implementation also does not treat the analytics choice as permission to start a chat.

No retention period for chatbot records is stated in policy or code. This audit does not invent one.

## 8. Exact reason the chatbot launcher disappears

**CONFIRMED: the launcher is not gated by optional cookie consent.**

`EnquiryChat` (`src/components/chat/EnquiryChat.tsx`) has no consent import. `SiteChrome` always renders `<EnquiryChat />` for non-admin paths. A missing or essential-only choice does not unmount it.

**CONFIRMED: while the banner is mounted, it covers the launcher.**

Launcher wrapper, `EnquiryChat` return:

```tsx
<div className="pointer-events-none fixed bottom-4 right-4 z-40 flex flex-col items-end gap-3">
```

The button itself is `rounded-md bg-navy-900 px-4 py-3` with the label “Ask OccasionFun”. That is a compact rounded rectangle, not a circle.

Banner, `CookieBanner`:

```tsx
<div
  role="dialog"
  aria-label="Cookie preferences"
  className="fixed inset-x-0 bottom-0 z-50 border-t border-slate-200 bg-white/95 ..."
>
```

`z-50` paints above `z-40`. The banner is a later sibling in `RootLayout`, so it also wins at equal stacking. It spans the full width from the bottom of the viewport and uses an almost opaque background. The launcher occupies the bottom-right 1rem inset, inside that band. The banner does not use `pointer-events-none`, so it also takes hit testing. The launcher’s parent is `pointer-events-none`, but the button is `pointer-events-auto`; that does not raise it above the banner.

The banner is mounted only when the choice is still pending, or when `saveError === "save-incomplete"`. `tests/cookie-consent-ui.test.tsx` shows it hidden after a valid essential choice and after a valid analytics choice. So:

- No choice yet: banner visible, launcher covered. This is the state “optional cookies have not been accepted”.
- Essential only: banner gone, launcher not covered by the cookie UI. Optional analytics remains off, and the chatbot stays mounted.
- Allow analytics: banner gone, launcher visible, same as essential only for layout.
- Storage cleared: the pending state returns and the banner covers the launcher again.

**LIKELY:** on a short mobile viewport the banner stacks its copy and buttons vertically (`flex-col`, `sm:flex-row`), so it is taller and covers more of the bottom of the screen, including an open chat panel’s lower edge. The open panel is inside the same `z-40` wrapper, so the banner still paints over whatever part of the panel intersects the banner’s box. The top of a tall panel can remain visible above the banner. This audit did not measure those pixels in a browser.

Nothing else in the public tree hides the launcher based on consent. The Next.js development overlay can also cover the corner in `next dev`. That overlay is not part of the static site.

## 9. Chatbot component architecture

**CONFIRMED.**

- UI: `src/components/chat/EnquiryChat.tsx`, export `EnquiryChat`.
- Mount: `SiteChrome`, after `Footer`, skipped when `isAdminPanel` matches `/admin`.
- Session: `useSyncExternalStore` over `localStorage` key `occasionfun-enquiry-chat`. Server snapshot is `null`.
- API base: `chatbotApiBase()` in `src/lib/chatbot/endpoint.ts`, which strips a trailing `/contact` from `NEXT_PUBLIC_CONTACT_ENDPOINT`.
- Open state is React `useState(false)`. Nothing opens the panel on load.
- The panel is a `<section role="dialog" aria-modal="false">` with `aria-labelledby` pointing at the “OccasionFun” heading. Width is `min(24rem, 100vw - 2rem)`. Height is `min(36rem, 100dvh - 5.5rem)`.
- Before a session, the panel shows full name, email, phone, and optional company. Start calls `POST /chat/conversations`.
- Messages call `POST /chat/messages`. History uses `POST /chat/history` when the panel opens with a session. An open active chat calls `POST /chat/sync` every 30 seconds.
- End chat and reopen call `POST /chat/end` and `POST /chat/reopen`.
- Close, Escape, and “Hide chat” set `open` to false and return focus to the launcher. They do not delete the session.

The widget does not depend on cookie rendering except by sharing the viewport with the banner.

## 10. Existing design-system details

**CONFIRMED** from `src/app/globals.css`, `src/app/layout.tsx`, and `src/components/ui/Button.tsx`.

| Token | Value |
| --- | --- |
| Navy | `--navy-950 #07111d`, `--navy-900 #0b1f33`, `--navy-800 #12304a`, `--navy-700 #1a4060` |
| Accent | `--accent #0f766e`, `--accent-hover #0d9488`, `--accent-soft #ccfbf1` |
| Surfaces | `--background` / `--bg-primary #f7f9fc`, `--bg-secondary #e7eef6`, `--surface #ffffff` |
| Text | `--foreground #0b1f33`, slate `--slate-700 #334155` through `--slate-100 #f1f5f9` |
| Status | `--success #047857`, `--error #b91c1c` |
| Shadow | `--shadow-soft: 0 18px 50px -28px rgba(11, 31, 51, 0.45)` |
| Focus ring | `--ring #0f766e`, base `:focus-visible` outline 2px, offset 3px |

Typography: `Source_Sans_3` as `--font-source-sans` (body, `font-sans`) and `Source_Serif_4` as `--font-source-serif` (headings, `font-display`). Fallback body stack is `"Segoe UI", sans-serif`. Headings use Georgia as fallback and `letter-spacing: -0.02em`. Button text is `text-sm font-semibold tracking-wide`.

Buttons (`Button` / `ButtonLink`): `rounded-md`, `px-5 py-3`, `transition-colors duration-200`. Primary is accent with a teal shadow. Secondary is navy-900 with the same shadow the launcher already uses. Ghost is a transparent navy text button with a slate border. The launcher copies the secondary colours but not the shared `Button` component.

Radius elsewhere: panels such as the chat window use `rounded-2xl`. Cookie settings use `rounded-lg`. The site does not use a circular floating action control today.

Icons: `lucide-react` is used on the contact page, service pages, and `ServiceCatalogue`. The chatbot launcher does not use an icon. It uses a 8px accent dot with `motion-safe:animate-pulse`.

Motion already in the site: `animate-fade-up`, `animate-fade-in`, `animate-draw`. `prefers-reduced-motion: reduce` disables those three and turns off smooth scrolling. The launcher pulse is separately gated with Tailwind `motion-safe`.

Breakpoints in use are Tailwind’s defaults. The banner switches to a row at `sm` (40rem). The footer grid uses `sm` and `lg`. The chatbot uses fluid `min()` sizes instead of breakpoint classes.

A circular launcher that stays in this system would be a navy-900 disc, accent icon or dot from `lucide-react`, the existing navy shadow, `rounded-full`, the same focus ring, and `motion-safe` only. It should sit above page content and below, or clearly offset from, the cookie banner. It should not introduce a new palette or font.

## 11. Desktop and mobile UI/UX findings

**CONFIRMED**

- Desktop banner is a bottom bar: copy on the left, “Essential only” and “Allow analytics” on the right from `sm` upward.
- The launcher is always `bottom-4 right-4`, including when the panel is open. The panel grows upward from it.
- The page can be scrolled and clicked while the banner is open.
- The chatbot panel can be opened from the keyboard even when the banner visually covers the button, because the button is not `aria-hidden` or `disabled`.
- Cookie settings are a normal page section. They do not cover the launcher unless the banner is also pending.

**LIKELY**

- On mobile, the banner’s stacked layout overlaps the launcher completely and can overlap the chat form at the bottom of the panel.
- On desktop, a single-row banner is shorter, but the launcher’s `bottom-4` position is still inside a typical one-row bar, so the button remains covered until a choice is saved.
- The fixed banner does not push document flow, so it does not create a classic layout shift of the page. It does cover the bottom of the footer and the launcher after hydration, which is a visual appearance change rather than a reflow.

**UNKNOWN**

- The exact pixel overlap on a real phone width. Not measured in this read-only pass.

## 12. Accessibility findings

**CONFIRMED**

- The banner exposes `role="dialog"` and `aria-label="Cookie preferences"`, and also `aria-live="polite"`. It does not move focus into the dialog, does not trap focus, and does not set `aria-modal="true"`. Escape does not close it. Background content stays reachable. That matches a non-blocking banner more than a modal dialog. Using `dialog` without a focus move can be announced inconsistently by screen readers.
- Save failures use `role="alert"` in both `CookieBanner` and `CookiePreferences`.
- The launcher button has visible text, `aria-expanded`, and `aria-controls` while open. The panel has an accessible name. Escape closes it and `launcherRef.focus()` restores focus. Opening moves focus to the name field, or to the message field when a session exists.
- The chat dialog sets `aria-modal="false"`, so it does not claim to lock the background. There is no focus trap. Tab can leave the panel.
- The message log is `aria-live="polite"`. The whole log, not a dedicated status node, is the live region.
- Form errors use `role="alert"` and `aria-invalid` / `aria-describedby` on fields.
- Reduced motion is respected for the pulse (`motion-safe`) and for the site’s named animations. The banner has no enter animation.
- The skip link uses `focus:z-50`, the same layer as the banner.

**LIKELY**

- A keyboard user can open the chat underneath the banner and then interact with a panel whose lower controls are covered. Focus would be in the chat while the banner remains the top painted layer.

## 13. Performance findings

**CONFIRMED**

- `CookieBanner`, `CookiePreferences`, `SiteChrome`, `EnquiryChat`, `AnalyticsCollector`, and `AggregateMeasure` are client components. `SiteChrome` is client-wide because it reads `usePathname`, so the public header and footer hydrate with the chat and the banner.
- Neither analytics component renders DOM. They do not load a third-party script.
- Consent updates go through one custom event, `occasionfun-cookie-consent`, plus the browser `storage` event. The banner subscribes through `useSyncExternalStore` and unmounts after a successful choice, so it does not stay in the React tree.
- The chat form keeps name, email, phone, company, and draft in local state, so typing re-renders `EnquiryChat` only. It does not re-render on a consent change, because it does not subscribe to consent.
- The 30-second sync interval is created only while the panel is open, a session exists, the conversation is not completed, and an API base exists.
- Fonts use `next/font` with `display: "swap"`.
- The launcher and banner are `position: fixed`, so they do not shift the document’s in-flow layout when they appear.
- The pulse animation is a small opacity animation on an 8px dot, and only when reduced motion is not requested.

**LIKELY**

- Hydration mounts the banner after the server HTML, which had `ready: false`. Visitors can see the launcher briefly and then see the banner cover it. That is a paint change, not a document reflow.

Regression surface if the banner or launcher moves later: contact form, footer legal links, `/cookies` settings, analytics grant and withdrawal, admin pages (chat must stay off, banner currently still mounts), skip link, and the chat session in `localStorage`.

## 14. Files involved

Cookie consent and analytics:

- `src/lib/consent.ts`
- `src/components/cookies/useConsent.ts`
- `src/components/cookies/CookieBanner.tsx`
- `src/components/cookies/CookiePreferences.tsx`
- `src/app/cookies/page.tsx`
- `src/app/privacy/page.tsx`
- `src/app/layout.tsx`
- `src/components/analytics/AnalyticsCollector.tsx`
- `src/components/analytics/AggregateMeasure.tsx`
- `src/lib/analytics/collector.ts`
- `src/lib/analytics/measure-client.ts`
- `src/lib/analytics/event-core.ts`
- `src/lib/analytics/dates.ts`
- `infra/analytics/src/handler.ts`
- `infra/analytics/src/measure.ts`
- `infra/analytics/src/country.ts`
- `src/config/navigation.ts`
- `src/components/layout/Footer.tsx`
- `tests/cookie-consent-ui.test.tsx`
- `scripts/amplify-public-env.mjs`
- `scripts/deploy-contact-stack-windows.mjs`

Chatbot UI:

- `src/components/chat/EnquiryChat.tsx`
- `src/components/layout/SiteChrome.tsx`
- `src/lib/chatbot/endpoint.ts`
- `src/app/globals.css`
- `src/components/ui/Button.tsx`

## 15. Recommended changes

These are recommendations only. They were not implemented.

1. Keep the launcher mounted for both essential and analytics choices. Do not require “Allow analytics” before showing or starting the chat.
2. Stop the banner from covering the launcher. Practical options that stay in the current system: give the banner bottom padding equal to the launcher, move the launcher up while `outcome === "pending"`, or raise only the launcher button to a layer that remains visible and clickable at the corner without covering the banner’s buttons. The banner should remain the consent surface. The chat must not be usable as a way to dismiss consent without a choice.
3. If both can be open, keep the banner above the chat panel, or offset the panel so its form is not under the banner on a narrow screen.
4. Prefer a circular launcher using `--navy-900`, `--accent`, `rounded-full`, the existing navy shadow, a `lucide-react` icon, the current focus ring, and `motion-safe`. Keep the accessible name “Ask OccasionFun”.
5. Revisit the banner’s `role="dialog"` without a focus move. A non-modal region with a clear label may match the actual behaviour better. If it stays a dialog, move focus into it and restore focus on choice. Do not add a “close without choosing” control if the intent is that the choice remains pending and visible.
6. Add the chatbot local-storage key, and the pending page-view session key, to the storage inventory when legal review next updates the draft notices. Describe the chatbot server record only with an approved retention decision. Do not invent that period here.
7. Leave `NEXT_PUBLIC_ANALYTICS_MEASURE_URL` unset. Do not connect the aggregate client in order to count visitors who rejected analytics.
8. Leave individual collection behind `isAnalyticsConsentGranted`.

## 16. Regression risks

- Raising the launcher above `z-50` can put it on top of the banner’s “Allow analytics” and “Essential only” buttons on a narrow screen, or on top of the skip link.
- Hiding the chatbot until consent is saved would be a new gate. The current code does not do that, and it would make the widget depend on a choice the product does not require.
- Changing `CookieBanner`’s ready check can flash the banner for people who already chose, or hide it for people who have not.
- Editing `saveConsent` or the storage keys can re-grant analytics, or strand a withdrawal flag so analytics never turns back on.
- Enabling the measure URL would start consent-blind requests and country lookup from the connection address.
- `SiteChrome` is the public/admin split. A layout change that mounts `EnquiryChat` outside that check would show the chatbot on `/admin`.
- The chat session key is separate from consent. Clearing consent keys must not be implemented by clearing all `localStorage`, or open chats would lose their token.
- Making the banner `aria-modal` and locking scroll would block the site until a choice, which is not current behaviour.
- A circular control with no text needs an accessible name. Removing the visible words without `aria-label` would fail the current button name.

## 17. Outstanding questions that cannot be answered from the repository

- Whether the live Demo or Production Amplify environment has `NEXT_PUBLIC_ANALYTICS_MEASURE_URL` set outside the guarded scripts.
- The measured overlap, in pixels, of the banner and launcher on current phone and desktop widths.
- How specific screen readers announce the banner, given `role="dialog"` plus `aria-live` and no focus move.
- The lawful basis and retention wording for chatbot personal data. The draft notices do not decide them, and the chat rows do not set `expiresAt`.
- Whether DynamoDB TTL delay after the 90-day analytics `expiresAt` should be mentioned in the draft notice. That is a disclosure decision, not a code defect by itself.

## Root causes

**CONFIRMED.** The Ask OccasionFun control is covered, not unmounted, when optional analytics has not been accepted and no version-1 choice has been saved. `CookieBanner` is `fixed inset-x-0 bottom-0 z-50`. `EnquiryChat` is `fixed bottom-4 right-4 z-40`. The banner is absent after either “Essential only” or “Allow analytics”, and the launcher has no consent condition.

**CONFIRMED.** Optional individual analytics does not run before “Allow analytics”. The aggregate client ignores consent but does not send while its public URL is empty, and the repo’s deploy scripts refuse that URL.
