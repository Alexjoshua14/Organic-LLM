# Media bar

The read-aloud player and the live voice bar are one object to the user: a bar that slides out from
behind the composer. They share a shell and nothing else.

| Owned by the shell (`components/media-bar/`) | Owned by each bar                                              |
| -------------------------------------------- | -------------------------------------------------------------- |
| Shape, edge, resting glass, height           | Role, label and live-region wording                            |
| Control size, hover and focus treatment      | Playback or call state, and every handler                      |
| Slide in and out, reduced motion             | What its controls are and when they show                       |
| Focus return on close                        | `<audio>` (`TTSDockBar`) and the call (`VoiceSessionProvider`) |

## Rules

- **Live voice wins.** `voiceOccupiesMediaDrawer` decides. The read-aloud player is unmounted in the
  same commit the live bar appears, with no exit animation, so two bars are never on screen.
- **FluidGlass means the mic is open.** Only a connecting or live call passes it as the shell's
  `surface`. Read-aloud and a paused call use the resting glass.
- **"Mic off" is never truncated.** A paused bar wraps its text and drops the Resume icon first.
- **Full touch targets.** Controls are 44px. The part of an attached bar tucked behind the composer
  is padding, so the composer never covers a control or its focus cue.
- **Same place, in flow.** Both bars reserve their space above the composer, so neither covers the
  thread and a handoff moves nothing. With no composer, both use `MEDIA_BAR_PAGE_POSITION`.
- **A closing bar is inert.** Its audio or call has ended; nothing in it can be pressed again.

## Motion

`media-bar-timing.ts`: 420ms in on the standard settle curve, 220ms out. Under reduced motion the
bar fades without moving.

## Checks

`tests/e2e/voice-bars.spec.ts` runs in Chromium and WebKit through `bun run test:composer`. It turns
WebGL off, so FluidGlass itself is covered by the screenshots and `/sandbox/prototypes/voice-bar`.
