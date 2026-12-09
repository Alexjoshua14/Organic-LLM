# Composer lessons

Short lessons that teach CoreInput in place, on Chat and Arcadia. They sit beside the
[onboarding](./onboarding.md) layers (welcome card, feature tips, Guide) and share their pacing.

## Principles

- **The lesson is part of the composer.** It renders in a tab on the composer's own edge, never a
  card over the thread.
- **Doing it finishes it.** Reading a lesson does not finish it; the action does.
- **It retires once the skill shows up.** A skill used without the lesson finishes it as
  *observed*, so it never appears for someone who already does it.
- **Pushed only at a natural break; asked for any time.** Guide → Composer → **Show me**, or ask
  Aion ("how do I send?").
- **Never in the way.** No focus or caret taken, no reflow, nothing while a reply streams, and no
  lesson stacked on a feature tip.

## Placement: the lesson tab

One place on every layout: a tab at the shell's leading edge. It reuses the CoreInput strip tab
(`.core-input-tab`, `glassPreview` floating, 32px tall with 8px tucked under the shell, from
`VOICE_BAR_HEIGHT_PX` / `VOICE_BAR_TUCK_PX`). It is a non-modal Radix popover anchored to the
shell and portaled into the CoreInput panel slot, so it never moves the page or the draft.

