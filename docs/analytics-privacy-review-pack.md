# OccasionFun Analytics Privacy Review Pack

Status: draft for legal and privacy review. This pack describes the local implementation that has not been deployed. It does not approve activation, and it does not state a lawful basis.

Scope: consent-based individual page views on the Demo public site, stored in `occasionfun-co-uk-demo-visitors` and `occasionfun-co-uk-demo-page-views`. Aggregate measurement is disabled and is not part of this collection. No deletion API is included.

Items marked **[LEGAL DECISION]** need a reviewer's decision before public activation.

## 1. Data collected

Collection happens in the browser after analytics consent, then one JSON body is sent to `POST /analytics/collect`. The server checks that body and stores the fields below. The body does not include an IP address, the raw user-agent string, the full referring URL, or a name, email, or phone number.

| Data | What it is | Where it is kept |
| --- | --- | --- |
| Visitor reference | Random UUID created in this browser. It is the DynamoDB partition key. | Browser local storage and both server tables |
| Session identifier | Random UUID for this browser tab session | Browser session storage and the page-view item |
| Event identifier | Random UUID for one page view | Inside the page-view sort key, a duplicate-detection item, and the page-view item |
| Page | A path on this website, such as `/contact` | Page-view item, visitor day item, and visitor profile |
| Timestamp | UTC time of the page view | Page-view item. Day and profile items store first and last times derived from it |
| Referrer host | Site name only, such as `www.google.com`, or the labels `direct` and `internal`. The path and query string are not stored | Page-view item. A coarse source category is also stored |
| Device category | One of `desktop`, `mobile`, `tablet`, `other` | Page-view item |
| Browser category | One of `chrome`, `safari`, `firefox`, `edge`, `other` | Page-view item |
| Optional UTM parameters | `utmSource`, `utmMedium`, `utmCampaign`, `utmTerm`, `utmContent`, only when present and limited to 1–40 letters, numbers, `_`, or `-`. Long numbers and UUID-shaped values are dropped | Page-view item when present. A shortened campaign label may also be stored on the visitor profile |

The browser also sends a consent record with the page view: version, the value `all`, the essential and analytics categories, and the time of the choice. The server checks that record and does not store it as its own field.

A source category is derived from the referrer host and UTM values: `direct`, `internal`, `search`, `social`, `referral`, or `campaign`.

A SHA-256 payload hash of the stored event fields is kept on the page-view item and on a duplicate-detection item. It is not shown in the admin list.

## 2. Browser storage

These are local storage and session storage entries. They are not HTTP cookies.

| Name | Store | When it is written | Purpose and contents |
| --- | --- | --- | --- |
| `occasionfun-cookie-consent` | local storage | When the person chooses essential only or allow analytics | Essential. Version, choice, category flags, and the time of the choice. No page-view identifier |
| `occasionfun-analytics-withdrawal-blocked` | local storage | Only if withdrawal cannot replace the previous choice | Essential. The value `1`. No identifier. Keeps analytics off until a later choice is saved |
| `occasionfun-analytics-visitor-id` | local storage | Only after analytics consent, on the first page view that is prepared | Analytics. The visitor reference UUID |
| `occasionfun-analytics-session-id` | session storage | Only after analytics consent, on the first page view that is prepared | Analytics. The session UUID. It ends when the session storage is cleared |
| `occasionfun-analytics-pending-page-view` | session storage | After consent, while a page view is waiting to be accepted | Analytics. The exact JSON body waiting to be sent or retried: visitor reference, session identifier, event identifier, time, page, source, referrer host, any accepted UTM values, device category, browser category, and the consent record. Removed after acceptance, a terminal rejection, or withdrawal |

`occasionfun-aggregate-landing` exists in unused measurement code. The current Demo build does not set the measurement address, so this entry is not written. It would contain the constant `1` and no identifier. It is not part of consent-based collection.

Essential storage remains if analytics is refused. Choosing essential only removes the visitor reference, the session identifier, and the pending page view from this browser.

## 3. Server-side storage

Both tables are DynamoDB tables in `eu-west-2`, encrypted with AWS KMS, with point-in-time recovery enabled. The live Demo tables already exist. This local change adds a read API. It does not add a delete API.

### VisitorsTable

