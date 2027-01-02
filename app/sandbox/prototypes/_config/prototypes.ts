/**
 * Prototype registry — single source of truth for the gallery and per-prototype About panels.
 * `authorThoughts` is only populated from the author's own docs — never LLM filler.
 * When thoughts are missing, `adminQuestion` surfaces a prompt visible only to admins.
 */
export type PrototypeAbout = {
  /** The lab includes the About trigger in its toolbar to keep floating controls off the stage. */
  inHeader?: boolean;
  /** What this prototype is, in plain language. */
  what: string;
  /** Author's design intent — only when sourced from their notes/docs. */
  authorThoughts?: string;
  /** How to use or read this prototype. */
  howToUse?: string;
  /** Question for the project owner when author thoughts are not yet captured. */
  adminQuestion?: string;
};

export type PrototypeEntry = {
  /** URL path under /sandbox/prototypes */
  slug: string;
  title: string;
  description: string;
  about: PrototypeAbout;
  ranking?: {
    /** Explicit gallery position (lower first). Pinned entries sort ahead of rank-based ones. */
    pin?: number;
    /** Manual priority signal for surfacing strategically important prototypes. */
    importance?: number;
    /** Starter usage signal; can be replaced by real analytics later. */
    frequency?: number;
    createdAt?: string;
    updatedAt?: string;
  };
};

