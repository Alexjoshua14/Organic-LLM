# Documentation index

## Start here

- **[Product hub](./hub/README.md)** — product canon: ownership, maintenance protocol, surface adapters. Read before product or feature-spec work.
- [Contributing](../CONTRIBUTING.md) — setup, code boundaries, pull requests
- [Thread & session architecture](./thread-session-architecture.md) — persistence, encryption, sidebar contract
- [Agent test account](./agent-test-account.md) — coding agents' limited sign-in: hidden plan, throttle, session reuse
- [Multi-mode message send queue](./message-send-queue.md) — composer enqueue + server dispatch + plan budget
- [Usage ledger and entitlements](./architecture/decisions/20261010-usage-ledger-and-entitlements.md) — weekly authorization, immutable spending history, resets, and admin corrections
- [Context building](./architecture/context-building.md) — how chat context is assembled before `streamText`
- [Activated memories](./architecture/decisions/20261002-activated-memories-on-user-messages.md) — retain automatic recall on its user message within the history window
- [Chat model aliases](./architecture/decisions/20260909-chat-model-aliases.md) — `models.provider.family` vs picker `name` / persisted gateway ids
- [Arcadia context effort](./architecture/decisions/20260914-arcadia-context-effort.md) — Instant / Quick / Heavy memory compilation; 50k history window unchanged
- [Arcadia GitHub read](./architecture/decisions/20261002-arcadia-github-read.md) — allowlisted repository reads distilled by cheaper ZDR models
- [Sidebar seen state](./architecture/decisions/20260924-sidebar-seen-state.md) — "new since last look" is a server column; Speak threads are never new
- [End-to-end encryption overview](./e2ee.md)

## Product hub

Canon for the product: what we're building, who owns which kind of truth, how agents record decisions.

- **[Hub README](./hub/README.md)** — start here; layer model, ownership, public/private split
  - [Ownership](./hub/ownership.md) — one canonical home per kind of truth
  - [Maintenance protocol](./hub/maintenance-protocol.md) — how agents record what they learn
  - [Linking conventions](./hub/linking-conventions.md) — spec refs, ADR naming, Linear/Notion fields
  - [Phases](./hub/phases.md) — what's built, what's gated, what each phase must not do
  - [Open questions](./hub/open-questions.md) — unsettled operational decisions
  - [Surface adapters](./hub/surfaces/) — Cursor, Claude Code, Notion, in-app
- **[Speak](./speak/README.md)** — voice agent; first large-scale workstream under the hub
  - [Tool behavior](./speak/tool-behavior.md) — locked acknowledgment and visual rules
- **[Aion](./aion/README.md)** — presence layer; sandbox first slice on `/sandbox/aion`
  - [Presence layer ADR](./aion/decisions/20260921-presence-layer.md)
  - [Orchestrator / worker + identity](./aion/decisions/20260925-orchestrator-worker-identity.md)
- **[Remy](./remy/README.md)** — meal prep; mise is events / prep is weeks; one extended recipe-card

## Product & features

