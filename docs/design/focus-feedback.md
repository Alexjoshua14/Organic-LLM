# Keyboard focus feedback

For what Lumen means in each theme (natural light in dark, shadow in light), see [Lumen](./lumen.md). This document covers its use as keyboard focus.

**Locked owner direction — 2026-11-11.** Organic uses Lumen, surface changes and text cues
for keyboard focus. Do not introduce surrounding focus rings as the default treatment.

Focus must stay unmistakable. Removing an outline without a visible replacement is not
an implementation of this rule. Keep keyboard navigation, focus restoration and native
control semantics intact.

## Shared default

`styles/FocusFeedback.css` provides `organic-focus` for an individual compact control and
`organic-focus-scope` for an owned group of compact controls. This treatment combines a static wash with a
contrasting lower-edge cue. It preserves the control's background/text pairing, occupies no
layout space and adds no animation. The light appearance uses a deeper Lumen-family ink;
the dark appearance uses the canonical Lumen token from `styles/globals.css`.

Shared buttons, select triggers and dropdown items use this compact treatment. Focus must be
distinguishable from hover and selection. Menu arrow-key highlighting should remain visible
along with the selected-value marker.

## Fields and writing surfaces

Use `organic-lumen-field` on a native field that owns its focus treatment. For growing note
bodies and multiline editors, this keeps the writing surface stable as the field grows. The
compact wash scales with the height of a textarea and brings its strong lower edge with it.
Leave room inside a scroll container for the field shadow, then check the empty field and a
long note.

- **Dark theme:** a soft outer glow, as on the focused CoreInput options panel. The field's
  fill stays at its resting color.
- **Light theme:** `--cl-lumen-shadow-hover` casts a soft shadow in the dark surface color.
  The field keeps its resting fill and the shadow clears when focus leaves.
- **Composite composer:** use the existing CoreInput [LumenShell adapter](../../components/chat/home-composer-lumen-shell.tsx)
  when the shell owns illumination. Its rim sits behind the dark surface and its light surface
  carries the shadow. The inner editor uses the shell's treatment.

[Strata's note body](../../components/strata/notepad/BlockNotepadSurface.tsx) uses the native
field treatment. Compact row controls around it can still use the compact cue.

In forced-colors mode, retain a system-color outline: system accessibility settings may
suppress gradients and shadows. This fallback is deliberate, not a decorative ring.

## Applying the rule

- Choose the focus treatment by surface size and ownership. Use `organic-focus` for compact controls and `organic-lumen-field` for a growing native editor.
- Use the scope class only for a component's owned controls, not as a global outline reset.
- Inspect light/dark themes and solid, destructive and glass button variants. Preserve text
  contrast; do not replace a primary button's background with a pale focus fill.
- Check Tab/Shift+Tab, menu arrows, Escape and focus return. Compare focused and unfocused
  fields in both themes. Check for clipping around the shadow or compact lower edge.
  Preserve the forced-colors fallback and reduced-motion behavior.
- When touching a legacy ring-based control, migrate it with a visible replacement. Explicit
  legacy overrides elsewhere still need auditing; do not claim a blanket application migration.
