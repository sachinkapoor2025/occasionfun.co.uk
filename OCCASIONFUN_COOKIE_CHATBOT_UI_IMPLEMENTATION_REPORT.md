# OccasionFun cookie modal and chatbot launcher

Date: 29 November 2026
Branch work only. No commit, push, deploy, or AWS change.

## 1. Files changed

- `src/components/cookies/CookieBanner.tsx`
- `src/components/chat/EnquiryChat.tsx`
- `tests/cookie-consent-ui.test.tsx`
- `tests/cookie-chat-launcher.test.tsx`
- `OCCASIONFUN_COOKIE_CHATBOT_UI_IMPLEMENTATION_REPORT.md`

Not changed: `src/lib/consent.ts`, `useConsent.ts`, `CookiePreferences.tsx`, cookie and privacy page copy, analytics collectors, chatbot API, session key, contact form, admin panel, environment variables, and infrastructure.

## 2. Cookie modal

The bottom banner is now a centred modal. It uses the existing navy, teal, surface, shadow, and Source Serif / Source Sans styles. The panel is `max-w-lg`, `rounded-2xl`, and scrolls inside `max-h-[calc(100dvh-2rem)]` so the choices stay reachable on a short screen. Entrance uses the existing `animate-fade-in` class only when motion is allowed (`motion-safe`), and `motion-reduce:animate-none` otherwise.

It appears only when `useConsent` reports no valid version-1 choice, or when a save is incomplete. The wait is 3 seconds (`CONSENT_PROMPT_DELAY_MS`). The start time is kept in module state, so a remount while the choice is still pending continues the remaining time instead of starting another 3 seconds. A stored essential or analytics choice never starts the modal. The server render and the pre-delay client render both return nothing, so a visitor who already chose does not see a flash.

While it is open:

- `role="dialog"`, `aria-modal="true"`, with a name and description.
- Focus moves to the dialog.
- Tab wraps inside it.
- Escape and backdrop clicks do not close it. There is no close control.
- Other body content is marked `inert`.
- `html` and `body` overflow are set to `hidden`.
- On close or unmount, inert, overflow, scroll position, and the previously focused element are restored.

“Essential only” still calls `saveConsent("essential")`. “Allow analytics” still calls `saveConsent("all")`. Failed saves keep the modal open and show the existing error copy. The `/cookies` settings section and footer links are unchanged.

## 3. Launcher

The rectangular “Ask OccasionFun” control is a circular button: 56px by default (`h-14 w-14`) and 64px from the `sm` breakpoint (`sm:h-16 sm:w-16`). It uses navy, the existing soft shadow, an accent focus ring, and a `lucide-react` `MessageCircle` icon marked decorative. The accessible name remains `Ask OccasionFun`. `aria-expanded` and `aria-controls` are unchanged. A soft accent ring pulses only when motion is allowed.

The launcher stays `fixed` at the bottom-right, on `z-40`, with `bottom-[max(1rem,env(safe-area-inset-bottom))]` and `right-4`. The modal root remains `z-50`. The open chat panel is capped at `calc(100dvh-8rem)`. Conversation flow, endpoints, and `occasionfun-enquiry-chat` are unchanged. The widget is still omitted on `/admin`.

The circular control uses `enquiry-launcher-float`: `translate3d` only on the Y axis, 0 to `-10px` and back, `ease-in-out`, `2.25s`, looping around that fixed inset. The 0% and 100% keyframes are the unshifted position. `prefers-reduced-motion: reduce` sets that animation to `none`.

While the modal is pending, the launcher stays mounted. It is not usable then, because the page behind the modal is `inert` and the backdrop covers the viewport. It is not removed for essential consent, analytics consent, or withdrawal.

## 4. Accessibility and responsive behaviour

- Modal name: “Cookie preferences”. Description explains essential storage and optional analytics, and links to the cookie notice.
- Focus moves in on open, stays in the dialog, and returns to the previously focused control after a successful choice.
- Background controls cannot be focused or clicked while the modal is open.
- Scroll is locked and restored.
- Reduced motion does not gate the buttons. The entrance animation is disabled under `prefers-reduced-motion`.
- On a narrow screen the choices stack vertically inside the scrolling panel.
- The launcher keeps a visible focus ring and a text alternative. Escape still closes the chat panel and returns focus to the launcher.
- The chat panel width remains `min(24rem, 100vw - 2rem)`.

## 5. Consent and analytics behaviour preserved

Storage key `occasionfun-cookie-consent` and the version-1 record shape are unchanged. Choices remain `"essential"` and `"all"`. Analytics still starts only after a verified analytics grant in the existing collector. `NEXT_PUBLIC_ANALYTICS_MEASURE_URL` was not set. Withdrawal still uses the existing `CookiePreferences` path and does not clear unrelated storage. The chatbot session key was not cleared or reformatted.

