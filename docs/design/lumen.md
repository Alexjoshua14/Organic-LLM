# Lumen

Lumen is how Organic shows depth around a surface. It means a different thing in each theme,
because light and dark surfaces tell depth differently.

| Theme     | Lumen is      | What it reads as                                                                                                |
| --------- | ------------- | --------------------------------------------------------------------------------------------------------------- |
| **Dark**  | Natural light | Warm light that comes up out of the dark, behind and around the surface                                         |
| **Light** | Shadow        | The absence of light: a soft shadow that lifts the surface off the page, the way a real object sits in daylight |

A warm glow on a light surface washes out and reads as a stain, so light mode does not use one.
A shadow is what a lit surface casts, so it keeps the same sense of depth and of light acting on
the object. Nothing in light mode is tinted warm.

**Related code**

Lumen ships as the package [`@coalescence-labs/design`](../../llm/design/README.md), developed here
in `llm/design/` and published to npm for other Coalescence Labs apps. Organic uses its source
directly.

- Tokens and every variant: [`llm/design/css/lumen.css`](../../llm/design/css/lumen.css) (`--cl-lumen*`, `--cl-lumen-shadow-*`). Organic sets `--cl-lumen-surface-dark` to `--background-dark` in [`styles/globals.css`](../../styles/globals.css).
- Rim geometry and canonical spec: [`llm/design/src/lumen/use-lumen-rim.ts`](../../llm/design/src/lumen/use-lumen-rim.ts); Organic's wrapper [`components/chat/use-composer-chip-lumen.ts`](../../components/chat/use-composer-chip-lumen.ts)
- Prompt shell: `LumenShell` in [`llm/design/src/lumen/lumen-shell.tsx`](../../llm/design/src/lumen/lumen-shell.tsx), wrapped by [`components/chat/home-composer-lumen-shell.tsx`](../../components/chat/home-composer-lumen-shell.tsx)
- Shared buttons, selectors and menu rows: `organic-lumen-interactive` in `lumen.css` (dark rim, light shadow). Menu navigation's neutral glass and contained rim stay in `styles/globals.css`.
- Organic-only modifiers stay in `styles/globals.css`: the memory halo (`core-input-memory-lumen`) and the chips' glass fill.
- Chips and actions: [`components/chat/composer-action-button.tsx`](../../components/chat/composer-action-button.tsx)
- User messages: `UserMessageSurface` in [`components/chat/user-message-surface.tsx`](../../components/chat/user-message-surface.tsx), with its light and size in `styles/globals.css` (`user-message-lumen`).

Every Lumen variable starts with `--cl-`. A change to a variable or class name, or to how a
variant looks, is a breaking change for the package: bump its version (see its README).

## Dark: natural light

A blurred rounded-rect ring sits in a layer behind the surface (never on its fill) and lights it
from the edge. The band spans −3% to +10% of the surface's smaller side, with an 11% blur; the
chip host leaves room so the glow is not clipped.

| Surface                                  | Resting                   | Hover or focus         |
| ---------------------------------------- | ------------------------- | ---------------------- |
| Engaged chip (`lumen-rim-backlight--on`) | 0.36                      | 0.18                   |
| Inactive chip (`--hover`)                | 0                         | 0.18 peek              |
| Prompt shell (`home-composer-lumen-rim`) | 0.30, breathing 0.28–0.38 | 0.42, breathing paused |
| Memory halo (`core-input-memory-lumen`)  | 0.22, breathing 0.20–0.30 | 0.34                   |
| Selected chat-style card                 | 0.36                      | —                      |

The glass fill on a chip does not change on hover: no teal ghost background, no white flash.

## Light: shadow

Each rim is hidden and the surface itself carries a soft shadow in the **dark theme's background
colour** (`--cl-lumen-surface-dark`; Organic points it at `--background-dark`, the single source `.dark` also reads), so the shadow is the real
absence of that light, not a generic grey.

| Token                  | Value                   | Use                                                                      |
| ---------------------- | ----------------------- | ------------------------------------------------------------------------ |
| `--cl-lumen-shadow-rest`  | `0 2px 8px -2px` at 14% | Engaged chips; the prompt shell at rest                                  |
| `--cl-lumen-shadow-hover` | `0 2px 8px -2px` at 24% | Chip hover; prompt shell focused or hovered; memory halo; selected cards |

Shadows ease in over 200ms on chips and 320ms on the prompt shell, the same timings as the rim.
The shell's breathing is dark-only; the shadow is static. Reduced motion removes the transition.

