# Keyboard focus feedback

For what Lumen means in each theme (natural light in dark, shadow in light), see [Lumen](./lumen.md). This document covers its use as keyboard focus.

**Locked owner direction — 2026-11-11.** Organic uses Lumen, surface changes and text cues
for keyboard focus. Do not introduce surrounding focus rings as the default treatment.

**Locked owner direction — 2026-12-15.** Text fields glow. The lower-edge line is never a field's
focus.

Focus must stay unmistakable. Removing an outline without a visible replacement is not
an implementation of this rule. Keep keyboard navigation, focus restoration and native
control semantics intact.

## Shared default

**Lumen is a glow, never a hard line.** Every text field glows on focus: `organic-lumen-field`
gives a soft Lumen rim in dark and `--cl-lumen-shadow-hover` in light. Shared Input, Textarea and
InputGroup use it. A field built from a wrapper (icon, bare input, hint) or an InputGroup glows as
one surface while its text entry has focus; a field nested inside it defers to the wrapper.
Defined in `styles/FocusFeedback.css` and `llm/design/css/lumen.css`.

Controls that are not text fields (Button, Select trigger, dropdown items, links, checkboxes and
radios) use `organic-focus`, or `organic-focus-scope` for an owned group: a static Lumen wash with
a contrasting lower-edge cue. It preserves the control's background/text pairing, occupies no
layout space and adds no animation. The light appearance uses a deeper Lumen-family ink; the dark
appearance uses the canonical Lumen token from `styles/globals.css`. The scope never applies this
cue to a text input or textarea.

Purpose-built controls may instead use an equally clear surface/text treatment, such as a
contrasting fill plus an underline. Focus must be distinguishable from hover and selection.
Menu arrow-key highlighting should remain visible as well as the selected-value marker.

In forced-colors mode, retain a system-color outline: system accessibility settings may
suppress gradients and shadows. This fallback is deliberate, not a decorative ring. A field that
hides its outline uses `outline-hidden`, never `outline-none`, so the fallback survives.

## Applying the rule

- Use the shared control or add `organic-focus`; do not add `focus-visible:ring-*` utilities.
- A text field glows; it never takes the lower-edge line. Use the shared Input/Textarea, or put
  `organic-lumen-field` on a field wrapper and give its bare input `focus-visible:outline-hidden`,
  not `organic-focus`.
- Use the scope class only for a component's owned controls, not as a global outline reset.
- Inspect light/dark themes and solid, destructive and glass button variants. Preserve text
  contrast; do not replace a primary button's background with a pale focus fill.
- Check Tab/Shift+Tab, menu arrows, Escape and focus return. Verify that the lower-edge cue
  is not clipped. Preserve the forced-colors fallback and reduced-motion behavior.
- When touching a legacy ring-based control, migrate it with a visible replacement. Explicit
  legacy overrides elsewhere still need auditing; do not claim a blanket application migration.
