# Message dissection

Code: `lib/dissection/`, `components/chat/dissection/`, `hooks/use-dissection-title.ts`.

The microscope action on an assistant reply (beside read-aloud, pin and copy) turns the reply
into a card showing what went into it. The card covers:

- the context segments sent
- fresh, cached and output tokens, with cost for each and in total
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
- The conversation stays mounted underneath with `opacity: 0`, `inert`, `aria-hidden`, no
  selection and no pointer events, so its scroll position survives. The card sits above it in
  its own layer.
- Shell chrome (sidebar trigger, control cluster, composer) does not move.
- Closing restores the scroll position recorded when the card opened, before the card springs
  back, so it lands on its reply. Sending a message also closes it.

## Motion

- **Card geometry.** The card's position and size use the shared spring
  (`regular_spring_config` in `@organic-llm/morph-physics`), the same spring as the chat ↔ rabbit
  hole morph. It opens from the reply's own box and returns to it on close.
- **Reduced motion.** The card appears and leaves in place.
- **Section timing.** Sections arrive after the shell has mostly grown, one beat apart.

| Constant (`lib/dissection/motion.ts`) | Value | Approved range | Why |
|---|---|---|---|
| `DISSECTION_CONTENT_DELAY_S` | 0.12s | 0.08–0.16s | Sections wait for the shell to grow |
| `DISSECTION_SECTION_STAGGER_S` | 0.05s | 0.03–0.07s | Read as a set, not a list |
| `DISSECTION_SECTION_ENTER_S` | 0.22s | 0.18–0.28s | Settle, don't slide |
| `DISSECTION_CHAT_FADE_MS` | 200ms | 160–240ms | The thread hands over under the card |
| `DISSECTION_CLOSE_MS` | 320ms | 260–380ms | Spring back onto the reply, then unmount |
| `DISSECTION_TITLE_SWAP_S` | 0.18s | 0.12–0.22s | Heuristic → written title, a quiet crossfade |

## Title in under 125 ms

1. **Written when the reply finishes.** After a reply finishes streaming, GPT-6 Luna (ZDR)
   writes a one-line title and stores it on the message as a `data-dissection` part. A reply
   that already fits on one line is its own title, so no model is called.
2. **Prefetched on hover.** Hovering or focusing the action prefetches that stored title.
3. **Never empty.** Until the title is available, an instant heuristic shows: the first heading,
   otherwise the first sentence or clause. It is synchronous and well under 5 ms. The written
   title crossfades in when it arrives.

## Layout of the card

- **Context sent** reuses the context-usage panel's own visuals, `ContextDonut` and
  `ContextCompositionBar` from `components/chat/context-budget-indicator.tsx`, so the two read as
  one system. Don't redraw them here.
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
- **Tokens and cost** is one compact row: fresh input, cached input (with hit rate), output and the
  total. Two columns on phones, four from `sm`.
- **Bottom clearance.** In Arcadia, the card is measured in the stage above the composer dock.
  The transcript extends behind the dock using its measured height. The card's column keeps
  `pb-12` for layouts where the composer still overlaps the stage. Gutters match the composer's
  (`px-4`, `sm:px-7`).

## Lumen

The model dot uses Lumen.
