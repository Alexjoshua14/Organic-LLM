# @coalescence-labs/design

The Coalescence Labs design system, shared across our apps. It is developed inside Organic LLM
(`llm/design/`) and published to npm, so other apps install a pinned version and update when they
choose.

| Part | What it is | Spec |
| --- | --- | --- |
| [**Lumen**](#lumen) | How a surface shows depth | [`docs/design/lumen.md`](https://github.com/Alexjoshua14/Organic-LLM/blob/main/docs/design/lumen.md) |
| [**Rollover**](#rollover) | How a toggle's label changes | [`docs/design/rollover.md`](https://github.com/Alexjoshua14/Organic-LLM/blob/main/docs/design/rollover.md) |

## Install

```bash
bun add @coalescence-labs/design
```

Requirements: React 18 or 19 for the hooks and components. Lumen also needs class-based dark mode
(an ancestor, usually `<html>`, carries `.dark`).

Each part has its own CSS and React entry, so an app takes only what it uses. Every CSS variable
starts with `--cl-`.

## Lumen

| Theme | Lumen is | What it reads as |
| --- | --- | --- |
| Dark | Natural light | A warm rim of light coming up from behind and around the surface |
| Light | Shadow | A soft shadow, in the dark theme's background colour, that lifts the surface |

Every variant provides both.

### CSS

```css
@import "tailwindcss";
@import "@coalescence-labs/design/lumen.css";
/* Optional, Tailwind v4: text-lumen, bg-lumen-rim, border-lumen-deep, … */
@import "@coalescence-labs/design/tailwind.css";
```

Import after Tailwind so the package's `@layer components` rules join Tailwind's layer order.

### Variables

| Variable | Default | Set it to |
| --- | --- | --- |
| `--cl-lumen-surface-dark` | `oklch(0.141 0.005 285.823)` | Your dark theme's background. The light-mode shadow is made from it. |
| `--cl-lumen-orb-size` | `2rem` | The orb's diameter. |
| `--cl-lumen-field-spread` | `1rem` | Blur radius of the dark focused-field glow. |
| `--cl-lumen-orb-color` | base Lumen | A colour for one orb, e.g. `kelvinToCss(2800)`. |

Read-only tokens: `--cl-lumen`, `--cl-lumen-rim`, `--cl-lumen-deep` (RGB channels, for
`rgb(var(--cl-lumen) / 0.2)`), their `-oklch` forms for solid fills, `--cl-lumen-shadow-rest`,
`--cl-lumen-shadow-hover`, `--cl-lumen-duration`, `--cl-lumen-ease`, and the scope's
`--cl-lumen-surface-hover`, `--cl-lumen-control-hover` and `--cl-lumen-pulse-duration`.

The rim hooks write `--cl-lumen-inset`, `-outset`, `-band`, `-blur`, `-bleed`,
`--cl-lumen-chip-radius` and `--cl-lumen-shell-radius` on the host element.

### Variants

| Variant | Markup | Use |
| --- | --- | --- |
| Chip rim | `.composer-tool-chip-host` › `.composer-tool-chip-stage` › `.lumen-rim-backlight` (+ `--on`, `--hover`, `--pulse`) and the button `.composer-tool-chip` (`-active` when engaged) | Buttons and toggles |
| Shell rim | `<LumenShell>` | A large surface such as a prompt input |
| Card rim | `.chat-style-card-host` › `.chat-style-card-stage` › `.chat-style-lumen-rim` + `.chat-style-card` | A selected card |
| Orb | `.lumen-orb` | Lumen on its own, such as a Kelvin swatch. Dark surfaces only. |
| Interactive | `.organic-lumen-interactive` | Shared buttons, selectors and menu rows |
| Attention | `.organic-lumen-attention` on an opaque surface that starts no stacking context | A surface waiting on the person, such as an approval or an error to act on |
| Surface | `.organic-lumen-surface` | A surface that isn't pressable: hover lifts it softly |
| Scope | `.organic-lumen-scope` on a region, with `useLumenPress(ref)` and `useLumenRequest()` | Lumen instead of hover fills for every control in the region, with a press pulse, a pending breathe and a result pulse for slow requests |

The class names come from Organic LLM, where Lumen started. They are part of this package's API.

### React

```tsx
import { LumenShell, useLumenRim, useLumenRimHostRef } from "@coalescence-labs/design/lumen";

// Shell rim around a prompt input
<LumenShell surface="[data-prompt]">
  <div data-prompt className="rounded-xl">…</div>
</LumenShell>;

// Chip rim
function Chip({ on }: { on: boolean }) {
  const hostRef = useLumenRimHostRef();
  useLumenRim(hostRef, { target: ".composer-tool-chip" });

  return (
    <span ref={hostRef} className="composer-tool-chip-host relative inline-flex">
      <span className="composer-tool-chip-stage relative inline-flex">
        <span aria-hidden className={`lumen-rim-backlight ${on ? "lumen-rim-backlight--on" : "lumen-rim-backlight--hover"}`} />
        <button className={`composer-tool-chip relative z-10 ${on ? "composer-tool-chip-active" : ""}`}>…</button>
      </span>
    </span>
  );
}
```

Also exported: `lumenRimGeometry`, `LUMEN_RIM_RATIOS`, `kelvinToRgb`, `kelvinToCss` and the
Lumen Kelvin anchors (`LUMEN_KELVIN_DEEP` 2800K, `LUMEN_KELVIN_BASE` 3000K, `LUMEN_KELVIN_RIM`
3200K).

## Rollover

A toggle's label in one motion language, letter after letter: hovering ripples the letters where
they stand, and toggling rolls the ending over to the other wording ("Show more" to "Show less").
What both wordings share stays put.

It moves text and nothing else. Colour, size, font and focus come from your button, in either
theme.

### CSS

```css
@import "@coalescence-labs/design/rollover.css";
```

It needs neither Tailwind nor Lumen. `RolloverLabel` does need this file: without it, both wordings
show at once.

### Variables

| Variable | Default | What it sets |
| --- | --- | --- |
| `--cl-rollover-duration` | `280ms` | One letter's roll, and its colour change. Stay within 220–360ms. |
| `--cl-rollover-ripple` | `320ms` | One letter's ripple on hover. Stay within 220–360ms. |
| `--cl-rollover-stagger` | `14ms` | The delay from one letter to the next. Stay within 10–20ms. |
| `--cl-rollover-ease` | `cubic-bezier(0.22, 1, 0.36, 1)` | The roll's easing. |

Set them on `:root` or any ancestor of the label. `RolloverLabel` writes `--cl-rollover-letter` and
`--cl-rollover-place` on each letter.

### React

```tsx
import { RolloverLabel } from "@coalescence-labs/design/rollover";

<button aria-expanded={open} type="button" onClick={() => setOpen(!open)}>
  <RolloverLabel closed="Show more" open={open} opened="Show less" />
</button>;
```

`RolloverLabel` must be the direct child of a `<button>`, because the ripple answers the button's
hover. Screen readers get the current wording as plain text. With reduced motion the wording
changes at once.

## For coding agents: `/transpile`

Lumen and Rollover are meant to travel beyond React and CSS. The package ships two
[agent skills](./skills/) that let a coding agent (Claude Code, Codex, a local model, anything
that can read files and run commands) rebuild the **latest** version of either natively in another
technology, such as SwiftUI, a Rust TUI, Blender, Godot or Flutter, and integrate it into your
project.

| Skill | Does |
| --- | --- |
| [`transpile`](./skills/transpile/SKILL.md) | Ports a system to a target: separates its essence (intent, ratios, states, timings, rules) from the web mechanism, maps each platform assumption to the target with a grade (exact, equivalent, approximated, omitted), fits the project's conventions, verifies parity, and records provenance so the port can be updated. |
| [`survey`](./skills/survey/SKILL.md) | Builds a current, cited model of a system from the published source and spec, with coverage checks, and diffs it against a previous model. `transpile` runs it first, every time. |

The skills hold the *method*, never a copy of the design: every value comes from the version being
read, so a port is always of the current design, and updating a port means re-surveying and
applying the "Changes since" diff.

**Use it:**

```bash
bun add -d @coalescence-labs/design          # or npm pack it anywhere
# Claude Code: make it a slash command in this project
mkdir -p .claude/skills && ln -s ../../node_modules/@coalescence-labs/design/skills/transpile .claude/skills/transpile && ln -s ../../node_modules/@coalescence-labs/design/skills/survey .claude/skills/survey
```

Then ask: *"/transpile Lumen to SwiftUI for this app"*, or name Rollover instead. For other agents,
point them at `node_modules/@coalescence-labs/design/skills/transpile/SKILL.md` (or the same path on
[unpkg](https://unpkg.com/@coalescence-labs/design/skills/transpile/SKILL.md)) and ask them to
follow it.

## Versioning

Semver. Renaming a variable or class, or changing how a variant or effect looks, is a breaking
change (a minor bump while at 0.x, a major bump from 1.0).

## Releasing

Releases are published from GitHub Actions with npm trusted publishing: bump `version` here, then
push a tag `design-v<version>` (e.g. `design-v0.2.0`). See `.github/workflows/design-publish.yml`.

## License

Apache-2.0
