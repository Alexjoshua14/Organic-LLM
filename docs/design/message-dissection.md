# Message dissection

Code: `lib/dissection/`, `components/chat/dissection/`, `hooks/use-dissection-title.ts`.

The microscope action on an assistant reply (beside read-aloud, pin and copy) turns the reply
into a card showing what went into it. The card covers:

- the tokenizer's estimated context breakdown from before the send
- provider-reported fresh input, cache reads, cache writes and output (totals across model calls)
- the complete Gateway-billed cost when the provider reported one — never a list-price split
- the cache hit rate
- the exact messages in the window
- memories
- the tools that were armed and called
- any other models it delegated to
- **admins only:** assembled subagent calls (model, effort, tool and memory counts, refs,
  reservation status). Never assignment bodies, memory text or other private context. Closed when
  the card opens, like the other drill-downs. Hidden for everyone else.

## Layout and layers

- The card takes the thread's column: the same `max-w-232` width and gutters as the
  conversation, measured from a hidden reference box rather than hard-coded.
- The conversation stays mounted underneath, invisible and `aria-hidden`, so its scroll position
  survives. The card sits above it in its own layer. A shield takes its pointer input, and focus
  landing in it moves on to the card (or, going back, to the control before the thread).
- **Hiding it must not restyle it.** A long thread is thousands of nodes, and restyling all of them
  blocked both opening and closing (COA-1033). Three things do that, so avoid them on the thread:
  - an inherited change: `inert`, `user-select`, `pointer-events`, and in WebKit `opacity: 0`
    (hence `0.001`, with a clip once the fade ends)
  - a class change on the thread, in Chromium: the typography plugin's `[class~="not-prose"] *`
    makes any ancestor's class matter. State is `data-dissection-thread` instead.
  - a new last sibling, in WebKit: Tailwind's `space-y-*` uses `:not(:last-child)`, which restyles
    every earlier sibling. The card mounts inside an always-present `data-dissection-host`.
- **The card has its own loading boundary.** Its code loads on first use. Without the boundary, the
  first open suspended the whole page: the thread flashed to its loading skeleton and the card
  stayed unplaced in the stage's corner.
- The trade: Find and Select All can still reach the hidden thread's text, which `inert` prevented.
- Shell chrome (sidebar trigger, control cluster, composer) does not move. The column uses
  `triggerInsetY` from `lib/layout/nav-chrome.ts` for the phone safe area and keeps the full
  `md:pt-16` band on desktop so a narrow card clears both corners and Arcadia's Multiagent button.
  The chrome is stacked above the card, so clearance has to come from layout: a card that starts
  higher puts its close button under the sidebar trigger. `tests/e2e/dissection.spec.ts` hit-tests
  the whole target from 320 to 1280 px and with a notch, in Chromium and WebKit.
- Closing restores the scroll position recorded when the card opened, before the card springs
  back, so it lands on its reply. The position is used once, so a later send stays at the end. Sending a message also closes it. On touch, a downward swipe
  on the header also dismisses (`DISSECTION_DISMISS_SWIPE_DISTANCE`).

## Motion

- **Card geometry.** The card's position and size use the shared spring
  (`regular_spring_config` in `@organic-llm/morph-physics`), the same spring as the chat ↔ rabbit
  hole morph. It opens from the reply's own box and returns to it on close. The solver splits long
  frames into short steps, so slow frames can't throw the card off-screen (COA-994).
- **Reduced motion.** The card appears and leaves in place.
- **Section timing.** Sections arrive after the shell has mostly grown, one beat apart.

| Constant (`lib/dissection/motion.ts`) | Value | Approved range | Why                                                 |
| ------------------------------------- | ----- | -------------- | --------------------------------------------------- |
| `DISSECTION_CONTENT_DELAY_S`          | 0.12s | 0.08–0.16s     | Sections wait for the shell to grow                 |
| `DISSECTION_SECTION_STAGGER_S`        | 0.05s | 0.03–0.07s     | Read as a set, not a list                           |
| `DISSECTION_SECTION_ENTER_S`          | 0.22s | 0.18–0.28s     | Settle, don't slide                                 |
| `DISSECTION_CHAT_FADE_MS`             | 200ms | 160–240ms      | The thread hands over under the card                |
| `DISSECTION_CLOSE_MS`                 | 320ms | 260–380ms      | Spring back onto the reply, then unmount            |
| `DISSECTION_TITLE_SWAP_S`             | 0.18s | 0.12–0.22s     | Heuristic → written title, a quiet crossfade        |
| `DISSECTION_DISMISS_SWIPE_DISTANCE`   | 56    | 48–64          | Header swipe that dismisses without fighting scroll |

## Title in under 125 ms

1. **Written when the reply finishes.** After a reply finishes streaming, GPT-6 Luna (ZDR)
   writes a one-line title and stores it on the message as a `data-dissection` part. A reply
   that already fits on one line is its own title, so no model is called.
2. **Prefetched on hover.** Hovering or focusing the action prefetches that stored title.
3. **Never empty.** Until the title is available, an instant heuristic shows: the first heading,
   otherwise the first sentence or clause. It is synchronous and well under 5 ms. The written
   title crossfades in when it arrives.

## Layout of the card

- **Context estimate** reuses the context-usage panel's own visuals, `ContextDonut` and
  `ContextCompositionBar` from `components/chat/context-budget-indicator.tsx`, so the two read as
  one system. Don't redraw them here. Label it as the tokenizer estimate from before the send;
  when the provider later reports a clearly different input total, say so.
- **Two levels.** Opening the card shows summaries only. Every drill-down is one closed line
  (`Disclosure` in the card) that opens on demand. That covers the messages in the window and
  the per-tool breakdown. Nothing detailed is open when the card arrives.
- **Tool outputs by tool** is one of those lines under the context bar ("Tool outputs ≈127k ·
  most from …"). Opened, it lists every contributor to the "Tool outputs" segment: calls,
  largest call, tokens and share. Rows use the segment's JSON serialization, so they add up to
  it. Reasoning and file parts count in that segment, so they get rows too.
- **Pills and spacing.** Tools are `ContextPill`s, the context-usage panel's own pill. Sections are
  divided (`divide-y`) and spaced `py-stack-xl`. Within a section, blocks are `space-y-stack-lg`,
  and a label sits `stack-xs` from its content, so things that belong together read together.
- **Measured tokens and cost.** Token cells show provider-reported fresh input, cache reads
  (with hit rate), cache writes and output — no dollar splits beside them. Cost is the complete
  Gateway-billed amount only (`formatGatewayUsd`), with the precision available; when the
  Gateway did not report one, say it is unavailable and show no estimated dollars. Multi-call
  replies say the total covers every model call in the reply. Guard and admission estimates stay
  on their own path; dissection does not reuse them as money.
- **Close control.** The close button sits on the left of the header at the 44px touch target
  (`size-11`), clear of the preferences cluster.
- **Bottom clearance.** The measured column fills the stage with `inset-0`. In Arcadia only
  the transcript extends behind the dock using `--arcadia-composer-height`. The stage already
  ends at the dock, so the card needs just `pb-inset-sm`. Ordinary chat uses `pb-12` to clear
  the dock's `-mt-10` overlap and leave the same gap. Gutters match the composer's (`px-4`,
  `sm:px-7`).

## Lumen

The model dot uses Lumen.
