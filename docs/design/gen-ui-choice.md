# Gen UI choice buttons

Use a choice when the user can answer by selecting one or more concrete options. A native radio group handles mutually exclusive actions. Checkboxes let the user approve independent actions together. When the block allows a custom answer, Something else appears as the final option and reveals an inline text field when selected. The user can tab into the field and submit once it contains an answer. A multiple-choice block accepts a custom answer alongside listed options.

The choice uses the shared glass Submit button. On submit, the card contracts to a sentence with the selected labels or custom answer as inline glass chips. The choice block can supply a short `summaryPrefix`, such as “Diving deeper into”. Older blocks use the question as context. The reply stays in conversation history so the model receives it. The UI hides that duplicate reply once it verifies the receipt and can display the answer in the collapsed card. A reply typed in the composer stays visible and closes the earlier card. Reloading reconstructs these outcomes from the conversation. The [Gen UI Lab](../../app/sandbox/prototypes/gen-ui-lab/page.tsx) includes open and submitted examples of both modes and the collapsed state.

## Motion

Constants are in [choice-motion.ts](../../components/chat/gen-ui/blocks/choice-motion.ts). The transitions use the existing 150 ms and 200 ms duration steps. Shared glass and focus styles carry theme and keyboard feedback.

| Transition | Value | Approved range |
| --- | --- | --- |
| Option list collapse | 150 ms ease-out | 120–180 ms |
| Selected chip reveal | 200 ms ease-out | 180–240 ms |
| Reduced motion | Instant | 0 ms |

The option list clears first so that choices no longer available do not compete visually with the selection. A collapsed card has no remaining controls.