Table name: `occasionfun-co-uk-demo-visitors`.

Key: `visitorId` (partition) and `itemKey` (sort).

| Item | Sort key | Stored fields |
| --- | --- | --- |
| Profile | `PROFILE` | Visitor reference, first and last seen times and London days, first and latest page, first and latest source, optional first and latest campaign label, `expiresAt` |
| Day | `DAY#` plus a London date | Visitor reference, day, first and last event times that day, first-seen day, whether that day was a new visit, source, landing page, `expiresAt` |

Index `by-activity-day` uses the London day and the visitor reference. It is how the admin list reads day rows without a table scan.

### PageViewsTable

Table name: `occasionfun-co-uk-demo-page-views`.

Key: `visitorId` (partition) and `eventSort` (sort).

| Item | Sort key | Stored fields |
| --- | --- | --- |
| Page view | UTC timestamp, `#`, event identifier | Visitor reference, session identifier, event identifier, time, London day, page, source, referrer host, any UTM values, device category, browser category, payload hash, `expiresAt` |
| Duplicate guard | `ID#` plus the event identifier | Visitor reference, event identifier, payload hash, the page-view sort key, `expiresAt` |

Index `by-event-day` uses the London day and the event sort key. The admin list queries that index. Guard rows are outside the reported time range and are not shown.

### Who can access the records

- The public collect function can write and read items in both tables. It cannot delete them.
- The new admin read function can query the two day indexes and read visitor profile items. It cannot write or delete. Its response omits the visitor reference, session identifier, event identifier, payload hash, and UTM values.
- A signed-in member of the Cognito `admin` group can call `GET /analytics/visitors` and `GET /analytics/page-views`. Those routes reject a missing or non-admin token.
- There is no public read route.
- An AWS administrator for the account can read the tables directly. That access is outside the application.

The admin screen shows page, London time, source, referrer host, device category, browser category, and day-level landing information. It does not show the three identifiers.

### Retention

`expiresAt` is the page-view time plus 90 days, in Unix seconds (`90 * 86400` seconds). Profile and day items take that time from the latest event that updated them, so a later consented page view can move the expiry later.

DynamoDB TTL is enabled on `expiresAt`. Deletion is not immediate at that second. DynamoDB commonly deletes expired items within a few days after `expiresAt`. Point-in-time recovery can still restore a deleted live item from backup for the recovery period AWS keeps for that feature, which is 35 days.

**[LEGAL DECISION]** Confirm that 90 days from the latest relevant event, plus TTL delay and the backup window, is the retention period that may be stated.

## 4. Consent lifecycle

The choice is version 1 and is stored only in this browser.

| State | What happens |
| --- | --- |
| Missing consent | No visitor reference, session identifier, or pending page view is created. No collect request is sent |
| Analytics consent granted | The next page view may create the identifiers, store a pending body, and send it. A repeated view of the same page is not sent again. Admin routes are not collected |
| Essential-only consent | Analytics stays off. Identifiers and any pending page view are removed from this browser. No collect request is sent |
| Withdrawal | The choice is set back to essential only. The collector aborts an in-flight browser request, deletes the pending body, and removes the visitor and session identifiers from this browser. A later page view is not sent |
| In-flight request | Abort stops the browser request. A request that has already reached the collect API can still be stored. Withdrawal does not call the server to cancel or delete that event |
| Existing server records after withdrawal | They remain until `expiresAt` and the TTL process. Withdrawal does not delete them |

If the browser cannot save the withdrawal, analytics is kept off for that page. A refresh can apply the previous choice again because no saved essential-only record replaced it. The preferences screen says this.

A choice from an older or unreadable record does not grant analytics.

## 5. Data subject requests

The current implementation cannot immediately delete one visitor's records.

- The records are not linked to a name, email address, or account. The only join key is the random visitor reference in that browser.
- The admin API does not accept a visitor reference as a search field, and it does not return one.
- Neither the collect role nor the admin read role has permission to delete table items.
- There is no delete route.
- Withdrawal removes only the copy in the browser.

The existing removal mechanism is TTL only. Each stored item has `expiresAt`. DynamoDB deletes expired live items after that time, not at the exact second, and point-in-time recovery can restore them during the backup window.

If individual erasure must be supported, a separate design is required. This pack does not add it. A complete design would need:

