# CoreInput lab

Developer bench for the chat composer (`components/chat/core-input/`). Open it while
`bun run dev` is running at [`/sandbox/prototypes/core-input`](http://localhost:3000/sandbox/prototypes/core-input)
and keep it in a tab beside the file you are editing.

## Views

| View | URL | What renders |
|------|-----|--------------|
| Product | `?view=product` (default) | The shipped `CoreInput`, with a saved setup and linkable stories for Arcadia Next and Classic. |
| Next | `?view=editor` | The CoreInput Next design bench (local only). It shares its layout, anchored settings and Lumen with `CoreInput presentation="next"`, Arcadia's default since COA-934. See [`core-input-next.md`](../../../../docs/design/core-input-next.md). |
| Focus | `?view=focus&control=<id>` | Each footer control on its own, driven by lab state through `CoreInputControlsProvider`. Pinned cells hold a state for side-by-side comparison. |

Focus ids: `toolbar`, `tool-toggles`, `speech-chip`, `preview-chip`, `model-effort`,
`context-effort`, `context-budget`, `submit`, `settings-menu`, `attachments`, `lumen-shell`.
The list lives in `_components/focus-stage.tsx` (`FOCUS_CONTROLS`); add a card there and a
case in `FocusCardBody` to cover a new control.

## Product stories

The **Story** picker loads the production composer with a sample thread. Each preset caps the
shell width. The browser viewport still controls media queries and available space. **Shell**
reports the measured width, which can be smaller than the preset.

| Query | Presentation | Shell limit |
|-------|--------------|-------------|
| `?story=next-phone` | Arcadia Next | 375px |
| `?story=next-tablet` | Arcadia Next | 768px |
| `?story=next-desktop` | Arcadia Next | 960px |
| `?story=classic-compact` | Classic with the compact variant | 375px |
| `?story=classic-desktop` | Classic with the default variant | 960px |

Open **Composer options** in a Next story to inspect the settings panel. Toggle **Next
presentation** to compare Classic at the same width. Next and the compact variant stay
condensed at every width.

**Copy link** shares the original preset. **Reset**, a reload or switching stories clears
drafts, simulated sends and knob changes. Named stories use `CoreInput`'s `labPreview` mode
to keep composer preferences local and skip network model previews. The mic toggles the
simulated voice bar. Add presets to `PRODUCT_STORIES` in `_lib/lab-state.ts`.

## What is real and what is fixture

- **Composer, controls, surfaces** — production components. The focus view puts them on the real
  `PromptInput` shell so chips sit on the surface they ship on.
- **Chat status** — `_lib/use-simulated-chat.ts` stands in for `useChat`. A send runs
  submitted → streaming → ready (or error) on the timeline in `SIMULATED_SEND_TIMELINE`, so the
  composer's own submit/stop, shimmer, and restore-on-error paths execute for real.
- **Context budget** — `_lib/lab-budget.ts` builds a `ContextBudgetEstimate` through the same
  `finalizeContextBudget` window math as production, scaled to a chosen fill. In the product view
  the badge shows the new-thread default budget, which is what a blank chat shows.
- **Layout readout** — derived from the measured shell width and the composer's own breakpoints
  (`core-input/layout-breakpoints.ts`).

## Persistence

- **Saved setup** and Focus knobs persist under `organic-llm-lab-core-input-v1`. View, story
  and focused control live in the URL. Named stories leave the saved setup untouched.
- **Saved setup** passes lab-only `localStorage` keys for model, effort and memory
  (`LAB_COMPOSER_PREF_KEYS`). Web search and speech-friendly stay shared with chat.
  Its **Context effort slider** switch writes the same user setting as Settings → Advanced.

## Production touch points

Small refactors made so the lab renders production presentation with controlled data:

- `core-input/layout-breakpoints.ts` — footer thresholds hoisted out of `core-input.tsx` and
  exported.
- `submit/submit-button.tsx` — `organicGlassSubmitClassName`; `submit/submit-glyph.tsx` —
  `resolveSubmitGlyphState`.
- `context-budget-indicator.tsx` — `ContextBudgetIndicatorView`, `ContextDonut`, and
  `ContextBudgetPopover` exported; the indicator is now hook + view.
- `footer/core-input-footer.tsx` + `footer/footer-placement.ts` — the footer row and its
  placement rules, extracted from `core-input.tsx` (COA-412). The "Assembled toolbar" card
  renders this component instead of a hand-built copy.
- `controls/overflow-menu.tsx` — reads `CoreInputControlsProvider` like the other controls,
  so pinned menu cells use `Pinned` overrides.
