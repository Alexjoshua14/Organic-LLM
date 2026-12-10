# Recipe card lab

**Status: prototype (COA-876).** The shipped card,
`components/chat/gen-ui/blocks/RecipeCard.tsx`, stays the baseline until the owner says promote.
Lab: `/sandbox/prototypes/recipe-card`.

## Intent

The current card shows everything at once: nine meta chips in a row, ingredients as plain
`1 cup flour (sifted)` strings, every step in full and the notes as one paragraph. The content is
right, but it is hard to scan. The Next card splits it into two states of the same card:

- **Glance (collapsed, bounded height).** Summary line (cuisine · difficulty · servings), title,
  the three times, grouped one-line ingredients (first 8), and the first 5 step headlines.
- **Full (opened in place).** The same header with a close control; details (protein, base,
  tools) that fold into the summary line once you start cooking; ingredients and steps (tabs on
  narrow cards, side by side on wide ones); muted labelled tips.

## Owner feedback that shaped round 2 (2026-12-09)

Round 1 put measures far right, gave every ingredient its own padded row, rendered the method as an
arrow route, and let the card stretch on wide screens. The owner rejected all four: the route was
unreadable, the list overflowed a screen at 16 ingredients, a far-right measure is easy to misread
mid-cook, and extra width only spread things apart. The opened steps (big number, headline, full
text) and the header were kept. The details block was right for a first look but load while
cooking, and was to condense without "some shit collapse". The full notes are on COA-876.

## Decisions in the prototype

| Area | Choice | Why |
|------|--------|-----|
| Width | Content capped at `max-w-4xl` (the chat thread column); container queries (`@xl:`, `@3xl:`) on a borderless wrapper | Extra screen width adds margin, not gaps; the card responds to its own width, not the viewport |
| Ingredient row | One line, amount first in a narrow `w-16` column right against the name; prep note trails muted (`· finely grated`) and wraps under the name | Amount and name read as one unit, so you can't match an amount to the wrong row mid-cook; half the height of round 1 |
| Unmeasured amounts | "to taste", "a pinch" follow the name (`Black pepper, to taste`) | They are not numbers, so they stay out of the amount column |
| Grouping | From 7 ingredients, rows group under small labels: Protein, Produce, Dairy & eggs, Pantry, Spices & seasoning. Uses the model's `group` tag when every ingredient has one, else keyword rules | Shorter to scan, found the way you shop or prep. See open question 1 |
| Glance length | 8 ingredient rows then "All N ingredients →"; 5 step headlines then "+N more steps" | Collapsed card stays about half a screen at any recipe length |
| Method (glance) | Plain numbered list, one headline per line | The arrow route was rejected twice |
| Details | Shown on open; fold into the summary line ("… · 8 tools ⌄") on the first cooking action (tab switch, check-off); the summary line is the toggle. Height springs, content fades | Right for a first look, load while cooking. Serves, cuisine and difficulty live only in the summary line, so nothing repeats |
| Cook view | Below `@3xl`: Ingredients / Steps tabs. From `@3xl`: ingredients pinned (sticky) in a 2/5 column beside the steps, no tabs | No switching back and forth while cooking on a wide screen. The article uses `overflow-clip` so sticky still works |
| Steps (opened) | Large light number, headline, full text; one `py-stack-sm` rhythm, `max-w-prose` | Kept from round 1, tightened |
| Numerals | No `tabular-nums`; ranges like "20–25" are set with a hyphen (`tightenRanges`) | Tabular figures swapped in an odd "1"; the en dash read heavy in the app faces |
| Opening | The footer "Open recipe" button is stretched over the glance card (`after:absolute after:inset-0`) | One target with real button semantics; nothing else in the glance card is interactive |
| Focus | `organic-focus` on every control; selected tab is weight plus underline; hover is a text colour change | [Focus feedback](./focus-feedback.md) |
| Tips | Notes split on `Label:` prefixes into a muted block | The current card renders them as one paragraph |

## Motion

Constants live in `app/sandbox/prototypes/recipe-card/_components/recipe-card-timing.ts`.

- **Height:** spring, stiffness 380, damping 36 (near critical, settles in about 250ms, no bounce).
  Only height animates, measured with a `ResizeObserver`; width never changes, so nothing scales
  or distorts.
- **Body crossfade:** enter 250ms with a 50ms delay, exit 150ms (exits faster than entrances).
- **Tabs:** the underline slides with the height spring.
- **Details fold:** same height spring; content enters 250ms, exits 150ms.
- **Reduced motion:** `MotionConfig reducedMotion="user"`, and the height snaps.

## File map

| File | Holds |
|------|-------|
| `app/sandbox/prototypes/recipe-card/page.tsx` | Lab page |
| `…/_components/recipe-card-lab.tsx` | Recipe, width and shipped-card controls |
| `…/_components/recipe-card-next.tsx` | The Next card |
| `…/_components/recipe-card-format.ts` | Time qualifiers, measures, range tightening, step headlines, tip parsing, ingredient grouping; the prototype-only `stepSummaries` and `group` fields |
| `…/_components/recipe-card-timing.ts` | Motion constants |
| `…/_fixtures/recipes.ts` | Synthetic recipes: full, sparse, long, streaming |

## Open questions (owner)

1. **Ingredient groups.** The model tags each ingredient with a `group` (schema change; the long
   fixture shows this), or the card infers groups by keyword (no change, less accurate; the other
   fixtures show this). The prototype supports both.
2. **Step headlines.** Add `stepSummaries` to `RecipeCardBodySchema` (changes the tool contract),
   or keep the first-sentence fallback.
3. **Display face.** The title uses Commissioner Light. A serif would be a new font dependency.
4. **Persistence.** Checked ingredients and done steps reset on reload. Keep them per message?
5. **Scroll fold.** Details fold on the first tab switch or check-off, not on scroll. Add scroll?

## Promote

Not yet written up in full. When promoted: move `RecipeCardNext` into
`components/chat/gen-ui/blocks/RecipeCard.tsx` keeping the `{ block, partial }` props, move the
format helpers next to the schema, settle open questions 1–2 (schema change and the gen-ui tool
prompt), turn any lab one-off into a token, and capture the legacy card first per
[lab-promote](../../.agents/skills/lab-promote/SKILL.md). Mise (`components/chat/mise/MiseToolResult.tsx`)
and Remy render recipe cards too; check them as consumers. A step is a toggle `<button>` that renders markdown, so a link inside a step would nest in the button: render step links outside the toggle before promoting.