| Level | What |
|-------|------|
| 10 | The shell (covers the tab's tucked edge) |
| 9 | Options panel, slash menu (cover the tab while open) |
| 8 | The lesson tab |
| 0 | The strip (steer tab, live voice bar) |

At rest it is absent; the desktop hint beside Send ("Shift+Enter to send") stays the legend. No
lesson appears while the live voice bar is up.

## Lessons (v1)

| Lesson | Where | Pushed when | Done when |
|--------|-------|-------------|-----------|
| `send-key` | Arcadia, fine pointer, send key isn't Enter | A **slip**: plain Enter adds a line to a one-line draft, then a pause (`slipPauseMs`) or Backspace. Any other key means the line was wanted. | A send from the key |
| `search-memory` | Chat, Arcadia | A reply lands, then settle and idle with an empty draft (tip pacing) | A chip toggled. Compact: step 1 points at Options, step 2 at the chips inside it |
| `btw` | Arcadia, after a reply | A message starting "btw" went out without the slash and its reply landed; only after `send-key` and `search-memory` are done or declined | `/btw` runs |
| `thread-reference` | Chat, Arcadia | Never (ask for it) | A thread attached |

`search-memory` replaces the `composer-search-memory` feature tip where lessons run (CoreInput
stops passing that tip while `lessons` is set). Anyone who already closed that tip is not pushed
the lesson.

Copy is generated from the person's own send key (`sendKeyInstruction` in
`lib/onboarding/lessons.ts`): Shift+Enter reads "Enter adds a line. To send, hold ⇧ Shift and press
↵ Enter."; a two-step key reads "press Ctrl X, then Ctrl S". When a lesson is done, the tab states
what happened ("Shift+Enter sends. Enter adds a line.", "Memory off. No glow: nothing is saved or
recalled.") and never praises. Composer settings save per thread and seed new threads, so the
memory and search facts name no scope.

## Dismissal and recall

- **Doing it** completes the lesson.
- **Esc** (keycap button, or Escape while focus is in the composer) declines it for good; on touch
  the button reads **Hide**. A newer lesson `version` can show again.
- **Implicit closes**: another send, a thread or route change, a layout change, something else
  opening. The lesson hides for the tab session; the second time, for good.
- **Asked for** (Guide, Aion): skips pacing and the lesson's history, spends none of its two
  pushes or the daily cap, waits up to `LESSON_PULL_WAIT_MS` for the Guide to close, and puts the
  caret in the composer for typing lessons (`send-key`, `btw`). Declining an asked-for lesson
  only closes it.

## Mastery

Not tried → **Practising** (finished, or seen unprompted) → **Learned**.

- A use within 10 minutes of the lesson being on screen is prompted and does not count.
- `send-key` is Learned after 5 counted key sends on 2 local days, with 5 since the last slip. A
  slip clears Learned.
- Other lessons are Learned after 2 counted uses on 2 days.
- Once Learned, uses write nothing. Replay onboarding makes lessons new again but keeps Learned.

## Pacing

Pushed lessons claim through the same tip log as feature tips (cooldown, two per 24 hours), under
the onboarding write lock, with tips switched on. `send-key` has audience `everyone`: it may push
outside the 30-day new-account window because it teaches a change to how existing people send.
The others follow the window. One lesson per thread visit.

While a lesson is on screen it holds onboarding (`holdOnboarding`), so feature tips wait; a lesson
never appears while a feature tip is open.

## Motion (proposed values)

Source of truth: `lib/onboarding/lesson-motion.ts`; CSS reads them as `--lesson-*` properties.
Entrance and exit reuse the approved tip values.

| Constant | Value | Range | What |
|----------|-------|-------|------|
| `enterMs` / `exitMs` | 160 / 100ms | tip values | Fade, plus a 4px rise from under the shell |
| `keycapEchoMs` | 60ms | 0–80 | A keycap lights this long after the real key goes down, and lets go at once |
| `cueBreathMs` | 2400ms | 2000–2400 | One pass on the control: two breaths, then hold |
| `cueLift` / `cueHold` | +0.28 / +0.18 | 0.24–0.30 / 0.14–0.20 | Rim brightness above the control's own rest level (0 idle, 0.36 engaged) |
| `sweepMs` | 720ms | 600–900 | One band of light across the tab on completion, transform only |
| `factHoldMs` | 2400ms | 2000–3200 | The completion fact stays, then the tab leaves |
| `slipPauseMs` | 1500ms | 1200–2000 | Pause after a stray Enter before the lesson appears |

- **Light mode:** no rim. An idle control takes its hover lift (`--cl-lumen-shadow-hover`) for as
  long as the cue lasts, static, per [Lumen](./lumen.md).
- **Reduced motion:** no breathing and no sweep; the keycap echo stays (it shows state).
- **Forced colours:** a `Highlight` outline on the cued control and a pressed keycap.

## Accessibility

- The visual line is `aria-hidden`; one polite live region announces the lesson ("…Press Escape to
  hide.") and the completion fact.
- The tab takes no focus and never moves the caret. The dismiss control is a real button with an
  accessible name and a 44px hit area.
- Every lesson is doable by keyboard. Keyboard lessons are skipped on touch-only devices, and Aion's
  card says why ("On this device, tap Send. Return always adds a line.").

## Architecture

| Piece | Path |
|-------|------|
| Catalogue, copy, tricks | `lib/onboarding/lessons.ts` |
| Progress reducers | `lib/onboarding/lesson-state.ts` (record in `onboarding-state.ts`) |
| Pacing and context | `lib/onboarding/lesson-pacing.ts` |
| Composer signals | `lib/onboarding/composer-signals.ts` |
| Ask-for runtime | `lib/onboarding/lesson-runtime.ts` |
| Motion | `lib/onboarding/lesson-motion.ts` |
| Layer, tab, keycaps, CSS | `components/onboarding/lessons/` |
| Guide tab | `components/onboarding/guide-composer-tab.tsx` |
| Aion | `lib/llm/composer-lesson-tool.ts`, `lib/schemas/composer-lessons.ts` |
| Lab | `/sandbox/prototypes/composer-onboarding` |

CoreInput emits signals where an action is accepted: a send (`via: "key"` when the send key
dispatched it, read synchronously from `requestComposerSubmit`), a slash command, a toggle the
person chose, an attached thread, and the compact Options panel opening. It mounts the layer only
when the host passes `lessons`; `chat.tsx` does for Chat and Arcadia, pausing it while a side
thread owns the composer.

State is a `lessons` record in the onboarding state, added without a version bump. A malformed
record resets only itself. A tab still running an older build drops the field when it writes,
which only resets lessons.

## Open questions

1. Approve the six motion constants above.
2. May the light-mode cue breathe? Today it is static.
3. Move the desktop hint into a footer legend cell and teach there, or keep the single tab?
4. After Learned, should the hint beside Send become keycaps, or disappear?
5. `send-key` ignores the new-account window, making it the first "what's new" lesson. OK?
6. Show me moves the caret into the composer. OK?
