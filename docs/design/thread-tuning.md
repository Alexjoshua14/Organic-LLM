# Thread tuning

Experimental (Settings → Thread tuning). Arcadia only. Code: `lib/thread-tuning/`,
`components/chat/thread-tuning/`, `hooks/use-thread-tuning-session.ts`.

Two per-thread settings the owner writes in plain words, sharing one panel:

- **Intent** — what the thread is for ("Ideating advanced tech product"). Auto pins a core model
  for it; every Auto turn in the thread uses that model and gets a brief on why it was chosen,
  its strengths and weaknesses, and when to delegate.
- **Persona** — how the thread answers ("Be more concise"). Each instruction is merged into one
  short persona block for the thread.

## Entry points

- The pencil beside the Auto pill (shown only while Auto is selected) opens **Intent**.
- `/intent …` and `/persona …` open the panel and submit the argument when there is one.
- The panel's Intent / Persona tabs switch modes.

While the panel is open it owns the composer the way `/btw` does: sends go to the intake,
the context budget hides, and closing returns the composer to the thread. Only one side panel
(tuning or `/btw`) is open at a time.

## Pencil icon

An SVG drawn in parts so each can move on its own (`thread-tuning-edit-button.tsx`):

| Part | State | Motion |
|------|-------|--------|
| Body | hover / focus | leans back (rotate), overshoot ease |
| Body | press | leans further and scales down slightly |
| Underline | hover / focus / panel open | draws itself in (dash offset) |
| Lumen point | intent pinned | fades and scales in at the nib |

It is a `ComposerActionButton`, so hover and keyboard focus get the composer chip's Lumen rim;
`organic-focus` keeps focus visible.

## Rejected input

When the intake rejects the text, the composer shakes once and the text returns to it (only if
the owner has not started a new draft). Reduced motion swaps the shake for a brief dim.

## Timing

Constants live in `lib/thread-tuning/motion.ts` and reach CSS through `--tt-*` properties.

| Constant | Value | Approved range | Why |
|----------|-------|----------------|-----|
| `THREAD_TUNING_ICON_TILT_MS` | 180ms | 140–220ms | A lean felt more than watched |
| `THREAD_TUNING_ICON_DRAW_MS` | 260ms | 200–320ms | Long enough to read as drawing |
| `THREAD_TUNING_REJECT_MS` | 360ms | 300–420ms | One clear "no", over before the eye leaves |
| `THREAD_TUNING_PANEL_ENTER_S` / `EXIT_S` | 0.2s / 0.14s | matches `/btw` | Exits faster than entrances |
| `THREAD_TUNING_STARTER_STAGGER_S` | 0.04s | 0.03–0.06s | Starters arrive as a set, not a list |

## Intake and trust

1. A free pattern scan (`scan.ts`). Smuggling characters and chat-template role tokens are
   rejected outright; injection-shaped text is flagged.
2. Jev, ZDR, reviews and polishes the text (label in the knowledge-capsule grammar, domain
   weights, depth) or merges the persona.
3. Anything flagged goes to a stronger ZDR reviewer with no tools, the text fenced by a random id.
   An attack verdict rejects; a failed review rejects.
4. Model output is scanned again before use. The server signs the result (`token.ts`); the chat
   route trusts only tokens it signed for that owner and thread, and scans their text again.

Rejections are logged on the server with the stage, rules and a fingerprint, never the text.
