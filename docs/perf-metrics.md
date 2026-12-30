# Performance metrics

Admins can see how often real actions meet the 250 ms budget and where page layouts shift.
Tracked in COA-602 and COA-1051. Journey and phase names live in [perf-journeys](./perf-journeys.md).
This page covers what leaves the browser, what is stored, who can see it and how to opt out.

**Code:** [`events.ts`](../lib/perf/events.ts) (the schema) ·
[`report.ts`](../lib/perf/report.ts) (browser) ·
[`consent.ts`](../lib/perf/consent.ts) (the account's choice) ·
[`/api/perf/ingest`](../app/api/perf/ingest/route.ts) ·
[`/api/perf/consent`](../app/api/perf/consent/route.ts) ·
[`perf-metrics.ts`](../data/supabase/perf-metrics.ts) (tables) ·
[`summary-core.ts`](../lib/perf/summary-core.ts) and
[`/admin/performance`](../app/admin/performance/page.tsx) (reading) ·
[collection migration](./migrations/perf_metrics.sql) ·
[CLS and aggregate migration](./migrations/perf_insights.sql)

## What is collected

[`PerfEventSchema`](../lib/perf/events.ts) defines two strict event shapes. Each event has
exactly one value. Timing rows carry `ms`. Only the `vital:cls` phase of a document load can
carry `cls`. The browser and ingest route validate both shapes. The database enforces the
same unit constraint. A test checks that `PERF_DISCLOSURE` in the notice includes all fields
from both shapes and the server-set `hour` bookkeeping field.

| Field | Values |
|-------|--------|
| `ms` | elapsed milliseconds, integer from 0 to 120000 |
| `cls` | unitless layout shift score from 0 to 100, up to six decimal places |
| `journey`, `phase`, `kind` | closed lists from `journeys.ts` (whole action, a milestone, or a span of time spent) |
| `route` | a route *template* from a closed list (`/chat/[id]`), never a path |
| `trigger` | a closed list (`sidebar-thread`, `lets-chat`, …) |
| `device`, `conn` | `mobile`/`desktop`; connection class |
| `build` | app version, `x.y.z` only |
| `hour` | set by the server, truncated to the hour |

**Absent on purpose:** any account, profile, session, thread or message id; any URL, query string
or free text; IP address; user agent; any client-supplied timestamp; mark `detail` objects.
`perfRouteTemplate` and `perfTriggerKind` collapse anything id-bearing to a list member, and the
reporter drops every event the schema rejects. Rows have **no account column** or key to join back to a visit.

Honest limits: the host's own request logs (IP, timing of requests) exist for any web app and are
outside this table. With very few users, the combination of device, build and hour can narrow who
a row came from; that is why time is bucketed to the hour and nothing finer is kept.

## Where the time goes: durations

A **milestone** is when something happened, counted from the start of the action (`chat:visible` at
184 ms). A **duration** is how long something took (`api:messages`: 120 ms with a message read in
flight). Durations are phases with a prefix, all in `PERF_DURATIONS`
([`journeys.ts`](../lib/perf/journeys.ts)), computed in the browser by
[`measure.ts`](../lib/perf/measure.ts) when an action completes:

| Prefix | What it is |
|--------|-----------|
| `seg:` | Opening or switching a chat in five back-to-back segments (click to request, waiting for the server, downloading, route commit, render to ready). They add up to the total. Not reported when the page-payload request is missing from the window (a prefetch or cache hit) rather than guessed. With a streamed payload the server's own work lands in `seg:download`. |
| `srv:` | Timings for sign-in and database client setup, thread and message reads, decryption and parsing, composer settings and the tab title. Arcadia also times the worker lookup (`srv:workers`) that follows the thread read. The page carries durations only. |
| `load:`, `lcp:` | The document request (DNS and connect only when they happened) and Largest Contentful Paint split into waiting, loading and rendering. |
| `res:`, `api:`, `net:busy` | Time with at least one request of that kind in flight (overlap counted once): fonts, scripts, stylesheets, Clerk, page payloads, other third parties, and the app's own API by category. `net:busy` is any request. A kind with no request is absent, not 0. |
| `main:` | Main-thread time blocked by long tasks (beyond 50 ms each) and the single longest one. Chromium only; elsewhere nothing is reported. |

Durations overlap, so they do not add up to the total. Request URLs are read **only** in the browser
to pick one of the closed categories in [`resource-category.ts`](../lib/perf/resource-category.ts);
a test feeds in UUID-bearing URLs and checks that only category names come out.

### Conversation and document timing

`chat:mounted`, `chat:visible`, `chat:editor` and `chat:unlocked` are offsets from the
start of a journey. The `chat:usable` headline waits for the last prerequisite.
The editor can accept text before the stream check enables sending. For direct loads, neither
the headline nor `chat:visible` can precede the browser’s first contentful paint (`nav:fcp`).
The reporter uses the later of readiness and paint, even when the paint observer runs late.
Browsers without paint timing and in-app switches use the conversation checks alone.
`chat:wait-after-view` measures the remaining delay after the first positioned conversation.
The old `chat:ready` headline measured mounting only. Compare like for like across releases.

Loading earlier messages produces `history:fetch`, `history:render` and `history:ready` under
the opening action. The spans cover the request through decoding, decoding through the painted
prepend, and the whole operation. A failed request records `history:error` separately. Cancelled
requests and background-tab spans are dropped. These phases do not increment the open count.

Next's [Web Vitals hook](https://nextjs.org/docs/app/api-reference/functions/use-report-web-vitals)
reports document measurements after collection is permitted. The reporter maps the name
to a fixed phase and keeps the numeric value. It discards DOM nodes, attribution entries,
metric IDs and URLs. The initial route template stays fixed across client navigation.
Soft navigations, restored pages and duplicate callbacks are excluded. Each supported reading
is sent once. INP requires an interaction. Late LCP, CLS and INP can arrive as the tab hides.
A trace longer than 40 events is split into multiple bounded batches.

| Phase | Reference for p75 |
| --- | ---: |
| [Time to first byte](https://web.dev/articles/ttfb) (`vital:ttfb`) | 800 ms |
| [First contentful paint](https://web.dev/articles/fcp) (`vital:fcp`) | 1,800 ms |
| [Largest contentful paint](https://web.dev/articles/vitals) (`vital:lcp`) | 2,500 ms |
| [Interaction to next paint](https://web.dev/articles/vitals) (`vital:inp`) | 200 ms |
| [Cumulative layout shift](https://web.dev/articles/cls) (`vital:cls`) | 0.1 |

A CLS of zero is a measured stable layout. An unsupported browser contributes no sample.
The dashboard keeps scores separate from time on every axis and in the comparison and
interval tables. The 250 ms release check is unchanged.

### Reading the admin charts

The dashboard selects one measurement, page template and device. The default favors a switch
to Arcadia. The time axis covers the last 24 hours, 7 days or 30 days, using the server's UTC
receipt hour. Daily views can include partial first and last days. Missing or undersampled
intervals remain gaps. The sample floors are 1 for p50, 4 for p75, 20 for p95 and 100 for p99.
The keyboard-accessible range control and expandable table expose individual intervals.

The chart and comparisons use percentiles from the underlying event groups. The overall
percentile is calculated independently of the interval percentiles. The budget ring shows the
fraction at or below the target, including samples exactly at 250 ms. The CI check uses
medians of controlled trials. These real-world samples instead reflect the browsers, networks
and releases of people sharing measurements. They count actions, never unique people.

The phase breakdown uses the same journey, route and device. Phase rows can come from
different opens, including versions with an older headline. There is no identifier to join
them. A version, connection or trigger comparison uses just the selected measurement.
The combined daily p95 in the expanded table retains the historical all-device, all-route view.

### What is thrown away

An action is **not reported** when the tab was hidden at any point during it (browsers throttle
background tabs, so the number measures that, not the app), when an interaction ran longer than 30
seconds (the click landed on the page already open, or the tab was parked), or when a navigation
"finished" on the page it started from. The `?perf=1` panel still shows it, marked as not reported.

## Consent

- **Account level, server enforced.** `perf_metrics_consent` holds one boolean per account. The
  ingest route drops events from any account that is not `on`. No row, no table, or a failed read
  all mean *do not collect*.
- **First run.** When no choice exists, the notice appears. Collection starts after the notice
  has painted and the server confirms sharing. The first write only inserts a missing row.
  If a choice was saved on another device in the meantime, that choice wins. "Turn off"
  stops local reporting at once.
- **Settings → Privacy** has the toggle. Turning it off stops new collection on every device.
  The events carry no account key for deleting an individual's past records. The optional
  `perf_prune()` job uses a default retention period of 90 days.
- The client keeps an `"on"` hint in localStorage per account only so the first page view of a
  visit is not missed while the server answers. The server answer overrides it, and nothing in it
  is ever sent. CLS also requires the signed-in consent response to confirm schema support.
  The server checks column availability with a metadata-only request and caches the answer
  for 30 seconds. On an earlier schema, ingestion keeps timings from mixed batches.
- Every ingest request verifies an enabled choice against the database, including after an opt-out
  on a different server. Local opt-out clears the queue immediately. Delayed callbacks lose their
  permission across sign-out and opt-out. Admin HUD access never grants permission to share.

## Security

- **Ingest:** Clerk session required (the proxy protects `/api/*`), cross-site requests refused
  (`Sec-Fetch-Site` / `Origin`), body capped at 16 KB before parsing, 600 requests/hour/user
  (the limiter key is the authenticated id and is not stored with a metric), strict schema, body
  and headers never logged, service-role insert. A missing table returns 204 so the app never breaks.
- **Tables:** row level security on, **no policies**, no access for `anon`/`authenticated`;
  only the server's service role reads or writes. The summary functions are `service_role` only.
- **Reading:** `requireAdmin()` in the admin layout *and* in the page itself. The page reads only
  the percentile functions. No event, account or thread is loaded into it. The local
  `?perf=1` inspector requires its own uncached admin check before displaying diagnostics.
- Percentiles are shown only with enough samples: p95 needs 20, p99 needs 100; below that the row
  says "Not enough data" rather than reporting the worst single event as a percentile.

## Operating it

1. [`perf_metrics.sql`](./migrations/perf_metrics.sql) creates the existing collection tables and
   summary functions. Missing tables disable collection.
2. [`perf_insights.sql`](./migrations/perf_insights.sql) adds a nullable decimal `cls` column,
   makes `ms` nullable, enforces the unit rule and supplies service-only summary, trend and
   breakdown functions. Existing installations only need this second script. After review,
   run its two transactions in order. Old timing data and writers keep working. The
   [rollout decision](./perf/decisions/20261229-layout-stability.md) covers lock waits and rollback.
   Until the upgrade, timing summaries, action budget shares and combined daily history remain available.
3. Optionally schedule `perf_prune()` nightly (statement at the end of the migration).
4. Budgets live in [`budgets.ts`](../lib/perf/budgets.ts): one default (250 ms), per-journey
   overrides. Change a target there, with the reason, never to flatter a number.

## Adding a metric

Add the journey or phase name to `journeys.ts`, start/complete it with `startJourney` /
`completeForJourney`, extend the `CHECK` lists in a new migration, and add a test. Never add a
free-text or id-bearing field: the schema test will fail the build.

## Not covered yet

- Server-side phase rows (e.g. `loadChat`) are reported with the journey that triggered them, so
  they are only as complete as the journey that carried them.
- Counts and bytes (requests before ready, payload size), navigation type and prefetch
  hit versus network: each needs a unit or dimension the table does not have, so they need a
  migration (COA-617, tier 2).
- A `Server-Timing` header from `proxy.ts` (auth wiring; needs approval).
- An agent-readable aggregates endpoint needs a proxy exemption and is awaiting approval.
