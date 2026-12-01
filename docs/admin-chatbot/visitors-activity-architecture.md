# Visitors & Activity — Stage 2 architecture

Status: architecture approved for documentation. No tables, functions, or production resources are created by this document.

Region: eu-west-2. Demo only.

## 1. Approved scope

First-party analytics for the OccasionFun admin panel. No Google Analytics and no Google Tag Manager.

Two DynamoDB tables, created later for Demo only:

- `occasionfun-co-uk-demo-visitors`
- `occasionfun-co-uk-demo-page-views`

A separate public ingest API and Lambda will write those tables in a later stage. The existing Demo admin API will gain protected read routes in a later stage. This stage does not add those routes or change the admin function.

Collection requires a version-1 analytics grant. The browser enforces that grant and the withdrawal block. Retention is 90 days. The admin date selector covers 90 Europe/London calendar dates, including today. Reporting uses `Query` and `GetItem` / `BatchGetItem`. It does not use `Scan`.

The schema stores no IP address, email address, precise location, or device fingerprint, and it stores no enquiry or customer identity.

Production stacks, templates, and data stay unchanged.

## 2. Tables and indexes

Both tables are on demand, encrypted with the AWS-managed DynamoDB key, and have point-in-time recovery on. The TTL attribute is `expiresAt`, a Unix-second number. TTL deletion is asynchronous. Reports exclude an item when `expiresAt <= now`, even if DynamoDB has not deleted it yet.

`expiresAt` for an event is `occurredAt + 90 × 86400`. Profile expiry follows `lastSeenAt`. A day item’s expiry follows that day’s `lastEventAt`. Returning activity moves the profile expiry forward. An expired event does not.

### Visitors — `occasionfun-co-uk-demo-visitors`

Primary key: `visitorId` (S) + `itemKey` (S).

Profile, `itemKey = PROFILE`:

| Attribute | Type | Role |
| --- | --- | --- |
| `firstSeenAt`, `lastSeenAt` | S | UTC `YYYY-MM-DDTHH:mm:ss.sssZ` |
| `firstSeenDay`, `lastSeenDay` | S | Europe/London `YYYY-MM-DD` |
| `firstLandingPath`, `latestPath` | S | Allowlisted path |
| `firstSource`, `latestSource` | S | `direct`, `internal`, `search`, `social`, `referral`, `campaign` |
| `firstCampaign`, `latestCampaign` | S | Optional |
| `expiresAt` | N | From `lastSeenAt` |

Day item, `itemKey = DAY#YYYY-MM-DD`:

| Attribute | Type | Role |
| --- | --- | --- |
| `day` | S | London date. Absent on profiles, so the index is sparse. |
| `dayFirstAt`, `lastEventAt` | S | Earliest and latest accepted UTC time that day |
| `firstSeenDay` | S | Copy of the profile’s earliest London day |
| `newVisitor` | BOOL | True only when `day` equals that copy |
| `source`, `landingPath` | S | From the earliest event that day |
| `expiresAt` | N | From `lastEventAt` |

Index `by-activity-day`: partition `day`, sort `visitorId`. The sort key does not change when a later event arrives. Projection `INCLUDE`: `itemKey`, `expiresAt`, `firstSeenDay`, `newVisitor`, `source`, `landingPath`, `lastEventAt`, `dayFirstAt`.

### Page views — `occasionfun-co-uk-demo-page-views`

Primary key: `visitorId` (S) + `eventSort` (S).

Event item: `eventSort = occurredAt#eventId`.

| Attribute | Type | Role |
| --- | --- | --- |
| `eventId`, `sessionId` | S | UUIDs. `eventId` is unique only together with `visitorId`. |
| `occurredAt` | S | UTC time fixed for this attempt |
| `eventDay` | S | London date computed by the server |
| `payloadHash` | S | Hash of the canonical payload |
| `pagePath`, `source`, `referrerHost` | S | Sanitised |
| UTM attributes | S | Optional: source, medium, campaign, term, content |
| `deviceCategory` | S | `desktop`, `mobile`, `tablet`, `other` |
| `browserCategory` | S | `chrome`, `safari`, `firefox`, `edge`, `other` |
| `expiresAt` | N | Immutable, from `occurredAt` |

