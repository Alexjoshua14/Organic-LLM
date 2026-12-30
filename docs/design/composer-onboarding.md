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
`VOICE_BAR_HEIGHT_PX` / `VOICE_BAR_TUCK_PX`). It is plain markup portaled into the CoreInput
panel slot, hanging from a zero-height anchor directly above the shell, so it never moves the
page or the draft. It is deliberately not a popover: a popover would trap Tab, take Escape from
the whole page, and count as an open layer to everything else.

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
| `send-key` | Arcadia, fine pointer, send key isn't Enter | A **slip**: plain Enter adds a line to a one-line draft, then a pause (`slipPauseMs`) or Backspace. Any other key means the line was wanted. Not a slip: Enter that is part of the send key, Enter while a reply streams, or Enter that starts or continues a block (code fence, list, heading, quote). | A send from the key |
| `search-memory` | Chat, Arcadia | A reply lands, then settle and idle with an empty draft (tip pacing) | A chip toggled. Compact: step 1 points at Options, step 2 at the chips inside it |
| `btw` | Arcadia, after a reply | A message starting "btw" went out without the slash and its reply landed; only after `send-key` and `search-memory` are done or declined (or can never run in this composer, like `send-key` where Enter sends) | `/btw` runs |
| `thread-reference` | Chat, Arcadia | Never (ask for it) | A thread attached (the + menu it's picked from doesn't end the lesson) |

`search-memory` replaces the `composer-search-memory` feature tip where lessons run (CoreInput
stops passing that tip while `lessons` is set). Anyone who already closed that tip is not pushed
the lesson.

Copy is generated from the person's own send key (`sendKeyInstruction` in
`lib/onboarding/lessons.ts`): Shift+Enter reads "Enter adds a line. To send, hold ⇧ Shift and press
↵ Enter."; a two-step key reads "press Ctrl X, then Ctrl S". When a lesson is done, the tab states
what happened ("Shift+Enter sends. Enter adds a line.", "Memory off. Nothing is saved or
recalled.") and never praises. Facts name keys in words on every platform, because they are also
read aloud. Lessons call controls by their own names (Web search, Memory, Reference a thread).
Composer settings save per thread and seed new threads, so the memory and search facts name no
scope.

## Guided run

**Start lessons** (Guide → Composer, the lab) runs every lesson the composer on screen can teach,
one after another (`startLessonRun` in `lib/onboarding/lesson-runtime.ts`).

- **Leaves out, never stalls.** A lesson that can't run here (another surface, no reply yet, a
  key lesson on touch) is left out at the start. A lesson whose control is missing when its turn
  comes is skipped.
- **Advances by doing.** Each lesson finishes the usual way. Its fact holds for `factHoldMs`,
  then the next lesson waits like any asked-for lesson, and also waits out a reply on its way.
- **Stays with you.** A send or a streaming reply doesn't end a run's lesson. Esc, a thread
  change or something opening elsewhere ends the run.
- **Progress is dots,** one per lesson, before the line: done ones solid, the current one in
  Lumen (warm light in dark mode, a neutral lift in light), the rest faint. On screen, state is never words; the Guide's rows use the same dot, and
  screen readers hear the word.
- **A calm close.** After the last lesson, every dot lights and one line says where to find the
  lessons again. No sweep, no praise.
- A run is asked for, so it spends no push budget.

## Cues

Every lesson with a control points at it: the search and memory chips (Options first on a
compact layout), Send (`data-lesson-target="send"`) and the + menu (`data-lesson-target="add"`).
`/btw` is typed, so it has none. A control inside a Lumen chip host lights through its rim. Any
other control, such as the full footer's Send, takes a soft Lumen glow around itself in dark
mode and the hover lift in light mode. It is never a line or an outline, except under forced
colours.

## Dismissal and recall

- **Doing it** completes the lesson.
- **Esc** (keycap button, or Escape while focus is in the composer and none of its own panels is
  open) declines it for good; on touch the button reads **Hide**. Escape anywhere else stays the
  page's. A newer lesson `version` starts the lesson's record over, so it can show again.
- **Implicit closes**: another send, a thread or route change, a layout change, something else
  opening. The lesson hides for the tab session; the second time, for good.
- **Asked for** (Guide, Aion): skips pacing and the lesson's history, spends none of its two
  pushes or the daily cap, is refused with a reason during a voice session or a streaming reply,
  waits up to `LESSON_PULL_WAIT_MS` for the Guide to close, and puts the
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
The others follow the window. One lesson per thread visit. A lesson whose moment comes under the
cooldown or the daily cap is dropped, not queued: it would arrive long after the reply it was
for.

While a lesson is on screen it holds onboarding (`holdOnboarding`), so feature tips wait; a lesson
never appears while a feature tip is open.

## Motion (proposed values)

Source of truth: `lib/onboarding/lesson-motion.ts`; CSS reads them as `--lesson-*` properties.
Entrance and exit reuse the approved tip values.

| Constant | Value | Range | What |
|----------|-------|-------|------|
| `enterMs` / `exitMs` | 160 / 100ms | tip values | Fade, plus a 4px rise from under the shell |
| `keycapEchoMs` | 60ms | 0–80 | A keycap lights this long after the real key goes down, and fades over `exitMs` as it's let go |
| `cueBreathMs` | 2400ms | 2000–2400 | One pass on the control: two breaths, then hold |
| `cueLift` / `cueHold` | +0.28 / +0.18 | 0.24–0.30 / 0.14–0.20 | Rim brightness above the control's own rest level (0 idle, 0.36 engaged) |
| `sweepMs` | 720ms | 600–900 | One band across the tab on completion, transform only: warm light in dark mode, neutral shade in light |
| `factHoldMs` | 2400ms | 2000–3200 | The completion fact stays, then the tab leaves |
| `slipPauseMs` | 1500ms | 1200–2000 | Pause after a stray Enter before the lesson appears |

- **Light mode:** no rim. An idle control takes its hover lift (`--cl-lumen-shadow-hover`) for as
  long as the cue lasts, static, per [Lumen](./lumen.md). Nothing in light mode is tinted warm.
- **Pressed keycap:** a glow in dark mode, the hover lift in light. Its edge never changes colour.
- **Reduced motion:** no breathing and no sweep; the keycap echo stays (it shows state).
- **Forced colours:** a `Highlight` outline on the cued control and a pressed keycap.

## Accessibility

- The visual line (keycaps, icons) is `aria-hidden`. The tab, a labelled group, holds the same
  words as plain text, so it can be read again. One polite live region announces the lesson
  ("…Press Escape in the composer to dismiss it.") and the completion fact, and announces again
  when the same lesson is asked for again.
- The tab takes no focus and never moves the caret. Tab moves through it like any other control.
  The dismiss button's name starts with its visible label ("Esc, hide this lesson"), it shows the
  Lumen focus wash, and dismissing it returns focus to the composer.
- The dismiss hit area is the strip tab's (`.core-input-tab button::after`): 24px visible,
  reaching 14px above the tab. The shell covers its lower edge, so it is about 38px, not 44px
  (see open question 7).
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
dispatched it, read synchronously from `requestComposerSubmit`), a slash command that ran (a
handler returns `false` when it refuses, like `/btw` on an empty thread), a toggle the person
chose, a thread actually attached (not a duplicate, not over the cap), and the compact Options
panel opening. It mounts the layer only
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
7. The strip tab's buttons (the lesson's dismiss, and steer) reach about 38px, not the 44px
   target. Grow the tab, or accept it for a secondary control with Escape as the main way out?
