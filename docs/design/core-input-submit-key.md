# CoreInput send key

The key that sends a message is a preference. Arcadia sends with **Shift+Enter** by default, so
Enter adds a line. Other CoreInput surfaces keep Enter until they opt in (COA-856).

**Related code**

- Model, validation and matching: [`submit-binding.ts`](../../lib/core-input/submit-binding.ts)
- The composer's key handler and timeout: [`submit-keys.ts`](../../components/chat/core-input/editor/submit-keys.ts)
- Hint beside Send: [`submit-key-hint.tsx`](../../components/chat/core-input/submit/submit-key-hint.tsx)
- Setting (Settings → Chats): [`submit-key-setting.tsx`](../../components/settings/submit-key-setting.tsx)

## Choices

- Presets: Shift+Enter (default), Enter, ⌘/Ctrl+Enter.
- Custom: one key combination, or two in a row (Emacs style, e.g. Ctrl+X then Ctrl+S), recorded
  from real presses.
- The send button always works. Reset returns to the default.

## Safety rules

A custom key must never fire while someone types or take a key the browser keeps:

- A letter, number or punctuation key needs Ctrl or ⌘. Plain keys, Shift+letter and Option/Alt+letter
  (types characters on a Mac) are rejected; so is Ctrl+Alt without ⌘ (AltGr on many layouts).
  Enter-based keys are allowed, but a sequence can't start with one, so Enter still adds a line.
- Browser- and OS-reserved keys are rejected: Ctrl/⌘ + W, Q, T, N, R, L; ⌘H and ⌘M; Tab and Esc;
  keys that move or edit text. Reserved letters are checked on the physical key and on the
  layout's letter.
- The app's own shortcuts (Guide → Shortcuts) are rejected.
- Copy, paste, cut, undo, redo and select all can't be the whole send key; inside a sequence they
  are allowed with a note that the composer gives them up.
- Input-method composition (`isComposing`, keyCode 229) never sends. Only keys in the active
  binding are intercepted. The saved value is validated again on every read, and an invalid one
  falls back to the default without touching other settings.

## Timing

| Token                         | Value   | Approved range | Why                                                                                                    |
| ----------------------------- | ------- | -------------- | ------------------------------------------------------------------------------------------------------ |
| `SUBMIT_SEQUENCE_TIMEOUT_MS`  | 1500 ms | 1000–2000 ms   | Long enough for a deliberate second chord; short enough that a stray first chord can't send a later keystroke. |

A modifier pressed on its own between the steps keeps the sequence waiting without extending it.
A held key's repeats never advance a step. Leaving the draft drops a waiting sequence.

## The hint

The desktop footer shows the key in small muted text beside Send ("Shift+Enter to send"). While a
sequence waits for its second step the hint names that step in foreground text, and a polite live
region announces it. The compact row has no room for it: the send button's title and
`aria-keyshortcuts` carry the key, and the announcement still plays. Touch-only devices show no
hint and keep every key for editing.