1. A way for the person to provide the visitor reference, because a name or email cannot locate the rows.
2. An authorised operation that reads every item under that partition in both tables, including profile, day, page-view, and guard items, and deletes those items.
3. Delete permission limited to those two tables, held by a role that the public site cannot use.
4. A decision on whether backup restoration and any exported copies are in scope.
5. A decision on what proof is required before deletion, because the reference is an unauthenticated UUID.

**[LEGAL DECISION]** Decide whether TTL-only removal is acceptable, or whether individual erasure must exist before activation.

## 6. Draft notice wording

This wording is for review. It is not installed in the site. It does not state a lawful basis. Do not publish it until the legal decisions in this pack are marked approved or the wording is replaced.

### Cookie notice draft

This notice is a draft and needs legal review.

Essential storage remembers your cookie choice and operates the contact form. It stays on if you do not allow analytics.

Analytics storage is optional. If you allow analytics, this browser creates a random visitor reference and a random session reference, and sends a page view for pages you open afterwards. The page view can include the page, the time, a coarse device category, a coarse browser category, the referring site name, and any short campaign parameters from the page address. The same visitor reference, session reference, and a reference for that page view are stored on OccasionFun's servers. The page view does not include your IP address, the full referring address, or the raw browser identifier string. This site does not use Google Analytics or Google Tag Manager.

While a page view is waiting to be sent, this browser keeps a temporary copy of that page view in session storage under `occasionfun-analytics-pending-page-view`.

Choosing essential only stops further collection and removes the analytics references and any waiting page view from this browser. A page view that has already reached OccasionFun's servers is not deleted by that choice. Server records are marked to expire 90 days after the page view. Deletion of the live record happens after that time and is not immediate. **[LEGAL DECISION: state the approved retention wording, including any backup period.]**

**[LEGAL DECISION: insert the lawful basis, or leave this sentence out until one is approved. This draft does not name one.]**

**[LEGAL DECISION: insert how to make an access, correction, or deletion request. The current system cannot delete one visitor's server records on request.]**

### Privacy notice draft

This notice is a draft and needs legal review.

If you allow analytics, OccasionFun stores a first-party page view on its servers. The server record can include a random visitor reference, a random session reference, a random page-view reference, the page, the time, the referring site name, a coarse device category, a coarse browser category, and any short campaign parameters that were accepted. It does not include your IP address, precise location, or the raw browser identifier string.

The visitor reference is also stored in this browser. Choosing essential only removes it from this browser and stops new page views. It does not immediately delete the server record.

Live server records are marked to expire 90 days after the relevant page view. Expired live records are removed by DynamoDB's expiry process, which is not immediate. **[LEGAL DECISION: describe point-in-time recovery if that backup must be disclosed.]**

OccasionFun does not use Google Analytics or Google Tag Manager for this collection.

**[LEGAL DECISION: lawful basis.]**

**[LEGAL DECISION: processor list and international transfers, including AWS region `eu-west-2`.]**

**[LEGAL DECISION: how people can exercise access, erasure, and objection rights, given that server records cannot currently be deleted on request and are not linked to a name or email address.]**

## Decisions requiring legal approval

1. Whether this collection may be activated on the public Demo site before a lawful basis is chosen and written down.
2. The lawful basis for consent-based page views, if activation is approved. This pack does not propose one.
3. Whether the visitor reference, session identifier, and event identifier are personal data in this design, and whether the payload hash is personal data.
4. Whether optional UTM values are acceptable, and whether any of them must be removed before activation.
5. The retention wording: 90 days from the latest relevant event, DynamoDB's deletion delay, and the 35-day point-in-time recovery window.
6. Whether TTL-only removal is acceptable, or whether individual erasure must be built before activation.
7. If erasure is required, what proof is required and how a person supplies the visitor reference.
8. Whether point-in-time recovery backups must be described in the notice.
9. The processor list and any international-transfer statement for AWS in `eu-west-2`.
10. The contact method and identity checks for access, correction, restriction, objection, and complaint rights.
11. Whether the draft wording in this pack replaces the current site text, which still needs the server-side identifier, UTM, pending page-view, and TTL-delay corrections.
12. Whether activation is limited to the Demo site, and what must be true before any production use. Production is not configured for this collection.