- **Developer docs (in-app)** — [/dev/docs](https://organic.coalescencelabs.app/dev/docs) — feature guides with implementation maps; sources in [`content/dev-docs/`](../content/dev-docs/)
  - [Noesis (topic explore)](./noesis.md) → [/dev/docs/noesis](https://organic.coalescencelabs.app/dev/docs/noesis)
  - [Composer preferences & Auto model](./composer-preferences.md) → [/dev/docs/composer-preferences](https://organic.coalescencelabs.app/dev/docs/composer-preferences)
  - [Feature hints (onboarding)](./feature-hints.md) → [/dev/docs/feature-hints](https://organic.coalescencelabs.app/dev/docs/feature-hints)
- [Chat tools](./chat-tools.md) — assistant toolbelt (memory, search, Gen UI, Mermaid, kanban, experiences)
- [Ergon connection](./ergon/README.md) — per-user MCP OAuth Connectors, durable encrypted connection store
- [Arcadia sandbox](./arcadia.md)
- [Arcadia showcase progress](./architecture/decisions/20261009-arcadia-showcase-progress.md) — scripted replay isolated from live worker progress
- [Chat LLM transparency](./chat-llm-transparency.md)
- [Thread metrics export](./thread-metrics-export.md) — admin download of a thread's cost, cache and timing
- [Export prompt presets](./export-prompt-presets.md)
- [Speak page architecture](./speak-page-architecture.md) — ⚠️ **legacy** (pre-Realtime TTS pipeline); current Speak lives in [`docs/speak/`](./speak/README.md)

## Design & UI

- **[Design backbone](./design/README.md)** — agent-facing design standards (start here for UI/motion quality)
- [Sidebar session signals](./design/sidebar-session-signals.md) — experience glyphs, working / new signals, gaze hierarchy
  - [Code blocks](./design/code-blocks.md) — default fenced-code block, palettes, highlighting
  - [Lumen](./design/lumen.md) — natural light in dark mode, shadow in light mode; tokens and rules
  - [Rollover](./design/rollover.md) — a toggle's label that ripples on hover and rolls to the other wording
  - [Gen UI choice buttons](./design/gen-ui-choice.md) — fixed-option questions and confirmation motion
  - [Focus feedback](./design/focus-feedback.md) — Lumen-based keyboard focus and shared control defaults
  - [⌘K launcher](./design/launcher.md) — idea switcher: homepage input, recent-idea cards, in-memory cues
  - [Onboarding](./design/onboarding.md) — welcome card, the Guide, feature tips: pacing, dismissal, accessibility
  - [Composer lessons](./design/composer-onboarding.md) — in-place CoreInput lessons, mastery, Aion recall
  - [Spacing](./design/spacing.md) — stack/gap/inset tokens, card density
  - [Switches & quick settings](./design/switches-and-quick-settings.md) — shared glass switches and compact caption popovers
  - [Context usage](./design/context-usage.md) — composer charts, source colors, percentage ramp, hover labels
  - [Conversation scrolling](./design/conversation-scrolling.md) — native reading, reduced-motion following, and browser regression checks
  - [Reasoning display](./design/reasoning-display.md) — secondary summary typography, stable disclosure, and streaming verification
  - [Connector activity](./design/connector-activity.md) — live connector actions and grouped receipts
  - [Rabbit-hole tool presence](./design/rabbit-hole-tool-presence.md) — data-shaped rabbit-hole cards (article trees, matched articles), dev-only tool details
  - [Subagent identity mark](./design/subagent-identity-mark.md) — SVG dot states, glass diffusion, local layering
  - [Jev Stage](./design/jev-stage.md) — Stage fork with Jev switch, insight panel, promote seams
  - [Glass distortion](./design/glass-distortion.md) — opt-in source refraction beneath glass, Safari compatibility
  - [Liquid chrome materials](./design/liquid-chrome-materials.md) — theme-specific shader materials, fallbacks, and refraction parity
  - [Welcome scene](./design/welcome-scene.md) — pane projection, scroll perspective, and themed floor continuity
  - [Activity-mark physics and fallback](./architecture/decisions/20261010-activity-mark-physics-and-fallback.md) — independent springs, shared scheduling, adaptive performance guard
  - [Motion & character text timing](./design/motion-and-text-timing.md) — status labels, loading burns, stagger budgets
  - [CoreInput Next](./design/core-input-next.md) — Arcadia's default composer since COA-934, classic fallback, picker latency
  - [Arcadia shells](./design/arcadia-shell.md) — three interactive multiagent layouts with a local composer
  - [CoreInput compact reflow](./design/core-input-compact-reflow.md) — one-line composer that stacks as text grows, 150–260ms glide
  - [Recipe card lab](./design/recipe-card-lab.md) — glance recipe card that opens in place; container-query layout (prototype)
  - [CoreInput snapshot morph](./design/core-input-morph.md) — per-scope composer settings, 400ms morph, touch to fast-forward
  - [CoreInput send key](./design/core-input-submit-key.md) — send-key preference (Arcadia: Shift+Enter), safety rules, 1500ms sequence timeout
- [Adaptive background](./adaptive-background.md)
- [Organic presence](./organic-presence.md)
- [Mermaid diagrams](./mermaid-diagram-design.md) — density tiers, inline well, expanded takeover, node linking

## Blog (in-app)

Public routes under `/blog` — see the [blog index](../app/blog/page.tsx) or run locally and open `/blog`.

## Database

- [SQL migrations](./migrations/) — incremental schema snippets; not a full Supabase migration history. Apply in your own project as needed.

## Packages

- [`llm/`](../llm/README.md) — shippable libraries (`@organic-llm/morph-physics`)

## Codebase guides

| Area | README |
|------|--------|
| Memory layer | [`lib/memory/README.md`](../lib/memory/README.md) |
| Memory revisions, revocation and evaluation | [Authority and deployment boundaries](./architecture/decisions/20261230-memory-revisions.md) |
| LLM subagents | [`lib/llm/subagents/README.md`](../lib/llm/subagents/README.md) |
| Strata prototype | [`app/sandbox/prototypes/strata/README.md`](../app/sandbox/prototypes/strata/README.md) |
| Memory ingest prototype | [`app/sandbox/prototypes/memory-ingest/README.md`](../app/sandbox/prototypes/memory-ingest/README.md) |
| CoreInput lab | [`app/sandbox/prototypes/core-input/README.md`](../app/sandbox/prototypes/core-input/README.md) |
| Knowledge capsules lab | [`/sandbox/prototypes/knowledge-capsules`](../app/sandbox/prototypes/knowledge-capsules/page.tsx) — beta title grammar studio |

## Maintainer notes

- [Profile generation](./architecture/decisions/20261022-profile-generation-structured-output.md) — strict structured output, clamped in code; why every generation failed
- [Invites](./invites.md) — invite-only sign-up, branded invitation email, and which surfaces invited accounts can open
- [Shared gateway visibility](./architecture/decisions/20261009-shared-gateway-visibility.md) — request deduplication, session isolation, fresh server authorization, and identifier logging
- [Performance journeys](./perf-journeys.md) — dev HUD for home load, Chat, and Arcadia transition timings (`?perf=1`)
- [Performance metrics](./perf-metrics.md) — anonymous production timings, consent, admin dashboard
- [Chat and Arcadia initial load](./architecture/decisions/20261009-chat-arcadia-initial-load.md) — direct creation navigation, parallel owned reads, stream resumption, and worker discovery
- [Strata manual verification](./strata-manual-verification.md)
- [TTS token tracker](./tts-token-tracker.md) — historical; display components removed