export const prototypes: PrototypeEntry[] = [
  {
    slug: "ergon-mark",
    title: "Ergon mark",
    description: "Compare three marks in the ticket sheet and tool card.",
    about: {
      what: "Ergon at 12, 14 and 16 pixels in light and dark themes.",
      howToUse: "Compare the dot and stroke gaps at actual size against the original checklist.",
      adminQuestion: "Which mark reads most clearly at the smallest size?",
    },
  },
  {
    slug: "molecules",
    title: "Molecules",
    description:
      "Preview molecules as they’re developed, with a live stage for each registered component.",
    about: {
      what: "A gallery of components in progress, rendered directly from the molecules preview registry.",
    },
    ranking: {
      pin: 1,
    },
  },
  {
    slug: "loading-pages",
    title: "Loading pages",
    description: "Full-screen startup and chat loading previews, held open for review.",
    about: {
      what: "The production startup surface with liquid chrome and a large working Organic Agent, alongside the existing chat-route loading state.",
      authorThoughts:
        "The loader should show off liquid chrome and the Organic Agent, front and center, decently large, in its working state.",
      howToUse:
        "Switch between App startup and Chat. Review at phone and desktop sizes in light and dark themes; system Reduce Motion is honored. These previews stay visible without adding any delay to real loading.",
    },
  },
  {
    slug: "arcadia-shell",
    title: "Arcadia shells",
    description: "Compare three ways to talk to a team, follow its work and review a decision.",
    about: {
      inHeader: true,
      what:
        "Three interactive layouts for the same simulated Arcadia conversation. " +
        "Presence gives the team one voice, Roster gives everyone a thread, " +
        "and Briefing puts the next decision first.",
      authorThoughts: "This top area takes up what feels like too much space on mobile.",
      howToUse:
        "Start the sample trip, preview the decision, and switch layouts mid-draft to compare them. " +
        "On a phone, the numbered button at the top right opens the layouts, scenes and reset. " +
        "All activity is simulated.",
    },
    ranking: { importance: 9, createdAt: "2026-12-25", updatedAt: "2026-12-25" },
  },
  {
    slug: "session-glyphs",
    title: "Session glyphs",
    description:
      "Sidebar experience marks — shipped set vs Instrument / Mass / Alphabet proposals. Chat and Arcadia share one SVG.",
    about: {
      what: "A comparison lab for the 14px sidebar session glyphs that differentiate chat, speak, rabbit holes, strata, remy, and related experiences — including three redesign proposals grounded in Refero / Awwwards / instrument-UI research.",
      authorThoughts:
        "Shape alone carries experience identity; motion is reserved for working/live. Chat and Arcadia must share one mark. Proposals prioritize equal optical weight and distinct outer silhouettes at row size.",
      howToUse:
        "Toggle idle / working / live / new, inspect at 14px and 56px, pin a set into the fake sidebar strip, then pick a direction to promote into SessionGlyph.",
    },
    ranking: {
      pin: 4,
      importance: 9,
      frequency: 6,
      createdAt: "2026-10-25",
      updatedAt: "2026-10-25",
    },
  },
  {
    slug: "rabbit-hole-tools",
    title: "Rabbit-hole tools",
    description:
      "Every rabbit-hole tool result in chat (create, branch, search, session, article, failure), from the real component.",
    about: {
      what: "The chat cards Arcadia shows when it creates, searches or reads rabbit holes, each drawn in its payload's shape: article trees, matched articles, key takeaways.",
      adminQuestion:
        "Which card should lead the next pass, and should key points ever show without opening the disclosure?",
      howToUse:
        "Scroll the stack as you would a thread: each card should say what it holds at a glance. Open Key points, the folded results and the outline. Check both themes and a phone width.",
    },
    ranking: {
      importance: 7,
      frequency: 3,
      createdAt: "2026-11-13",
      updatedAt: "2026-11-13",
    },
  },
  {
    slug: "connector-activity",
    title: "Connector activity",
    description: "Live Ergon reads and writes, expandable receipts, and a grouped timeline.",
    about: {
      what: "Six synthetic Ergon calls and timelines rendered by the chat message component.",
      howToUse:
        "Open Details to inspect receipts, then use Complete comment to settle the grouped write.",
      adminQuestion: "How prominent should writes look alongside completed reads?",
    },
  },
  {
    slug: "organic-agent",
    title: "Organic Agent",
    description:
      "Compare all five OrganicAgent states at different sizes and watch the transitions.",
    about: {
      what: "OrganicAgent uses independent physics dots beneath glass. Compare the motion with the original SVG grid and tune blur as a share of the mark’s width.",
      authorThoughts:
        "Each dot should have independent physics for advanced microanimations, while the original grid remains available when motion preferences or device performance call for it.",
      howToUse:
        "Compare all five states, change the preview size, replay completion, or select Compare to see adaptive and v0 motion together. Use the transition preview to interrupt one state with another.",
    },
  },
  {
    slug: "background",
    title: "AdaptiveLiquidChrome",
    description:
      "Interactive lab for the liquid shader background — dim lenses, phase timing, live brightness meter, and integration snippets.",
    about: {
      what: "A full-viewport animated liquid shader that dims when you hover or focus designated UI areas, then brightens back in two timed phases.",
      authorThoughts:
        "Dimming when attention moves to foreground controls makes the rest of the UI recede and signals 'you have my attention.' Brightening starts immediately on exit — quick to 65%, then a slow exhale to full rest — evoking that the LLM is awaiting your interaction without feeling rushed.",
      howToUse:
        "Hover, focus, or tap the trigger cards to feel the dim contract. Tune props in the lab panel and copy integration snippets from the docs link.",
    },
    ranking: {
      importance: 9,
      frequency: 7,
      createdAt: "2026-04-20",
      updatedAt: "2026-04-24",
    },
  },
  {
    slug: "gen-ui-lab",
    title: "Gen UI Lab",
    description:
      "Sandbox for every gen-UI archetype — scroll the gallery, focus one, check partial, invalid, and streaming renders, and use Aion to select or generate content on demand.",
    about: {
      what: "An Aion-driven workshop for every gen-UI archetype — browse fixtures, focus one block, check how blocks degrade (partial, invalid, streaming), and ask the model to select or generate content for it.",
      howToUse:
        "Pick an archetype from the gallery, or a rendering state from the sidebar. Describe what you want in the composer and let Aion call the gen-UI tools to render or update the block.",
      adminQuestion:
        "What workflow were you imagining for Gen UI Lab — is this primarily for design review, archetype authoring, or something else?",
    },
    ranking: {
      pin: 2,
      importance: 9,
      frequency: 3,
      createdAt: "2026-07-10",
      updatedAt: "2026-07-10",
    },
  },
  {
    slug: "recipe-card",
    title: "Recipe card",
    description:
      "A glance recipe card that opens in place into the full recipe, sized by the width it is given.",
    about: {
      what: "A redesign of the chat recipe card. Collapsed: title, times, grouped one-line ingredients and the first step headlines, at a bounded height. Opened: details that fold away once you start cooking, ingredients and steps (tabbed when narrow, side by side when wide), and muted tips. The shipped card renders below for comparison.",
      authorThoughts:
        "The content is good, but the UI is cluttered and a bit hard to actually parse through. I want the same level of quality as nyt cooking, gronda, or higher. Ingredients list (measurements, ingredient name, ingredient prep (i.e., rolled 3--4mm, microplaned, freshly cracked, etc)) each styled distinctly with proper visual hierarchy. So that user can move ingredient names fluidly, look a little closer to see quantities, and prep.",
      howToUse:
        "Pick a recipe and a frame width, then click the card to open it. Check the streaming and sparse recipes too: they exercise the partial and fallback paths.",
    },
    ranking: {
      importance: 7,
      frequency: 3,
      createdAt: "2026-12-09",
      updatedAt: "2026-12-09",
    },
  },
  {
    slug: "spatial-archetypes",
    title: "Spatial Archetypes",
    description:
      "Spatial library for revisiting gen-ui artifacts — plans gallery, bookshelf guides, audio rack previews. Requires Coalescence Mode.",
    about: {
      what: "A spatial layout library for gen-UI artifacts — plans, bookshelf guides, and audio racks arranged in a revisitable 3D-ish stage rather than inline chat cards.",
      howToUse:
        "Enable Coalescence Mode, then browse artifact zones and interact with the spatial previews.",
      adminQuestion:
        "What problem does the spatial archetype library solve that inline gen-UI blocks do not? What should 'revisiting' an artifact feel like?",
    },
    ranking: {
      importance: 9,
      frequency: 4,
      createdAt: "2026-06-17",
      updatedAt: "2026-06-17",
    },
  },
  {
    slug: "mermaid",
    title: "Mermaid render harness",
    description:
      "Fixtures for the strict-mode, sanitized Mermaid pipeline — flowchart, sequence, state, quoted special-character labels, and graceful error fallback.",
    about: {
      what: "A render test bench for the sanitized Mermaid pipeline used in Arcadia chat — exercises strict mode, special characters, and error fallback.",
      howToUse:
        "Scroll through fixtures to confirm diagrams render correctly; the error fixture should degrade gracefully instead of breaking the page.",
      adminQuestion:
        "Why strict-mode Mermaid specifically — what trust or safety properties were you optimizing for in chat?",
    },
    ranking: {
      importance: 6,
      frequency: 3,
      createdAt: "2026-06-19",
      updatedAt: "2026-06-19",
    },
  },
  {
    slug: "composer-onboarding",
    title: "Composer lessons",
    description:
      "The composer's in-place lessons (send key, search and memory, /btw, threads) on the real, docked composer.",
    about: {
      what: "The shipped CoreInput docked at the bottom, as in Chat and Arcadia, running its own lessons on simulated sends and your real lesson progress.",
      howToUse:
        "Start lessons runs every lesson this surface can teach, one after another: do what each one says and it moves on. Switch between Arcadia and Chat, and check light and dark, a narrow window and Reduce Motion.",
      adminQuestion:
        "Should a learned send key turn the hint beside Send into keycaps, or disappear?",
    },
  },
  {
    slug: "llm-states",
    title: "LLM states",
    description:
      "All chat loading and action states (thinking, reasoning, search, memory, tool, errored) in one place for development.",
    about: {
      what: "A catalog of every in-chat loading and tool-result state — thinking, reasoning, search, memory, tools, and errors — rendered with production components.",
      howToUse:
        "Use the tabs to preview each state in isolation while tuning copy, motion, or layout.",
      adminQuestion:
        "Is there a motion or tone philosophy behind how these states should feel distinct from each other?",
    },
    ranking: {
      pin: 8,
      importance: 8,
      frequency: 6,
      createdAt: "2026-04-21",
      updatedAt: "2026-04-24",
    },
  },
  {
    slug: "glass-primitive",
    title: "Glass primitive",
    description:
      "Showcase of three glass materials over AdaptiveLiquidChrome: shipped glass(), approved Organic Glass baseline, and a working refraction preview — side-by-side on desktop, stacked on mobile.",
    about: {
      what: "A responsive comparison of three glass materials — production glass(), the approved Organic Glass baseline, and a working refraction surface — shown as live foreground lenses over AdaptiveLiquidChrome.",
      authorThoughts:
        "Glass surfaces are tuned as foreground lenses for AdaptiveLiquidChrome: readable by default, responsive through cheap opacity shifts when the background dims.",
      howToUse:
        "On desktop, compare the three columns side by side. On a phone, scroll the stack — each hero surface is the primary example. Toggle the production capability chips to feel the chip aperture lens.",
    },
    ranking: {
      importance: 10,
      frequency: 10,
      createdAt: "2026-04-24",
      updatedAt: "2026-04-24",
    },
  },
  {
    slug: "glass-fonts",
    title: "Glass font comparison",
    description:
      "Compares Organic Glass baseline v2 across Satoshi, Inter, and Commissioner in identical columns.",
    about: {
      what: "Typography comparison on identical Organic Glass v2 columns — Satoshi, Inter, and Commissioner under the same lighting.",
      howToUse:
        "Read each column at the same size and weight steps; toggle theme to see contrast on glass.",
      adminQuestion:
        "What made Commissioner the direction for UI v2 — what qualities were you optimizing for in glass-heavy layouts?",
    },
    ranking: {
      importance: 9,
      frequency: 8,
      createdAt: "2026-04-24",
      updatedAt: "2026-04-24",
    },
  },
  {
    slug: "core-input",
    title: "CoreInput lab",
    description:
      "Developer bench for the chat composer — the shipped CoreInput under width and prop controls, plus every footer control isolated with pinned states.",
    about: {
      inHeader: true,
      what: "A working bench for CoreInput: the production composer on a resizable stage with simulated sends, and a focus view that renders each footer control (tool toggles, model + effort, context effort, context badge, send button, overflow, attachments, lumen shell) on the real shell with lab-driven state.",
      howToUse:
        "Product view: type and press Enter to run the simulated send cycle; use the panel to hit each width breakpoint and prop. Focus view: pick a control, compare its pinned states, and deep-link it with ?view=focus&control=<id> while you edit its file.",
      adminQuestion:
        "What should the composer communicate at a glance — which controls deserve visual weight, and how should the memory lumen and the context badge relate to each other?",
    },
    ranking: {
      pin: 3,
      importance: 9,
      frequency: 9,
      createdAt: "2026-09-16",
      updatedAt: "2026-09-16",
    },
  },
  {
    slug: "knowledge-capsules",
    title: "Knowledge capsules",
    description:
      "Beta thread-title lab — grammar slots, capsule vs legacy prompts, parse/repair, and live generate from a summary.",
    about: {
      what: "A developer studio for experimental knowledge-capsule chat titles: action / subject / additional slots with a 5-word combined cap, offline parse fixtures, and an admin API for side-by-side capsule vs legacy generation.",
      howToUse:
        "Pick a fixture, edit the summary or raw model JSON, parse offline, or run live generate. Compare prompts and repair notes. Enable the setting under Settings → Appearance → Experimental to use capsules in real chats.",
      authorThoughts:
        "Titles should read as capsules of contents, needs, or notifs — tight phrases, not soft chat labels. The grammar is intentionally constrained so we can iterate on prompt + repair in this lab.",
    },
    ranking: {
      pin: 7,
      importance: 8,
      frequency: 5,
      createdAt: "2026-10-30",
      updatedAt: "2026-10-30",
    },
  },
  {
    slug: "ui-v2-snapshot",
    title: "UI v2 snapshot",
    description:
      "Side-by-side snapshot comparing current UI with a Commissioner + Organic Glass v2 direction across core surfaces.",
    about: {
      what: "A side-by-side snapshot of core surfaces — current production UI versus the Commissioner + Organic Glass v2 direction.",
      howToUse:
        "Scroll through paired sections to compare spacing, type, and glass treatment surface by surface.",
      adminQuestion:
        "What is the bar for graduating UI v2 from snapshot to production — which surfaces must feel right first?",
    },
    ranking: {
      importance: 10,
      frequency: 9,
      createdAt: "2026-04-24",
      updatedAt: "2026-04-24",
    },
  },
  {
    slug: "line-list",
    title: "Wine line list",
    description:
      "Tell me a wine; I show a table (Wine, Style, Key Food Affinities). Editable rows, reorder, sort by category or attributes.",
    about: {
      what: "A structured table prototype — name a wine and get rows for Wine, Style, and Key Food Affinities with edit, reorder, and sort.",
      howToUse:
        "Enter a wine in the composer, then edit rows inline or change sort order to stress-test the table UX.",
      adminQuestion:
        "What real-world list or domain was the wine line list standing in for — what table interaction were you trying to prove out?",
    },
    ranking: {
      importance: 5,
      frequency: 3,
      createdAt: "2026-04-22",
      updatedAt: "2026-04-22",
    },
  },
  {
    slug: "memory-ingest",
    title: "Memory ingest (particles)",
    description:
      "Ritual surface: capture a thought into memory with GPU particle state as the primary status channel (mobile-first).",
    about: {
      what: "A ritual surface for one-shot 'thought → memory' where GPU particle motion is the primary status channel — full chat chrome is intentionally absent.",
      authorThoughts:
        "Motion is the primary feedback channel, not prose status lines. Each particle state maps to a felt intention — calm presence when idle, inward pull while ingesting, outward reach during web search, a brief crystallize pulse when memory is filed.",
      howToUse:
        "Open a thread, type a thought, and watch particle states track the ingest pipeline. Mobile-first layout; reduced motion falls back to a static indicator.",
    },
    ranking: {
      importance: 8,
      frequency: 4,
      createdAt: "2026-04-27",
      updatedAt: "2026-04-27",
    },
  },
  {
    slug: "strata",
    title: "Strata",
    description:
      "Transforms raw thoughts into structured, readable artifacts through layered AI orchestration.",
    about: {
      what: "A five-section editor (raw → refined → elaborated → design instructions → AI instructions) that turns rough thoughts into structured artifacts via layered generation.",
      authorThoughts:
        "Snap-scrolling between section cards, sticky generate controls when Raw/Refined is visible, and per-page local-only (ZDR) mode so sensitive pages never touch the database.",
      howToUse:
        "Create a page from the browser, fill Raw text, then generate downstream sections. Toggle local-only for zero-database-retention on that page.",
    },
    ranking: {
      pin: 5,
      importance: 9,
      frequency: 6,
      createdAt: "2026-04-22",
      updatedAt: "2026-04-24",
    },
  },
  {
    slug: "ergon",
    title: "Ergon living board",
    description:
      "Presence is now production. Lab still compares Trace / Field / Presence, plus a compact in-chat block and the legacy board as Before.",
    about: {
      what: "A lab for the Ergon board. Presence shipped as the production SHOW_VIEW surface; Trace and Field stay here for comparison on the same replay script.",
      howToUse:
        "Pick a light or Compare all, switch widths to see how the board squeezes, and use the transport to pause or send the next command. Open board on an in-thread block expands it to the full board.",
      authorThoughts:
        "Presence won: light is the model — orb, underglow, sparks. Quiet cards, fixed six lanes that fold to rails, no hard rims.",
    },
    ranking: {
      importance: 8,
      frequency: 4,
      createdAt: "2026-05-31",
      updatedAt: "2026-09-22",
    },
  },
  {
    slug: "morphs",
    title: "Morph input (physics)",
    description:
      "Spring-driven layout morph between homepage composer and chat core input using @organic-llm/morph-physics.",
    about: {
      what: "Spring-driven layout morphs between homepage composer and chat core input (and chat ↔ rabbit-hole in the chat-archetype sub-route) via @organic-llm/morph-physics.",
      authorThoughts:
        "Layout transitions should feel physically continuous — the same shell element morphs its bounds rather than cross-fading two separate UIs. Shift+Tab toggles archetype on these demo routes.",
      howToUse:
        "On the main morph page, toggle between homepage and chat input layouts. Open chat-archetype for the chat ↔ rabbit-hole shell morph.",
    },
    ranking: {
      importance: 7,
      frequency: 4,
      createdAt: "2026-05-07",
      updatedAt: "2026-05-07",
    },
  },
  {
    slug: "voice-bar",
    title: "Live voice bar",
    description:
      "Layer-by-layer cost of the always-on voice bar — ribbon waveform, Lumen glow spring, and the FluidGlass slab, each toggleable against a live frame readout.",
    about: {
      what: "The h-8 bar that proves a voice session is live on every route. Three layers that can be measured independently: an SVG ribbon driven by real audio bands, an elapsed clock whose seconds are a Lumen glow rather than digits, and a WebGL transmission slab over the CSS glass.",
      authorThoughts:
        "The waveform follows the author's generative art: a ribbon is not a shape with an outline, it is a band of many thin strokes interpolated between driver curves, and the light comes from stroke density. The clock's glow fills across the minute and drops at :00, so time reads as something alive rather than a counter. The bar is on screen for an entire call, so every layer has to justify its cost — hence the toggles.",
      howToUse:
        "Toggle one layer at a time and read the delta in mean frame time. Numbers recorded here back the live-bar ADR in docs/speak/decisions/.",
    },
    ranking: {
      importance: 8,
      frequency: 4,
      createdAt: "2026-09-22",
      updatedAt: "2026-09-22",
    },
  },
  {
    slug: "speak-stage",
    title: "Speak stage",
    description:
      "The /speak call screen in every state — ready, connecting, listening, thinking, speaking, muted, paused, error, low allowance — with a synthetic voice driving the orb.",
    about: {
      what: "The real SpeakStage component from app/speak, fed stubbed session data so each state can be reviewed without a microphone or a paid Realtime session.",
      howToUse:
        "Pick a state from the strip. Turn on Synthetic voice to drive the orb from a generated audio stream (inaudible). Resize to phone width to see the transcript become a sheet. Keyboard shortcuts work as on /speak.",
      adminQuestion:
        "What should the Speak stage feel like in the first second of a call? Your words here become the author thoughts for this lab.",
    },
    ranking: {
      importance: 8,
      frequency: 3,
      createdAt: "2026-11-12",
      updatedAt: "2026-11-12",
    },
  },
  {
    slug: "stage-demo",
    title: "Stage demo",
    description:
      "The real Stage, driven by prebuilt scenes. A cheap router model picks the scene that fits what you type.",
    about: {
      what: "The real Stage view and layout engine, fed scripted compositions (brain dump, diagram, dinner plan, web page beside notes, specialists at work) instead of the live Stage API. Nothing is read from or written to your real Stage.",
      howToUse:
        "Type into the composer and a small model chooses the closest scene, or pick one from the strip. Piece moves and edits work locally. Scenes live in lib/stage/demo/scenes.ts.",
    },
    ranking: {
      importance: 7,
      frequency: 3,
      createdAt: "2026-11-14",
      updatedAt: "2026-11-14",
    },
  },
  {
    slug: "jev-stage",
    title: "Jev Stage",
    description:
      "Stage with Jev as the first hop: a cheap intelligent switch that ranks direct tools and LLM paths (Respond / Orchestrate), with an insight panel for confidence and spend.",
    about: {
      what: "A promotable Stage fork. User messages hit Jev first; Jev ranks Stage-surface tools and LLM tools (streamed Respond with $0.20/$0.10 budgets, Arcadia-shaped Orchestrate). Real /stage is untouched. Insight panel pages past turns with confidence, cost, and thumbs evals.",
      howToUse:
        "Open the lab, send a message. Watch the sticky Insight card: what Jev ranked, top confidences, spend glance. Thumbs and an optional note evaluate the turn. Mobile uses a chip that opens a sheet.",
      authorThoughts:
        "Jev as a very cheap, very fast way to process the user's message while using the full power of language models where reasonable, but directly invoking tools when that's more likely what the user is trying to do.",
    },
    ranking: {
      importance: 9,
      frequency: 5,
      createdAt: "2026-11-20",
      updatedAt: "2026-11-20",
    },
  },
];