A surface that shows a shadow only while focused (the editor lab's shell) keeps that rule: the
shadow is removed when focus leaves.

## Variants

Every Lumen surface is one of these. Use one before inventing another; add a new one here first.

| Variant         | Classes                                                                                       | Use                                                                                                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Chip rim**    | `composer-tool-chip-host` › `-stage` › `lumen-rim-backlight`                                  | Buttons and toggles: on (engaged) or a hover peek                                                                                                                                |
| **Shell rim**   | `HomeComposerLumenShell` (`home-composer-lumen-*`)                                            | The prompt shell; sized from its resting height so a growing composer keeps the same glow                                                                                        |
| **Card rim**    | `chat-style-card-host` › `-stage` › `chat-style-lumen-rim`, the card itself `chat-style-card` | A selected or chosen card (style cards, Launchpad starters, active task rows). The card's own edge is Lumen's too: warm in dark, neutral in light; never set it in the component |
| **Orb**         | `lumen-orb`, colour via `--cl-lumen-orb-color`                                                   | Lumen shown on its own, such as Kelvin swatches; dark surfaces only                                                                                                              |
| **User message** | `UserMessageSurface` (`user-message-lumen` › `lumen-rim-backlight--on` + `user-message-surface`) | What the user said, in every thread. The engaged chip's rim and resting shadow at a fixed size: a measured rim would widen into a smudge on a long message. It doesn't react to hover |
| **Panel focus** | `.core-input-options-panel:focus-visible`                                                     | A panel that takes focus: a faint glow in dark, the hover shadow in light, never a ring                                                                                          |
| **Attention**   | `organic-lumen-attention` on an opaque surface                                                | A surface waiting on the person: an approval, a message to send again, an error to act on. Dark: the rim behind the surface at 0.36, breathing 0.26–0.36 on the chip rhythm. Light: the hover shadow, still. The surface must not start a stacking context, or the rim lands on its fill |
| **Surface**     | `organic-lumen-surface`                                                                       | A surface that isn't pressable, such as a Stage piece: hover lifts it softly. Dark: the rim at `--cl-lumen-surface-hover` (0.18). Light: the resting shadow. Same stacking rule as Attention |
| **Scope**       | `organic-lumen-scope` on an owned region; `useLumenPress`, `useLumenRequest`, `useLumenActivity` | Lumen in place of hover fills, as `organic-focus-scope` does for focus. Controls (the roles that take a pointer) lift at `--cl-lumen-control-hover` (0.36) in dark and the hover shadow in light. A press fades the light to the surface level and back over `--cl-lumen-pulse-duration` (twice the Lumen fade). A pending request breathes like an engaged chip; one that took longer than 2 seconds (the owner's threshold, `LUMEN_RESULT_AFTER_MS`) pulses to the engaged level once for success, twice for failure. Composer chips, prompt-shell controls, `organic-lumen-interactive` and links in running text keep their own treatment |

Within a scope, hover changes light, not fill: a tool loses its hover background, and a pressed
or open tool keeps the fill that marks its state. Reduced motion keeps the levels and drops the
pulses, breathing and fades; `useLumenPress` then marks nothing, and its mark always clears
within `LUMEN_PRESS_CLEAR_MS`. `useLumenRequest` follows one control's own request.
`useLumenActivity` follows work a control stands for but didn't start, such as an agent's turn,
and reports success only when the caller passes no error.

## Rules for a new lumen surface

1. Provide **both**: the dark rim and the light shadow, from the tokens above.
2. In light mode hide the rim and put the shadow on the surface's own stage, using its radius
   variable (`--cl-lumen-shell-radius`, `--cl-lumen-chip-radius`).
3. Do not tint the light shadow warm, and do not stack a rim and a shadow in one theme.
   That includes the surface's own border: a warm `--cl-lumen-rim` border written into a component
   shows in light mode too. Put a lit edge in the variant's CSS, per theme.
4. Use `--cl-lumen-shadow-*` and `--cl-lumen-surface-dark`; do not write a new shadow literal. If the
   depth you need does not fit these two steps, ask whether to change or add a token (see
   [Spacing](./spacing.md#when-a-request-does-not-fit-the-tokens)).

## Not covered here

- **Keyboard focus** is a soft fill inside this glow or shadow, not a rim: see
  [Focus feedback](./focus-feedback.md).
- **The auto-model pill** carries its own light handling.
- **Admin index cards** still use a warm Lumen-tinted shadow in light mode. It predates this
  rule and should move to the shadow tokens.
