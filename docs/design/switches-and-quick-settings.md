# Switches and quick settings

Use `Switch` from `components/design-system/switch.tsx` for new switches. It keeps
HeroUI's `isSelected`, `onValueChange`, disabled, form, and input-ref APIs, with
Organic's glass styling applied by default. The existing Radix entry point at
`components/third-party/ui/switch.tsx` shares the same material and dimensions;
its `checked` / `onCheckedChange` API stays intact.

The visual track is 36 × 20px, with a 14px thumb. Both use the existing neutral
smoke `glass()` primitive. The unchecked track retains the default neutral color;
checked tracks retain their semantic color at 80% opacity, with a near-white
thumb. HeroUI color variants and slot overrides remain available. Motion uses
the underlying switch transitions and stops under reduced motion.

Visual size and pointer targets are separate: the HeroUI wrapper reserves at
least 44 × 44px. The Radix control extends its pointer target to 44 × 44px with a
pseudo-element, without increasing its layout size in existing compact toolbars.

The top-right settings toggle opens Quick settings. **Help** closes the sheet to open
the Guide, where a lesson can hand focus to the composer. **Usage** returns to the
sheet on close. The theme control stays in the sheet.

Quick settings uses one label-and-control row per option, with 8px between rows.
Descriptions live in `QuickSettingRow` popovers instead of taking space below
each label. Hovering the feature's text shows its caption only after an intentional
pause; focusing it shows the caption immediately; tapping or clicking pins it until
another tap, outside interaction, or Escape. Opening a caption never changes the
setting. Popovers are portaled above the sheet, constrained to available viewport
width, and do not change row layout or steal focus. The sheet initially focuses its
own container so no caption opens merely because the panel was opened.

## Caption tip pacing (approved values)

Source of truth: `components/settings/caption-tip-timing.ts`, mediated by
`createCaptionTipController` / `CaptionTipScope`.

| Rule | Value | Why |
|------|-------|-----|
| Intentional hover before show | 2500 ms | Accidental skims should not open tips. Research band for a pause is 2–3 s. |
| Warm sibling handoff | 180 ms | Moving from one label to another should feel continuous, not another long wait. |
| Handoff window after close | 450 ms | Leaving one caption and entering another nearby still counts as a handoff. |
| Close grace into popover | 120 ms | Cross the 4px gap into the caption without it vanishing. |

Only one caption is open at a time — including while another would otherwise still be
exiting. Keyboard focus and pin open immediately; touch does not open on hover and
still pins on tap. Keep this grace brief (100–150ms). This supports the
[W3C hover/focus requirements](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html)
for dismissible, hoverable, persistent content. Popover positioning and dismissal
use the existing [Radix Popover](https://www.radix-ui.com/primitives/docs/popover).

The quick-settings sheet uses `glass({ opaque: true, border: "left" })`; captions
also use opaque glass for readable text. Both inherit the primitive's existing
fallbacks for reduced transparency and environments without backdrop filtering.

## Preferences page shell

Full-page Preferences (`/settings`) keeps a stable `max-w-6xl` shell so the tab rail
does not shift when Connectors (or any wider tab) opens. Narrow tabs constrain their
panel measure to `max-w-2xl` inside that shell. Shared pieces live in
`components/settings/settings-shell.tsx`.