export type PrototypeTierId = "flagship" | "featured" | "library";

const FLAGSHIP_COUNT = 3;
const FEATURED_COUNT = 5;

/** Combined manual signal used to size gallery cards — importance and frequency weigh equally. */
export function getPrototypeProminence(entry: PrototypeEntry): number {
  return (entry.ranking?.importance ?? 0) + (entry.ranking?.frequency ?? 0);
}

function comparePins(a: PrototypeEntry, b: PrototypeEntry): number {
  const pa = a.ranking?.pin;
  const pb = b.ranking?.pin;

  if (pa !== undefined && pb !== undefined) return pa - pb;

  if (pa !== undefined) return -1;
  if (pb !== undefined) return 1;

  return 0;
}

/**
 * Gallery tiers, most prominent first. Rank-based rather than threshold-based so the browser
 * layout keeps its shape as rankings evolve: top 3 flagship, next 5 featured, rest library.
 * Ties break on importance, then title, so the layout is deterministic.
 */
export function getPrototypeTiers(): Record<PrototypeTierId, PrototypeEntry[]> {
  const sorted = [...prototypes].sort(
    (a, b) =>
      comparePins(a, b) ||
      getPrototypeProminence(b) - getPrototypeProminence(a) ||
      (b.ranking?.importance ?? 0) - (a.ranking?.importance ?? 0) ||
      a.title.localeCompare(b.title)
  );

  return {
    flagship: sorted.slice(0, FLAGSHIP_COUNT),
    featured: sorted.slice(FLAGSHIP_COUNT, FLAGSHIP_COUNT + FEATURED_COUNT),
    library: sorted.slice(FLAGSHIP_COUNT + FEATURED_COUNT),
  };
}

export function getPrototypeHref(slug: string): string {
  return `/sandbox/prototypes/${slug}`;
}

export function getPrototypeBySlug(slug: string): PrototypeEntry | undefined {
  return prototypes.find((p) => p.slug === slug);
}

export function extractPrototypeSlugFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/sandbox\/prototypes\/([^/]+)/);

  return match?.[1] ?? null;
}
