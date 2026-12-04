# Context usage

**Locked — 2026-10-09.** The composer context charts use shared source colors from
`lib/design/kelvin-color.ts`. The ring represents model-window occupancy; the narrow
bar represents the composition of used input. Their denominators differ deliberately.

The palette is temperature-inspired with stronger categorical separation than literal
blackbody RGB: gold messages, orange tool outputs, yellow draft, neutral system prompt,
cyan tool instructions, violet summary, and blue memory. Colors stay stable across sends.
Both charts use a narrow white center and restrained colored glow. The bar's visible
stroke is 4px; its invisible interaction area is 24px tall.

The percentage is an ordered usage signal rather than another source category. It moves
from the theme foreground (near-white in dark mode) toward a deeper Lumen-family amber as
occupancy rises. Separate light/dark amber tokens preserve text contrast. The app's other
Lumen accents remain defined in `styles/globals.css`.

The section label has a reserved 32px area: section name, then tokens and percentage of
input. It clears on pointer exit or keyboard blur; tap reveals it. Do not add discovery
instructions or let the label change layout height.

Enabled tools appear as neutral capability pills with specific labels such as Memory,
Web, Chat history, Task management, Diagrams, Interactive content, Restaurants, and Meal
planning. Reserve chart colors for token usage; do not add colored dots to tool pills or
list individual tool implementation names here.

[Before/after comparison](./images/context-popover-before-after.png), rendered from the
previous and redesigned components with the same synthetic example thread data.

This applies [Carbon's distinction between categorical and ordered palettes](https://www.carbondesignsystem.com/building-blocks/data-visualization/color-palettes)
and its [text-contrast guidance](https://www.carbondesignsystem.com/building-blocks/foundations/accessibility/color)
within the existing Organic LLM theme. Metrics and counting rules live in
[chat transparency](../chat-llm-transparency.md), not this design reference.

The segmented stroke and its pointer, tap, and keyboard selection live in
[`CompositionBar`](../../components/design-system/composition-bar.tsx). Context keeps the
default 4px glowing variant and the reserved detail label. The heartbeat dashboard uses its
6px solid variant with the same reserved detail area: hover, focus, or tap reveals the
outcome name, poll count, and share. Both use `CompositionBarDetail` to keep the label area
32px tall and clear it on pointer exit or blur. Callers supply category colors,
accessible labels, and units; poll outcomes do not inherit token-source meanings. Both
variants normalize segments against the displayed composition and omit zero-value segments.

The stroke itself is `CompositionStroke`, exported from the same file, and it is the app's
only bar material. Bars that are not compositions draw with it too: Gen UI measure spans and
progress-track fills use the glow variant on a 4px `bg-muted/40` rail, in full and condensed
views alike. Their rails are not clipped, so the glow shows, and point marks (a measure's
estimate, a progress milestone) stand above and below the stroke. Do not add another bar style;
pass a colour to the stroke instead.

Other lit marks share the stroke's light rather than inventing their own. Rating stars use a
Lumen fill (the deeper Lumen-family amber in light mode, for contrast), the stroke's glow in
Lumen (`strokeGlowFilter`), and a white core, so the light spills out while the five-point shape
still reads as a rating.