Guard item, same partition: `eventSort = ID#eventId`. Attributes: `eventId`, `payloadHash`, `eventItemSort`, `expiresAt`. Guard items omit `eventDay`, so they are not in `by-event-day`. `ID#` sorts outside a timestamp range.

Index `by-event-day`: partition `eventDay`, sort `eventSort`. Projection `INCLUDE`: `expiresAt`, `eventId`, `sessionId`, `pagePath`, `source`, `referrerHost`, the five UTM attributes, `deviceCategory`, `browserCategory`, `occurredAt`.

No local secondary indexes. No third table.

## 3. Identifiers, idempotency, and recovery

The collector creates `eventId` and `occurredAt` once, stores that exact JSON in `sessionStorage`, and resends those bytes until the ingest accepts them or returns a terminal rejection. A refresh flushes a pending payload unchanged, then creates a new event. The reserved keys are `occasionfun-analytics-visitor-id` in `localStorage` and `occasionfun-analytics-session-id` in `sessionStorage`. Stage 1 does not create them. The future collector may write them only after `isAnalyticsConsentGranted()` is true.

The server builds `eventSort` and `payloadHash`. The hash covers `visitorId`, `eventId`, `occurredAt`, `sessionId`, `pagePath`, `source`, `referrerHost`, the UTM fields, `deviceCategory`, and `browserCategory`.

The guard is written first, with `attribute_not_exists(visitorId)`. The event is written second, with the same condition on `visitorId` + `eventItemSort`. Neither write overwrites an existing item.

After a conditional guard `PutItem` failure, the ingest loads that guard with a strongly consistent base-table `GetItem` on `visitorId` + `ID#eventId` before it compares `payloadHash`, `eventItemSort`, `eventId`, or `expiresAt`. After a conditional event `PutItem` failure during recovery, it loads that event with a strongly consistent base-table `GetItem` on `visitorId` + `eventItemSort` before it compares the event with the guard. An index read is not used for either check. Repair starts only after that read succeeds and every required attribute matches.

If the strongly consistent read fails, returns no item, or the attributes do not match, recovery stops. The existing item is left unchanged, and the profile and day items are not updated.

| Failure after the conditional put | Response | Collector |
| --- | --- | --- |
| Guard or event cannot be read | Retryable `event_unavailable` | Keep the pending payload and send the same bytes again. |
| Guard or event was read, and the hash or event details do not match | Terminal `event_conflict` | Delete the pending payload. Do not retry it and do not assign a new timestamp. |

| Arrival | Result |
| --- | --- |
| First request inside the accept window | Guard put, then conditional event put, then visitor repair. |
| Retry, same id, time, and payload, event still live | Strongly consistent guard read matches. Event is not overwritten. Repair runs. |
| Same id, different payload | Strongly consistent guard read does not match. Terminal `event_conflict`. No second event and no visitor update. |
| Two concurrent first requests | One guard put wins. The other loads the guard with a strongly consistent `GetItem`. A matching hash joins repair. A different hash is `event_conflict`. |
| Refresh | New `eventId`, new guard, new event. |

### Missing event while the guard is still live

Recovery puts the event with the guard’s `eventItemSort`, `payloadHash`, and `expiresAt`:

```text
PutItem
  Key: visitorId + eventItemSort
  ConditionExpression: attribute_not_exists(visitorId)
```

A conditional failure does not overwrite the item. The ingest then reads the existing event with a strongly consistent base-table `GetItem`. Repair continues only when that read returns an item and all of the following match the guard: `payloadHash`, `eventSort` equals `eventItemSort`, `eventId`, and `occurredAt`. A mismatch stops recovery and returns terminal `event_conflict`. A failed or empty read returns retryable `event_unavailable`. Visitor statistics are not updated in either stop.

If the other retry creates the event first, this read-and-validate path is the one that proceeds. The losing put does not replace the winner.

### Expired guard or event

If the guard or the event has `expiresAt <= now`, recovery does not put or update the event, and it does not update the profile or any day item. The response is terminal `event_expired`. TTL lag does not make an expired item live.

### Accept window for a new guard

A new event is rejected when `occurredAt` is more than five minutes ahead of the server (`event_future`), more than 24 hours behind the server (`event_stale`), or already at `occurredAt + 90 × 86400 <= now` (`event_stale`). No item is written.

