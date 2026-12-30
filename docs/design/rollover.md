# Rollover

Rollover is how the label of a toggle changes. One motion language, letter after letter, answers
both things a person does to it:

| Action     | What the letters do                                                                                                           |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Hover**  | Ripple: each letter lifts where it stands and settles, from the first letter to the last                                      |
| **Toggle** | Roll: the ending rolls over to the other wording, down to open and back up to close. What both wordings share ("Show") stays put |

It moves text and nothing else. Colour, size, font and focus belong to the button, so it looks the
same in both themes. When the button changes colour, the letters take the new colour in the same
order.

**Related code**

Rollover ships in the package [`@coalescence-labs/design`](../../llm/design/README.md), beside
[Lumen](./lumen.md). It is developed here in `llm/design/`, and Organic uses its source directly.

- Tokens and motion: [`llm/design/css/rollover.css`](../../llm/design/css/rollover.css) (`--cl-rollover-*`), imported by [`styles/globals.css`](../../styles/globals.css)
- Component: `RolloverLabel` in [`llm/design/src/rollover/rollover-label.tsx`](../../llm/design/src/rollover/rollover-label.tsx)
- In Organic: `GrowToggle` with `rolling` in [`components/chat/gen-ui/GrowToggle.tsx`](../../components/chat/gen-ui/GrowToggle.tsx), used for Show more under a long user message
- Organic-only: that row's placement, its focus light and the fade of the message above it stay in `styles/globals.css` (`user-message-more`, `user-message-faded`)

A change to a variable or class name, or to how the effect looks, is a breaking change for the
package: bump its version (see its README).

## Motion

| Token                     | Value                            | Approved range | Use                                      |
| ------------------------- | -------------------------------- | -------------- | ---------------------------------------- |
| `--cl-rollover-duration`  | `280ms`                          | 220–360ms      | One letter's roll, and its colour change |
| `--cl-rollover-ripple`    | `320ms`                          | 220–360ms      | One letter's ripple                      |
| `--cl-rollover-stagger`   | `14ms`                           | 10–20ms        | Delay from one letter to the next        |
| `--cl-rollover-ease`      | `cubic-bezier(0.22, 1, 0.36, 1)` | —              | The roll: quick to leave, soft to land   |

A ripple lifts a letter by 18% of its height at 40% of its time. That height is part of the look,
not a setting.

Slower than the range, the roll reads as a slot machine. The stagger is below the band for
[status text](./motion-and-text-timing.md#practical-industry-bands-typewriter--split-text) on
purpose: nobody reads this label letter by letter, so the letters should read as one movement.
"Show more" finishes rolling in about 320ms and rippling in about 430ms, inside the 500ms budget
for functional motion.

The roll and the ripple use different properties (`translate` and `transform`), so clicking in the
middle of a ripple adds one to the other instead of cutting it off.

## Accessibility

- Screen readers get the current wording as plain text (`rollover-name`). The letters are
  `aria-hidden`. Put `aria-expanded` on the button.
- Reduced motion: no ripple and no roll. The wording changes at once.
- Touch: no ripple, because there is no hover. The roll still answers the tap.

## Rules

1. `RolloverLabel` is the direct child of a `<button>`. The ripple answers the button's hover, not
   the label's own.
2. Use it for a toggle between two short wordings on one line. The label never wraps, and it is
   always as wide as the longer wording, so nothing beside it moves.
3. Start both wordings the same way ("Show more", "Show less"). With nothing shared, the whole
   label rolls.
4. Leave out scripts whose letters join, such as Arabic. Every letter is its own box.
5. Tune it with the tokens, on `:root` or any ancestor. Do not write a duration or stagger into a
   component.

## Not covered here

- **Status labels** ("Thinking", "Searching") burn from one wording to the next, and streamed text
  has its own ripple: see [Motion & character text timing](./motion-and-text-timing.md).
- **Keyboard focus** belongs to the button: see [Focus feedback](./focus-feedback.md).
