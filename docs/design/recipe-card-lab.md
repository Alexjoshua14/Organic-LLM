# Recipe card lab

**Status: prototype (COA-876).** The shipped card,
`components/chat/gen-ui/blocks/RecipeCard.tsx`, stays the baseline until the owner says promote.
Lab: `/sandbox/prototypes/recipe-card`.

## Intent

The current card shows everything at once: nine meta chips in a row, ingredients as plain
`1 cup flour (sifted)` strings, every step in full and the notes as one paragraph. The content is
right, but it is hard to scan. The Next card splits it into two states of the same card:

- **Glance (collapsed).** Eyebrow (cuisine · difficulty · servings), title, the three times,
  ingredients, and a one-line route through the steps.
- **Full (opened in place).** The same header, then details (serves, difficulty, cuisine, protein,
  base), tool chips, Ingredients | Steps tabs with every step in full, and muted labelled tips.

## Decisions in the prototype

| Area | Choice | Why |
|------|--------|-----|
| Responsiveness | Container queries (`@container`, `@md:` … `@3xl:`), never `sm:`/`lg:` | The chat column's width is unrelated to the viewport's; the query sits on a borderless wrapper, so the card border does not shave the measured width under a breakpoint. The lab's "Chat column" preset matches the thread column (`max-w-4xl` in `components/chat/chat.tsx`); two-column glance at `@2xl`, side-by-side header at `@3xl` |
| Ingredient row | Name left (`text-sm font-medium`), measure right (`tabular-nums`, muted), prep note under the name (`text-xs`, muted) | Names form the scan line; you look closer for amounts and prep |
| Unmeasured amounts | "to taste", "a pinch" set in `text-xs italic` | So they never read as numbers in the measure column |
| Times | Value on one line, qualifier ("incl. cooling") as a `text-2xs` second line | The current card's "Total ~1 hr 45 min incl. cooling" is one undifferentiated string |
| Step overview | Numbered route of short headlines that wraps like a sentence; falls back to the first sentence of each step, one line each, first 4 | See open question 1 |
| Glance length | Narrow cards show 6 ingredients and "+N more"; two-column cards (`@2xl`) show all | Keeps the collapsed card short in a phone-width column |
| Opening | The footer "Open recipe" button is stretched over the card (`after:absolute after:inset-0`), so the whole card is one target with real button semantics | Tabs and links cannot nest inside a button; this keeps one control |
| Focus | `organic-focus` on every control; selected tab is a weight change plus an underline, hover is a text colour change | [Focus feedback](./focus-feedback.md) |
| Cooking aids | Tap an ingredient to check it off; tap a step to mark it done | Local state only, nothing persisted |
| Tips | Notes split on `Label:` prefixes ("Salt:", "Storage:", "Make-ahead:") into a muted block | The current card renders them as one paragraph |

## Motion

Constants live in `app/sandbox/prototypes/recipe-card/_components/recipe-card-timing.ts`.

- **Height:** spring, stiffness 380, damping 36 (near critical, settles in about 250ms, no bounce).
  Only height animates, measured with a `ResizeObserver`; width never changes, so nothing scales
  or distorts.
- **Body crossfade:** enter 250ms with a 50ms delay, exit 150ms (exits faster than entrances).
- **Tabs:** panels crossfade in 200ms; the underline slides with the height spring.
- **Reduced motion:** `MotionConfig reducedMotion="user"`, and the height snaps.

## File map

| File | Holds |
|------|-------|
| `app/sandbox/prototypes/recipe-card/page.tsx` | Lab page |
| `…/_components/recipe-card-lab.tsx` | Recipe, width and shipped-card controls |
| `…/_components/recipe-card-next.tsx` | The Next card |
| `…/_components/recipe-card-format.ts` | Time qualifiers, measures, step headlines, tip parsing; the prototype-only `stepSummaries` field |
| `…/_components/recipe-card-timing.ts` | Motion constants |
| `…/_fixtures/recipes.ts` | Synthetic recipes: full, sparse, long, streaming |

## Open questions (owner)

1. **Step summaries.** The glance route needs a two-to-four word headline per step. The gen-ui
   schema has none, so the prototype adds an optional `stepSummaries` field. Adding it to
   `RecipeCardBodySchema` changes the tool contract the model writes to. Alternatives: keep the
   first-sentence fallback, or derive headlines with a small model.
2. **Display face.** The title uses Commissioner Light. An editorial serif (the NYT Cooking feel)
   would be a new font dependency.
3. **Glance length.** Six ingredients before "+N more" on narrow cards. More, fewer, or all?
4. **Persistence.** Checked ingredients and done steps reset on reload. Keep them per message?

## Promote

Not yet written up in full. When promoted: move `RecipeCardNext` into
`components/chat/gen-ui/blocks/RecipeCard.tsx` keeping the `{ block, partial }` props, move the
format helpers next to the schema, settle open question 1 (schema change and the gen-ui tool
prompt), turn any lab one-off into a token, and capture the legacy card first per
[lab-promote](../../.agents/skills/lab-promote/SKILL.md). Mise (`components/chat/mise/MiseToolResult.tsx`)
and Remy render recipe cards too; check them as consumers. A step is a toggle `<button>` that renders markdown, so a link inside a step would nest in the button: render step links outside the toggle before promoting.
