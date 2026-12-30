# Performance journeys

Instrumentation for measuring user journeys, locally (the `?perf=1` HUD) and, for accounts that
share them, as anonymous production timings (see [performance metrics](./perf-metrics.md)):

1. **Page load** — document load of `/`, `/chat/[id]` or `/sandbox/arcadia/[id]` (signed in)
2. **Home → Chat** — Let's Chat / sidebar Chat rail
3. **Home → Arcadia** — open a new thread from the rail or Arcadia index
4. **Switch thread** — a sidebar click, link to an existing conversation or launcher card (`thread-switch`)
5. **Open ⌘K launcher** — keydown to the frame after the surface paints (`launcher-open`)

Phase names and journey ids live in [`lib/perf/journeys.ts`](../lib/perf/journeys.ts).

Besides milestones (an offset from the start), a journey carries **durations**: how long a part
took. They are listed, with what each one means and what is discarded, in
[performance metrics](./perf-metrics.md#where-the-time-goes-durations); the HUD shows them under
"Time spent".

## Arcadia load budget

`bun run test:arcadia-speed` runs the same offline check as CI. Install the locked dependencies
and Playwright Chromium first. No app server, account, external service or model call is needed.
Run it on an idle machine. Use `GITHUB_BASE_REF=main bun run test:arcadia-speed` to reproduce
the release policy locally.

The **Arcadia load budget** job runs alongside the other tests. Inside its own runner, one
Chromium worker measures each case in order so the tests do not compete for CPU. Each case
discards one warmup and takes the median of nine samples. A median over **250 ms** produces
a warning on PRs targeting `develop` and fails the check on PRs targeting `main`, including
`develop` → `main`. Broken fixtures and missing measurements fail on either branch. The
required **Unit & integration** check waits for the test suite and load job to succeed.
Keep that check name in sync with the `main` ruleset.

Each [synthetic history](../tests/fixtures/arcadia-load-threads.ts) gets its own page preparation
and fresh-open median. A single slow case can trigger the warning or block the release.

| Thread size | Coverage |
| --- | --- |
| 0, 1, 2 | Empty style picker, first unanswered prompt and an exchange that fits without scrolling |
| 4, 18 | A long formatted answer, consecutive prompts and code blocks |
| 9, 10, 11 | Both sides of the ten-message limit, an exact page and a page starting mid-turn |
| 13 | Saved tool activity, text before and after a search, and a hidden system event |
| 50 | Three histories with matching replies. Prompts are short, long, or mixed on every page. |
| 222 | The original reference and a second thread with a large Markdown paste and a formatted reply |
| 1,400 | A long history with varied lengths, structured text and multilingual content |

| Stage | What the clock includes |
| --- | --- |
| Page preparation | The Arcadia page reads a synthetic settings cookie and queries a local database double for the thread, messages and worker presence. Timing includes query construction, decryption, conversion and serialization. The query requests eleven rows and returns at most ten messages to the client. |
| Transcript and composer | The two components mount separately at desktop width with reduced motion. |
| Fresh open | The shell and chat mount with the actual serialized page for each history. |
| Switch | A click in a populated shell opens the reference, an empty thread or the large paste. The phone-width case opens the eleven-message thread. |
| Delayed switch | The 222-message reference, saved tool results, mixed 50-message thread at phone width and 1,400-message history each include their own measured preparation, response parsing, rendering and active-stream check. Playwright adds 50 ms per request. Both round trips count toward the same 250 ms budget. |

Phone-width cases allow motion. Desktop cases use reduced motion. The browser marks readiness
on the frame after the newest message is in position and the editor is editable. Empty threads
wait for the style picker. The test also verifies message order and the earlier-page control.
Isolated cases wait only for the component they render. Each fresh document counts the later
of readiness and first contentful paint before taking the median.
Switches start at the click and use readiness because the previous thread already painted.
Each delayed case runs the anonymous timing collector and also times when the form unlocks after the stream check. It counts the later
of the visible thread and the unlocked form, since those two operations overlap.
The `arcadia-load` artifact contains per-run timings and serialized page sizes. Thread bodies
stay on the runner. The job summary lists medians, ranges, byte counts and phase timings.
Compare the isolated timings with the full switch and look at the response time before
changing the shared ceiling in
[`arcadia-load-budget.ts`](../tests/helpers/arcadia-load-budget.ts).

This check uses production-mode components and the app stylesheet. It excludes bundle download,
Next.js routing, live sign-in and a remote database. Use the signed-in journeys below to check
those costs on a deployment.

## Enable

The production collector follows the signed-in account's sharing choice. Settings → Privacy
turns it off. The first-run notice, client hint and server checks are described in
[performance metrics](./perf-metrics.md). Signing in partway through a document enables
subsequent actions only. A direct load can start on the signed-in home page or either thread
route. Document vitals cover other initial pages too.

Admins can request local diagnostics with `?perf=1` and switch them off with `?perf=0`.
The preference is per tab. The HUD, console output, User Timing marks and stored history
require an independent, uncached server admin check. A requested first paint can be
buffered locally during this check. A failed check clears the history and flag. Sign-out drops
the active trace, clears history and disconnects the load observer. Debugging alone never
authorizes reporting. Vercel Analytics is unchanged.

## Headline metric

| Journey | Headline |
| --- | --- |
| Home load | `home:composer-ready` |
| Direct load of Chat or Arcadia, new conversation, switch | `chat:usable` |
| Launcher | `launcher:ready` |

A chat is ready once its conversation is positioned, its editor is editable and the stream
check has unlocked the composer. The observer waits through a paint, scoped to the destination
thread. Empty Arcadia conversations wait for the style picker. Once the reader has seen the
conversation, scrolling up while the stream check finishes does not invalidate that milestone.
`chat:ready` is historical and measured an earlier mount. The dashboard identifies it separately.
On an initial document load, the home and conversation headlines wait for both readiness and
first contentful paint when the browser exposes it. A late paint notification uses the original
paint time. A thread switch already has a painted document, so it uses the conversation checks
alone. The separate document vitals can arrive later. [Cumulative layout shift](./perf-metrics.md#conversation-and-document-timing)
uses a unitless score with its own p75 reference of 0.1.

## HUD

A collapsible glass drawer appears on the right after the admin check succeeds. It survives client navigation.

- **Trace list** — newest first; journey, trigger, headline ms, path at start
- **Expanded row** — client timeline (`+t` from trace start, `Δ` from previous mark) and server phases
- **Copy JSON** — export traces for notes or comparison
- **Clear** — reset the ring buffer

Chrome DevTools Performance panel also shows `ol:<journey>:<phase>` User Timing marks when perf is on.

## How to run trustworthy numbers

1. Prefer **`bun run build && bun start`** over Turbopack dev for comparable timings.
2. Record **warm** runs (after first compile); label cold runs separately.
3. Repeat **5×** and compare **medians**, not single samples.
4. Close DevTools unless you need the waterfall (DevTools can skew timings).

## Server phases

| Phase | Where |
|-------|--------|
| `createChat` | Arcadia creation action and index (`/sandbox/arcadia`); routing is inserted atomically |
| `loadChat` | Chat and Arcadia `[slug]` pages (shared per request via React `cache()`) |

Arcadia creation phases are stashed in-process and merged on `[slug]` after navigation.
The sidebar uses the creation action and navigates straight to the canonical thread; direct
index visits still redirect. On serverless or multi-instance deploys, that gap may appear as
unattributed client time between click and route commit.

## Console logs

With authorized local diagnostics enabled, each completed journey logs one JSON line.

```json
{ "event": "perf_journey_complete", "journey": "to-chat", "headlineMs": 842, ... }
```

Same shape as `homepage_route_client` in the homepage semantic router.

## Out of scope

This tooling measures only. Initial-load optimizations are recorded in the
[Chat and Arcadia initial-load decision](./architecture/decisions/20261009-chat-arcadia-initial-load.md).
Further changes, such as route loading boundaries or collapsing create+load on Let's Chat,
should be driven by the traces.
