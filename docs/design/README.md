# Design backbone

Living design guidance for Organic LLM. Agents and humans should consult these docs
**before** changing motion, typography animation, chat loading states, or related UI
feel — so improvements stay consistent and do not regress quality.

## Documents

| Doc | When to read |
|-----|----------------|
| [Stage grid](./stage-grid.md) | Quiet grid entry/exit, compositor-only layers, no interaction delay |
| [Code blocks](./code-blocks.md) | Default fenced-code block, palettes, highlighting cost and the streaming rule |
| [Lumen](./lumen.md) | Natural light in dark mode, shadow in light mode: tokens, intensities, rules for new surfaces |
| [Rollover](./rollover.md) | A toggle's label: letters ripple on hover and roll to the other wording. Timings and rules |
| [Focus feedback](./focus-feedback.md) | Lumen-based keyboard focus, shared controls and system-color fallback |
| [Blog layout](./blog-layout.md) | Article shell, reading measure, bento index, glass Lumen cards |
| [Gen UI choice buttons](./gen-ui-choice.md) | Fixed-option questions, keyboard interaction, and collapse timing |
| [Spacing](./spacing.md) | Card density, stack/gap/inset tokens, gen-ui vertical rhythm |
| [Switches & quick settings](./switches-and-quick-settings.md) | Compact glass switches, caption popovers, quick-settings density |
| [Context usage](./context-usage.md) | Composer context charts, source colors, percentage ramp, hover labels |
| [Conversation scrolling](./conversation-scrolling.md) | Native reading, reduced-motion following, and isolated browser regression checks |
| [Rabbit-hole tool presence](./rabbit-hole-tool-presence.md) | Data-shaped rabbit-hole cards in the app's path-rail language, distinct from web search; dev-only tool details |
| [Connector activity](./connector-activity.md) | Ergon identity, live status, grouped receipts and action timing |
| [Recipe card lab](./recipe-card-lab.md) | Redesigning the chat recipe card: glance vs opened, container-query layout, open questions |
| [Reasoning display](./reasoning-display.md) | Secondary summary typography, stable streaming disclosure, and provider-stream verification |
| [Subagent card lab](./subagent-card-lab.md) | Refining the subagent card: Current vs Next, "promote", shared Speak bar |
| [Jev Stage](./jev-stage.md) | Stage fork with Jev as intelligent switch, insight panel, promotable seams |
| [Subagent identity mark](./subagent-identity-mark.md) | Layered SVG dots, glass diffusion, agent-state motion |
| [Welcome scene](./welcome-scene.md) | Photographic pane projection, camera motion, and themed floor continuity |
| [Glass distortion](./glass-distortion.md) | Opt-in refraction of owned backgrounds, Safari compatibility |
| [Liquid chrome materials](./liquid-chrome-materials.md) | Light-mode paper and ink, dark-mode preservation, refraction and fallback parity |
| [CoreInput Next](./core-input-next.md) | Arcadia's default composer, anchored settings, focus Lumen, non-modal model/effort pickers and classic fallback |
| [Arcadia shells](./arcadia-shell.md) | Comparing conversation, recipient and decision layouts in the prototype lab |
| [CoreInput compact reflow](./core-input-compact-reflow.md) | One-line composer that stacks as text grows: layout, when it stacks, glide timing |
| [CoreInput snapshot morph](./core-input-morph.md) | Composer settings morphing between threads, areas, and `/btw`; fast-forward on touch |
| [CoreInput send key](./core-input-submit-key.md) | The send-key preference, its safety rules, the sequence timeout and the hint beside Send |
| [Thread tuning](./thread-tuning.md) | Intent and persona panel, the animated pencil beside Auto, rejected-input shake, intake trust chain |
| [Message dissection](./message-dissection.md) | Reply → dissection card morph, hidden-but-mounted thread, title in under 125 ms |
| [Motion & character text timing](./motion-and-text-timing.md) | Any char-by-char / stagger / status-label / loading-state animation |
| [Ergon mark](./ergon-mark.md) | Connector identity and comparison lab |
| [Sidebar session signals](./sidebar-session-signals.md) | Sidebar rows: experience glyphs, working / new / live signals, gaze hierarchy |
| [Onboarding](./onboarding.md) | Welcome card, the Guide, feature tips: pacing, dismissal, non-blocking presentation |
| [Composer lessons](./composer-onboarding.md) | In-place CoreInput lessons: the lesson tab, finish-by-doing, mastery, cue and keycap motion |
| [⌘K launcher](./launcher.md) | The idea switcher: real homepage input, recent-idea cards, no-scroll layout, in-memory cues |
| [Adaptive background](../adaptive-background.md) + [timing](../adaptive-background-timing.md) | Ambient dim / focus atmospheres |
| [Organic presence](../organic-presence.md) | Presence indicators and ambient life |
| [Mermaid diagram design](../mermaid-diagram-design.md) | Diagram wells, reveal, takeover |

## Principles (product-wide)

1. **Functional motion stays brief.** Status and feedback should not feel like waiting.
2. **Exits faster than entrances.** Outgoing clears; incoming settles with slightly more presence.
3. **Honor reduced motion.** Prefer instant or simple cross-fades when `prefers-reduced-motion: reduce`.
4. **Source of truth in code.** Timing tokens live next to the effect (e.g. `lib/chat/processing-text-burn-timing.ts`); docs record *why* and the approved ranges.
5. **Prototype before shipping feel.** Use sandbox labs (`/sandbox/prototypes/…`) to compare, then promote constants — not one-off magic numbers in components.

## How to extend this backbone

1. Add a focused doc under `docs/design/` (one concern per file).
2. Link it from this README and from [docs/INDEX.md](../INDEX.md) → Design & UI.
3. If agents must apply it automatically, update `.cursor/rules/design-backbone.mdc` with a short pointer (keep the rule lean; put detail in the doc).
4. When shipping a new timing system, note the **approved Organic LLM values** and the research band they sit in.