A live matching guard skips the 24-hour rejection so repair can finish. If the profile already exists and the event is more than 15 minutes old, repair does not move `firstSeenAt`, `firstSeenDay`, or the other first-seen attributes backward. A missing profile may still be created from a live accepted event.

On `event_stale`, `event_future`, `event_expired`, or `event_conflict`, the collector deletes the pending payload, does not retry it, and does not assign a new timestamp to that page view. `event_unavailable` is not terminal: the same payload stays pending and is retried. Expiry, the conditional puts, and `event_conflict` are unchanged.

### Visitor merge

Profile and day updates use compare-and-swap on the values just read. The earlier event time supplies first-seen fields, subject to the 15-minute rule above. The later event time supplies last-seen fields and `expiresAt`. After the profile’s `firstSeenDay` moves earlier, day items are corrected only under `firstSeenDay > :corrected`. `newVisitor` is set true on the corrected day before the previous day is cleared. A lost client that never retries can leave a live profile or day item unfinished. Success is returned only after this checklist finishes.

## 4. Consent and privacy

Stage 1 stores `occasionfun-cookie-consent` as version 1, with `value` of `essential` or `all`, `categories.essential = true`, `categories.analytics` matching that choice, and `updatedAt` in UTC. `isAnalyticsConsentGranted()` is true only for `value = all`, analytics true, a valid timestamp, a readable store, and no withdrawal block. `occasionfun-analytics-withdrawal-blocked = "1"`, or a throw while reading it, fails closed. The flag stays in the browser.

The ingest accepts the same grant shape: version `1`, `value = all`, essential true, analytics true, and `updatedAt` matching Stage 1’s `isIsoTimestamp` rule (`YYYY-MM-DDTHH:mm:ss.sssZ`, fractional seconds allowed, `Date.parse` succeeds). `updatedAt` may be months old. It is rejected when it is more than five minutes in the future. The server check proves the JSON matched the contract. It does not prove a banner click, and it does not prove the withdrawal flag is absent.

Paths must be on the public allowlist: the fixed marketing and legal routes, `/services/` plus the eight current service slugs, and `/our-work/` plus the four current case-study slugs. `/admin` is rejected. Query strings, email-like values, UUIDs, and long digit runs are rejected. Client page titles are not stored. UTM fields are optional, at most 40 characters, and limited to letters, digits, hyphen, and underscore. The raw referrer URL is not stored. Device and browser values are the enums above. The User-Agent string is not stored.

## 5. Reporting

### Date window

The selector allows every London date from `today - 89 days` through `today`. That is 90 dates. Each date is its own index query. Journey and daily bounds use Europe/London midnights converted to UTC.

A date is `partial` when the report time is at or after that London midnight plus `90 × 86400`, or when the expiry filter discarded a row for that date. Totals on a partial date are the remaining records. The response lists those dates.

### Journey query

DynamoDB allows one sort-key operator. The condition is inclusive `BETWEEN`. The `#eventId` suffix makes the upper bound exclude the next London midnight.

```text
visitorId = :visitorId
AND eventSort BETWEEN :start AND :endInclusive
FilterExpression: expiresAt > :now
ScanIndexForward: true
```

`:start` is the UTC instant of the start date’s London midnight, formatted `YYYY-MM-DDTHH:mm:ss.sssZ` with no event id. `:endInclusive` is the UTC instant of the midnight immediately after the end date, same format.

An event at the start midnight sorts after `:start` and is included. An event in the final millisecond of the end date sorts before `:endInclusive` and is included. An event at the next midnight sorts after `:endInclusive` and is excluded.

The page size is 50 live events. `Limit` is not the page size, because it applies before the filter. The cursor is the key of the last live event returned. The next query repeats the same `BETWEEN` and sets `ExclusiveStartKey`.

### Caps

Counters increase as records are accepted into the report. A report that finishes on exactly the maximum, with no further record or lookup required, completes.

| Cap | Exact maximum that may complete | Next item |
| --- | --- | --- |
| Page-view items read | 20,000 | `report_too_large` |
| Visitor-day items read | 20,000 | `report_too_large` |
| Distinct visitors | 20,000 | `report_too_large` |
| Profile lookups required | 2,000 | `report_too_large` |

The four caps are independent. Page-view reads do not consume the visitor-day cap. Reaching one cap discards the whole partial aggregate. The response is `report_too_large` and contains no totals.

