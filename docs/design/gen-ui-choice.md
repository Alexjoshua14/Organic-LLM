# Gen UI choice buttons

Use a choice when the user can answer by selecting one or more concrete options. A native radio group handles mutually exclusive actions. Checkboxes let the user approve independent actions together. The optional Something else button focuses the composer and leaves any draft intact.

The selected labels become compact chips. A typed reply closes the earlier card. Reloading reconstructs both outcomes from the conversation, using the selection receipt on the user message when present. The [Gen UI Lab](../../app/sandbox/prototypes/gen-ui-lab/page.tsx) includes open and submitted examples of both modes and the collapsed state.

## Motion

Constants are in [choice-motion.ts](../../components/chat/gen-ui/blocks/choice-motion.ts). The transitions use the existing 150 ms and 200 ms duration steps. Shared glass and focus styles carry theme and keyboard feedback.

| Transition | Value | Approved range |
| --- | --- | --- |
| Option list collapse | 150 ms ease-out | 120–180 ms |
| Selected chip reveal | 200 ms ease-out | 180–240 ms |
| Reduced motion | Instant | 0 ms |

The option list clears first so that choices no longer available do not compete visually with the selection. A collapsed card has no remaining controls.