## 6. Tests run and results

`npx tsc --noEmit` completed with no errors.

`npx eslint` on the four edited source and test files completed with no findings.

`npx vitest run` for the site: 44 files, 365 tests, all passed. That includes the updated cookie modal tests, the new launcher tests, existing cookie preference and withdrawal tests, chatbot UI tests, and contact-form tests.

Cookie modal tests cover the delay, remount without restarting the full delay, existing essential and analytics choices, both save paths, a failed save, Escape, backdrop click, inert background, focus wrap, focus and scroll restoration, and reduced motion.

Launcher tests cover the circular control and accessible name, the launcher remaining mounted under the pending modal, availability after essential, analytics, and withdrawal, the admin route, Escape, focus return, and the viewport-constrained panel classes.

jsdom prints `Not implemented: Window's scrollTo()` when the modal closes in tests that do not mock `scrollTo`. The restoration test mocks it and expects `scrollTo(12, 34)`.

## 7. Manual verification

Performed locally on `http://localhost:3000/` with storage cleared:

- Immediately after load there was no cookie dialog. The Ask OccasionFun control was in the page.
- About three seconds later the dialog was present with `aria-modal="true"`. Body overflow was `hidden`. The launcher measured 64 by 64 pixels at the bottom-right of a 1920 by 1080 viewport and was inside an `inert` region.
- Choosing Essential only stored `value: "essential"` and `analytics: false`. The dialog then closed, overflow was restored, and the launcher was no longer inert.
- No analytics request was made by that choice. The consent UI test also asserts that Allow analytics does not call `fetch` by itself.

Not completed in the browser: opening the chat from a real pointer click. The development server reported a hydration mismatch caused by the automation browser injecting `data-cursor-ref` into the server HTML. Programmatic `click()` on the launcher did not toggle it in that broken hydration. The component test does open, close, and restore focus. The screenshot capture also cropped away the bottom-right corner, so the circular control was confirmed by geometry rather than by a full-viewport image.

Checklist still worth doing by hand:

1. First visit, empty storage: no modal for 3 seconds, then the centred modal. Escape, the backdrop, and the surrounding page do not dismiss it.
2. Essential only: modal closes, analytics stays off, launcher opens the chat.
3. Allow analytics: modal closes, a later page view may be sent by the existing collector, and not before the choice.
4. Reload with a saved choice: modal does not return.
5. On `/cookies`, switch to essential only and confirm the launcher remains.
6. Force a storage failure, if you can, and confirm the modal stays with the existing error.
7. Keyboard: Tab cycles inside the modal; after a choice, focus returns; Escape closes an open chat.
8. Phone width and a short viewport: modal scrolls, both buttons remain reachable, chat panel stays on screen.
9. `/admin`: no launcher.
10. In the network panel, confirm no collect request before consent or after withdrawal.

## 8. Known limitations

- The launcher cannot be activated until a consent choice is saved. It stays in the page, under the modal, and is marked inert with the rest of the background. Putting it above the modal would block the consent buttons, which this change does not do.
- The published cookie and privacy notices were not edited. They still do not list `occasionfun-enquiry-chat`, the pending page-view session key, or chatbot transcript storage. No retention period or lawful basis was added.
- Consent still has no expiry. That was already true and was not changed.
- A visitor who saves a choice and later clears only the consent key in the same page load can see the modal again. The delay starts again because the saved choice cleared the in-memory timer.

## 9. Backend, AWS, environment, and Production

No backend, AWS, Amplify, Lambda, API Gateway, DynamoDB, Cognito, Secrets Manager, environment variable, Demo, or Production change was made. Nothing was deployed or published. No commit was created.

## 10. Legal claims

No new retention period, lawful basis, or privacy commitment was written into the site or the notices.

## 11. Launcher position and float

The larger corner inset was reverted. The launcher again uses `bottom-[max(1rem,env(safe-area-inset-bottom))]` and `right-4`, and the chat panel again uses `calc(100dvh-8rem)`. Size, shape, colour, icon, shadow, z-index, and click behaviour are unchanged. The only added visual is `enquiry-launcher-float`: 10px vertical travel, `ease-in-out`, 2.25 seconds, no horizontal movement, disabled when reduced motion is requested.

Cookie consent, chatbot storage, analytics, and backend code were not changed.

`npx tsc --noEmit` passed. `npx vitest run tests/chatbot-ui.test.tsx tests/cookie-chat-launcher.test.tsx` passed: 2 files, 7 tests. The launcher test checks the restored `bottom-[max(1rem,env(safe-area-inset-bottom))]` and `right-4` classes, and that `enquiry-launcher-float` is still present.

On the local site at 1920×1080, the computed `right` and `bottom` were both `16px`. The animation name was `enquiry-launcher-float`, the duration was `2.25s`, and the sampled transform moved only on the vertical axis.