Example: 20,000 page views and no 20,001st item completes. 20,000 page views with one more page view still to read is `report_too_large`. The same boundary applies to day items, distinct visitors, and required profiles.

The function reads at most four dates at a time. It does not hold raw pages. Campaign keys in memory are capped at 256. Output is the top 50 plus `Other`. Above 256 distinct combinations the response sets `campaignsApproximate: true`. Source, device, browser, and path maps stay within their enums and the path allowlist.

### New and returning

Unique visitors are the distinct ids in the day-item read. A visitor is new once when the resolved `firstSeenDay` falls inside the selected dates, and returning once otherwise.

Day-item copies are enough when they agree and `newVisitor` is false. A profile lookup is required when copies disagree or any returned item has `newVisitor = true`. The profile’s `firstSeenDay` is used when it is earlier than the copy. `BatchGetItem` requests `visitorId` + `PROFILE`, at most 100 keys per call. `UnprocessedKeys` are retried three times. If the required set is larger than 2,000, the report is `report_too_large` before those extra lookups run.

If a required profile remains unresolved, the response includes `newReturning.status = "incomplete"` and `newReturning.reason = "profile_unavailable"`, and it omits new and returning numbers. Unique visitors and the other sections are included only when their own caps completed. The split is not filled with a partial count and is not omitted without that status.

### What the report returns

Aggregates only: daily series of at most 90 points, top 50 paths, source and device totals, top 50 campaigns plus `Other`, unique visitors, visitor-days, and the new/returning split when it is complete. Target response size is under 100 KB. A journey is a separate paged read.

## 6. Demo isolation and access

Later implementation, not this document:

- Create the two tables only in the Demo stack, behind an explicit parameter that defaults off.
- Do not add them to the production template.
- Ingest Lambda, separate from the admin API: `PutItem` and `UpdateItem` on the two table ARNs. No leads-table access and no `Scan`.
- Admin reporting reads, on the existing Demo admin API: `Query`, `GetItem`, and `BatchGetItem` on the two tables and the two indexes. No writes and no `Scan`.
- Environment variables on those future functions only: `VISITORS_TABLE_NAME`, `PAGE_VIEWS_TABLE_NAME`.

Contact functions and the current admin role stay as they are until that later change is approved.

## 7. Cost illustration

These figures are not confirmed AWS prices. They were copied on 24 November 2026 from third-party compilations of the eu-west-2 Standard price list dated 23 October 2026, 3 November 2026, and 19 November 2026. Confirm them against the AWS Price List before using them as a budget.

Compiled rates: $0.7423 per million write units, $0.1487 per million strongly consistent read units, $0.2972 per GB-month of storage after the account’s 25 GB, and $0.23772 per GB-month of point-in-time recovery on the base table. Global indexes are extra storage. Point-in-time recovery does not include global-index size. Lambda, API Gateway, transfer, logs, and tax are excluded.

Assumption: four page views per visitor, items under 1 KB, and six write units per accepted event (guard, event, event index, profile, day item, day index). At 1,000, 10,000, and 50,000 visitors a month, the illustrated write cost is about $0.02, $0.18, and $0.89. Storage and recovery at those volumes stay under about one dollar a month once the account’s free storage is already used. A day key at the 50,000-visitor assumption is well under one write per second. Sharding is not part of this design.

## 8. Risks and open decisions

Risks:

- A client that never retries can leave a live profile or day item unfinished.
- `event_conflict` leaves the first event in place and drops the other payload.
- An expired retry does not restore history.
- The public ingest cannot prove a consent click or see the withdrawal flag.
- `eventId` is not unique across visitors.
- Campaign totals are approximate above 256 stored keys.
- The oldest selected date can be partial around the autumn clock change.
- Day indexes are eventually consistent.
- A 90-day selection that passes any cap returns `report_too_large` instead of a total.
- Compiled prices are not confirmed charges.

Open decisions:

1. Keep the four caps and the exact-maximum boundary in section 5.
2. Keep conditional event recovery and terminal `event_conflict`.
3. Keep the 24-hour accept window, the 5-minute future skew, and the 15-minute first-seen guard.
4. Keep point-in-time recovery on.
5. Verify the eu-west-2 Price List before quoting a budget.
