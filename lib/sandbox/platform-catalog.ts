/**
 * Client-safe Platform Explorer catalog for `/sandbox/platform`.
 *
 * Product-facing facts only: names, purposes, surfaces, safety posture, and
 * composer draft entry points. No prompts, schemas, credentials, or internal
 * routing heuristics.
 */

import { appendDraftQueryParam } from "@/lib/chat/thread-routing-candidates";
import { listedContextWindowTokens } from "@/lib/chat/context-budget";
import { listedModelCost } from "@/lib/rate-limit/llm-cost";
import { getEffortLevelsForModel } from "@/lib/schemas/chat-effort";
import { AUTO_CHAT_MODEL, ChatModelCatalog, models, type ChatModel } from "@/lib/schemas/chat";

export const PLATFORM_VIEWS = ["tasks", "models", "tools", "context", "safety", "lab"] as const;

export type PlatformView = (typeof PLATFORM_VIEWS)[number];

export type PlatformOpenAction =
  | { kind: "href"; href: string; label: string }
  | { kind: "draft"; href: string; draft: string; label: string }
  | { kind: "lab"; scenarioId?: string; label: string };

export type PlatformTask = {
  id: string;
  title: string;
  /** Short group label for the master list. */
  category: string;
  summary: string;
  evidence: readonly string[];
  actions: readonly string[];
  safety: readonly string[];
  models: readonly string[];
  context: readonly string[];
  tools: readonly string[];
  open: PlatformOpenAction;
};

export type PlatformTool = {
  id: string;
  /** Registry / function identity — keep exact. */
  name: string;
  /** Short human label for list + detail hero. */
  label: string;
  category: string;
  purpose: string;
  availableWhen: string;
  evidence: readonly string[];
  actions: readonly string[];
  safety: readonly string[];
  surfaces: readonly string[];
};

export type PlatformContextSource = {
  id: string;
  title: string;
  category: string;
  summary: string;
  whatItCarries: readonly string[];
  howArmed: string;
  safety: readonly string[];
};

export type PlatformSafetyFact = {
  id: string;
  title: string;
  category: string;
  summary: string;
  appliesTo: readonly string[];
};

export type PlatformModelRow = {
  id: string;
  name: string;
  provider: string;
  picker: boolean;
  supportsZeroDataRetention: boolean;
  requiresZeroDataRetention: boolean;
  adminOnly: boolean;
  /** From the context-budget table; undefined when only a provider default applies. */
  contextTokens?: number;
  /** USD per million tokens from the rate-limit price table; undefined when unlisted. */
  inputPerMillion?: number;
  outputPerMillion?: number;
  /** Reasoning-effort levels the composer offers for this model, lowest first; empty when fixed. */
  effortLevels: string[];
  /** Labels of the routes in {@link PLATFORM_MODEL_ROUTES} that call this model. */
  routes: string[];
};

/**
 * A place in the app that calls fixed models. Hand-kept to stay out of the client bundle's
 * server code; `tests/unit/platform-explorer-catalog.test.ts` checks each against its source.
 */
export type PlatformModelRoute = {
  id: string;
  label: string;
  modelIds: readonly string[];
};

export const PLATFORM_VIEW_META: Record<PlatformView, { label: string; blurb: string }> = {
  tasks: {
    label: "Tasks",
    blurb: "Concrete jobs you can run on working Organic surfaces.",
  },
  models: {
    label: "Models",
    blurb: "Every catalog model: what calls it, its window, price and retention.",
  },
  tools: {
    label: "Tools",
    blurb: "Product tools the harness can arm — purpose, evidence, and gates.",
  },
  context: {
    label: "Context",
    blurb: "What the model can actually see for a turn.",
  },
  safety: {
    label: "Safety",
    blurb: "Retention, write gates, allowlists, and access already in force.",
  },
  lab: {
    label: "Lab",
    blurb: "Run real Rabbit Hole pipeline scenarios and inspect their traces.",
  },
};

/** Editable request starters — opened via existing `draft=` composer paths. */
const DRAFTS = {
  memorySearch:
    "Search my memories for what we decided about the platform explorer, then summarize only what you find.",
  webSearch:
    "Search the web for recent notes on AI harness self-description, cite sources, and keep claims grounded.",
  genUi:
    "Propose a compact answer-card that maps Organic chat tools a person can actually use — no invented metrics.",
  rabbitHole: "How does Organic LLM assemble chat tools and context for a single turn?",
  mermaid:
    "Draw a Mermaid diagram of composer → compileChatTools → stream reply, using only real Organic pieces.",
  ergonTasks: "List my Ergon tasks and create one titled Review platform explorer.",
  speak: "Give a short spoken briefing on what Organic can do in chat today.",
} as const;

export const PLATFORM_TASKS: readonly PlatformTask[] = [
  {
    id: "chat-memory-web",
    title: "Search memory and the web",
    category: "Chat",
    summary: "Turn on Memory and Search to pair saved memories with web citations.",
    evidence: ["Memory search hits", "Web highlight excerpts with citations"],
    actions: ["Toggle Search", "Toggle Memory", "Send from the homepage composer"],
    safety: ["Memory encrypted at rest", "Web results are excerpts, not full pages"],
    models: ["Any picker model", "Auto"],
    context: ["Last-N messages", "Optional Mem0/Qdrant memory hits", "Optional Exa web sources"],
    tools: ["search_memories", "web_search"],
    open: {
      kind: "draft",
      href: "/",
      draft: DRAFTS.memorySearch,
      label: "Open homepage draft",
    },
  },
  {
    id: "arcadia-gen-ui",
    title: "Create an interface in Arcadia",
    category: "Arcadia",
    summary: "Ask Arcadia to turn a reply into interactive UI blocks or a Mermaid diagram.",
    evidence: ["Gen-UI block props", "Validated Mermaid source"],
    actions: ["render_gen_ui", "make_mermaid_diagram"],
    safety: ["Schemas validated server-side", "Mermaid sanitized for the renderer"],
    models: ["Arcadia picker models"],
    context: ["Arcadia experience tool mix", "Thread window"],
    tools: ["render_gen_ui", "make_mermaid_diagram"],
    open: {
      kind: "draft",
      href: "/sandbox/arcadia",
      draft: DRAFTS.genUi,
      label: "Open Arcadia draft",
    },
  },
  {
    id: "rabbit-hole-explore",
    title: "Explore a Rabbit Hole",
    category: "Research",
    summary:
      "Start or extend a research graph with article nodes, takeaways, and branch suggestions.",
    evidence: ["Session graph", "Node takeaways", "Branch suggestions"],
    actions: ["Create session", "Generate node", "Follow a branch"],
    safety: ["Ownership checks", "Spend gates", "One creation per turn"],
    models: ["Rabbit Hole generation models"],
    context: ["Session path", "Active node", "Optional memory reads (no Mem0 writes)"],
    tools: ["create_rabbit_hole", "create_rabbit_hole_node", "search_rabbit_holes"],
    open: {
      kind: "draft",
      href: "/rabbitholes/browse",
      draft: DRAFTS.rabbitHole,
      label: "Open Rabbit Holes draft",
    },
  },
  {
    id: "noesis-explore",
    title: "Follow a topic in Noesis",
    category: "Noesis",
    summary:
      "Use sparks and writing suggestions to steer the conversation. Noesis only reads memory.",
    evidence: ["Read-only memory hits", "Spark suggestions"],
    actions: ["Open Noesis", "Follow a spark", "Continue the thread"],
    safety: ["No Mem0 writes from this mode"],
    models: ["Topic-explore picker models"],
    context: ["Thread window", "Memory reads"],
    tools: ["search_memories", "list_recent_memories", "render_gen_ui"],
    open: {
      kind: "href",
      href: "/sandbox/topic-explore",
      label: "Open Noesis",
    },
  },
  {
    id: "ergon-todos",
    title: "Manage Ergon tasks",
    category: "Work",
    summary: "Create, update, complete or list your Ergon tasks from chat.",
    evidence: ["Task list payload", "Link to /ergon"],
    actions: ["manage_tasks CREATE/UPDATE/COMPLETE/LIST"],
    safety: ["Supabase RLS scoped to the signed-in user"],
    models: ["Main chat picker models"],
    context: ["Thread window", "Tool result cards"],
    tools: ["manage_tasks"],
    open: {
      kind: "draft",
      href: "/",
      draft: DRAFTS.ergonTasks,
      label: "Open Ergon draft",
    },
  },
  {
    id: "speak-brief",
    title: "Listen to a briefing",
    category: "Speak",
    summary: "Turn a reply into a spoken brief with pacing for audio playback.",
    evidence: ["Spoken transcript structure", "Audio playback controls"],
    actions: ["Open Speak", "Generate TTS-tuned reply"],
    safety: ["Uses the existing Speak / TTS routes only"],
    models: ["Speak-capable chat models"],
    context: ["Prompt you supply", "TTS-tuned response shape"],
    tools: [],
    open: {
      kind: "href",
      href: "/sandbox/tts",
      label: "Open TTS sandbox",
    },
  },
  {
    id: "subagent-lab",
    title: "Test a subagent",
    category: "Agents",
    summary: "Open a test thread with one specialist and inspect which tools it can use.",
    evidence: ["Subagent thread replies", "Tool policy in force for that agent"],
    actions: ["Pick a subagent", "Send a probe", "Inspect the shell"],
    safety: ["Admin-only sandbox access"],
    models: ["Subagent-configured models"],
    context: ["That subagent’s shell thread"],
    tools: ["Hard-set tool policy for the chosen agent"],
    open: {
      kind: "href",
      href: "/sandbox/subagents",
      label: "Open Subagent lab",
    },
  },
  {
    id: "pipeline-lab",
    title: "Inspect a Rabbit Hole run",
    category: "Lab",
    summary: "Generate a title, suggest branches or refine a question, then inspect the run trace.",
    evidence: ["Scenario result", "Debug trace (latency, model/function, errors)"],
    actions: ["Pick scenario", "Choose fixture or ephemeral", "Generate"],
    safety: ["Admin-only route", "Fixture data is synthetic"],
    models: ["Scenario pipeline models"],
    context: ["Fixture seed or last ephemeral run"],
    tools: ["Scenario.run pipelines"],
    open: {
      kind: "lab",
      scenarioId: "rabbit-hole-title",
      label: "Try title generation",
    },
  },
];

export const PLATFORM_TOOLS: readonly PlatformTool[] = [
  {
    id: "search_memories",
    name: "search_memories",
    label: "Memory search",
    category: "Memory",
    purpose: "Vector search over long-term memory with relevance tiers.",
    availableWhen: "Memory toggle on (experience-dependent defaults apply).",
    evidence: ["Ranked memory hits"],
    actions: ["Recall on demand"],
    safety: ["Encrypted at rest in Qdrant", "Server decrypts before the model sees text"],
    surfaces: ["Main chat", "Arcadia", "Noesis", "Rabbit Hole reads"],
  },
  {
    id: "list_recent_memories",
    name: "list_recent_memories",
    label: "Recent memories",
    category: "Memory",
    purpose: "Wall-clock list of memories created or updated in the last hour or day.",
    availableWhen: "Memory on + Arcadia-style experience.",
    evidence: ["Recent memory rows"],
    actions: ["Digest what changed"],
    safety: ["Read path only", "Rate-limited getAll + timestamp filter"],
    surfaces: ["Arcadia", "Noesis"],
  },
  {
    id: "web_search",
    name: "web_search",
    label: "Web search",
    category: "Web",
    purpose: "Exa natural-language search with highlight excerpts.",
    availableWhen: "Search toggle on.",
    evidence: ["Cited highlight excerpts"],
    actions: ["Ground a reply in fresh sources"],
    safety: ["Excerpts, not full page dumps"],
    surfaces: ["Main chat", "Arcadia-style experiences"],
  },
  {
    id: "history_tools",
    name: "get_more / full / from_date history",
    label: "Thread history",
    category: "Context",
    purpose: "Pull older thread turns when the last-N window is not enough.",
    availableWhen: "History tools armed with a chatId.",
    evidence: ["Earlier messages under a token cap"],
    actions: ["Expand thread context on demand"],
    safety: ["Token-capped retrieval"],
    surfaces: ["Main chat threads"],
  },
  {
    id: "render_gen_ui",
    name: "render_gen_ui",
    label: "Gen UI",
    category: "Interface",
    purpose: "Publish structured blocks (answer-card, matrices, timelines, reports, diffs).",
    availableWhen: "Arcadia-style or Delphi experience.",
    evidence: ["Validated block props rendered in-thread"],
    actions: ["Replace prose-only answers with scannable UI"],
    safety: ["Zod schemas", "Delphi uses stricter guidance"],
    surfaces: ["Arcadia", "Noesis", "Delphi"],
  },
  {
    id: "make_mermaid_diagram",
    name: "make_mermaid_diagram",
    label: "Mermaid diagram",
    category: "Interface",
    purpose: "Plan and emit Mermaid with validation and a bounded repair loop.",
    availableWhen: "Arcadia-style experience.",
    evidence: ["Mermaid source the UI can render"],
    actions: ["Publish process / architecture diagrams"],
    safety: ["No HTML labels or click handlers", "Sanitized for the renderer"],
    surfaces: ["Arcadia", "Noesis"],
  },
  {
    id: "github_read",
    name: "github_* read tools",
    label: "GitHub read",
    category: "Code",
    purpose: "Read allowlisted repository overview, commits, PRs, or a file.",
    availableWhen: "Arcadia experience only.",
    evidence: ["Repo summaries / excerpts / capped raw slices"],
    actions: ["Inspect allowlisted code"],
    safety: ["Allowlist enforced", "Repo text treated as untrusted", "Optional ZDR distillation"],
    surfaces: ["Arcadia"],
  },
  {
    id: "manage_tasks",
    name: "manage_tasks",
    label: "Ergon tasks",
    category: "Work",
    purpose: "Create and update durable Ergon todos.",
    availableWhen: "Main chat (always registered).",
    evidence: ["Task payloads + /ergon link"],
    actions: ["CREATE_TASKS", "UPDATE_TASK", "COMPLETE_TASK", "LIST_TASKS"],
    safety: ["RLS-scoped Supabase writes"],
    surfaces: ["Main chat", "/ergon"],
  },
  {
    id: "kanban_board",
    name: "kanban_board",
    label: "Kanban board",
    category: "Work",
    purpose: "Drive a live in-thread kanban puppet over a transient stream channel.",
    availableWhen: "Arcadia-style + Ergon chat style.",
    evidence: ["Board view state"],
    actions: ["Initiate", "Upsert", "Move", "Filter views"],
    safety: ["Client puppet — not the durable todo store"],
    surfaces: ["Arcadia with Ergon style"],
  },
  {
    id: "mise_prep",
    name: "mise_plan / fetch_recipe / prep_plan",
    label: "Meal prep",
    category: "Remy",
    purpose: "Event meal planning and weekly prep write-through for Remy.",
    availableWhen: "Remy route or Remy chat style.",
    evidence: ["Persisted plans, recipes, shopping have/need"],
    actions: ["Build a plan", "Import a recipe URL", "Place weekly meals"],
    safety: ["Persisted under the signed-in user"],
    surfaces: ["/remy", "Arcadia Remy style"],
  },
  {
    id: "rabbit_hole_toolset",
    name: "rabbit hole toolset",
    label: "Rabbit Holes",
    category: "Research",
    purpose: "Browse, search, read, and grow the user’s rabbit hole library.",
    availableWhen: "Arcadia or rabbit-hole drawer agent.",
    evidence: ["Session lists", "Node detail levels", "Create receipts with links"],
    actions: ["list/search/get", "create session or node"],
    safety: ["Ownership checks", "Spend gates", "One creation per turn"],
    surfaces: ["Arcadia", "Rabbit Hole drawer"],
  },
  {
    id: "research_lyra",
    name: "Lyra research toolbox",
    label: "Lyra research",
    category: "Research",
    purpose: "Server-selected research persona with evidence ledger and reports.",
    availableWhen: "Server sets useResearch — not a composer toggle.",
    evidence: ["Source synopses", "Claims", "research-report blocks"],
    actions: ["Gather", "Ledger", "Publish report"],
    safety: ["Persona chosen server-side"],
    surfaces: ["Chat when research is armed"],
  },
  {
    id: "delphi_memory",
    name: "Delphi propose / commit memory",
    label: "Delphi memory",
    category: "Memory",
    purpose: "Intentional memory curation: propose candidates, commit only after confirmation.",
    availableWhen: "Delphi experience.",
    evidence: ["Proposed candidate", "Commit receipt"],
    actions: ["propose_memory", "commit_memory"],
    safety: ["Propose does not write", "Commit requires confirmation path"],
    surfaces: ["Delphi"],
  },
];

export const PLATFORM_CONTEXT_SOURCES: readonly PlatformContextSource[] = [
  {
    id: "last-n",
    title: "Last-N message window",
    category: "Thread",
    summary: "Only the recent thread turns ride along by default.",
    whatItCarries: ["Recent user and assistant turns"],
    howArmed: "Always part of chat turn preparation.",
    safety: ["Older history stays out until a history tool pulls it"],
  },
  {
    id: "memory-hits",
    title: "Memory hits",
    category: "Memory",
    summary: "On-demand Mem0/Qdrant recall instead of dumping the full corpus.",
    whatItCarries: ["Ranked memories", "Optional recent-window list"],
    howArmed: "Memory toggle / experience defaults.",
    safety: ["Encrypted at rest", "Some experiences skip Mem0 writes"],
  },
  {
    id: "web-highlights",
    title: "Web search highlights",
    category: "Web",
    summary: "Exa excerpts stream as cited sources while the model continues.",
    whatItCarries: ["Query-relevant highlights", "Source links"],
    howArmed: "Search toggle.",
    safety: ["Highlights only"],
  },
  {
    id: "deep-history",
    title: "Deep history tools",
    category: "Thread",
    summary: "Fetch more turns, a capped full thread, or messages from a date.",
    whatItCarries: ["Older thread text under a token budget"],
    howArmed: "History tools + chatId.",
    safety: ["Token caps on retrieval"],
  },
  {
    id: "rabbit-path",
    title: "Rabbit Hole path context",
    category: "Research",
    summary: "Active session/node graph context for drawer and generation flows.",
    whatItCarries: ["Session ids", "Node titles", "Path history when provided"],
    howArmed: "Rabbit Hole surfaces and tools.",
    safety: ["Ownership scoped", "Article bodies only at detailed read levels"],
  },
  {
    id: "tool-results",
    title: "In-turn tool results",
    category: "Tools",
    summary: "Structured tool outputs the UI already rendered for this turn.",
    whatItCarries: ["Search citations", "Gen-UI props", "Task/board payloads"],
    howArmed: "Whenever tools run during the turn.",
    safety: ["Raw tool payloads stay dev-only in gen-UI details"],
  },
];

export const PLATFORM_SAFETY_FACTS: readonly PlatformSafetyFact[] = [
  {
    id: "pii-redaction",
    title: "PII redacted in the browser",
    category: "Privacy",
    summary:
      "Before sending, the browser replaces matching emails, phone numbers, US Social Security numbers and 16-digit card numbers with placeholders in message text. Attachments are excluded. Pattern matching can miss sensitive data. Set NEXT_PUBLIC_REDACT_PII=false to disable the browser pass.",
    appliesTo: [
      "Chat",
      "Stage",
      "Noesis",
      "Introspection",
      "Rabbit Hole chat",
      "Prometheus",
      "Remy temporary chat",
      "Memory feedback drafts (on the server, before the model sees them)",
      "Mem0 writes (separate server pass unless REDACT_PII_IN_MEMORY=false)",
    ],
  },
  {
    id: "encryption-at-rest",
    title: "Encrypted at rest",
    category: "Encryption",
    summary:
      "Stored content is sealed with AES-256-GCM under a per-user key. Production refuses to store plaintext.",
    appliesTo: [
      "Messages",
      "Thread summaries",
      "Strata sections",
      "Memory search cache and feedback",
      "Connector tokens",
      "Persona sessions",
    ],
  },
  {
    id: "device-encryption",
    title: "Device-local encryption",
    category: "Encryption",
    summary:
      "Composer drafts and Strata local sections are encrypted in the browser with AES-GCM before they are saved.",
    appliesTo: [
      "Composer drafts (non-extractable key in IndexedDB)",
      "Strata local sections (device key)",
    ],
  },
  {
    id: "no-e2ee",
    title: "Not end-to-end encrypted",
    category: "Encryption",
    summary:
      "The server and model providers read plaintext to answer. E2EE is a design in docs/e2ee.md, not shipped.",
    appliesTo: ["Chat", "Privacy page"],
  },
  {
    id: "admin-route",
    title: "Admin-only platform route",
    category: "Access",
    summary: "This explorer stays behind the existing admin-only sandbox layout.",
    appliesTo: ["/sandbox/platform", "Lab scenarios"],
  },
  {
    id: "zdr",
    title: "Zero-data-retention flags",
    category: "Retention",
    summary:
      "Catalog rows expose supportsZeroDataRetention; some internal pins require ZDR and cannot turn it off.",
    appliesTo: ["Model picker", "Router / distillation paths"],
  },
  {
    id: "memory-write-skips",
    title: "Memory write skips",
    category: "Memory",
    summary: "Delphi, Noesis (topic_explore), and Rabbit Hole skip auto Mem0 writes after turns.",
    appliesTo: ["delphi", "topic_explore", "rabbit_hole"],
  },
  {
    id: "github-allowlist",
    title: "GitHub allowlist",
    category: "Code",
    summary: "Read tools only reach repositories on GITHUB_READ_ALLOWLIST.",
    appliesTo: ["github_* tools", "Arcadia"],
  },
  {
    id: "tool-details-dev",
    title: "Raw tool details are dev-only",
    category: "Dev",
    summary: "Gen-UI raw payloads show only in local development, never in preview/production.",
    appliesTo: ["Gen-UI tool components"],
  },
  {
    id: "no-client-secrets",
    title: "No sensitive wiring on the client",
    category: "Client",
    summary:
      "This explorer ships product metadata only — no prompts, schemas, tokens, or private URLs.",
    appliesTo: ["Platform Explorer catalog"],
  },
];

export function parsePlatformView(raw: string | null | undefined): PlatformView {
  if (!raw) return "tasks";
  const normalized = raw.trim().toLowerCase();

  return (PLATFORM_VIEWS as readonly string[]).includes(normalized)
    ? (normalized as PlatformView)
    : "tasks";
}

export function providerFromModelId(id: string): string {
  if (id === "auto" || !id.includes("/")) return "auto";

  return id.slice(0, id.indexOf("/"));
}

const m = models;

/** Fixed model calls an admin should know about. Auto rows follow `selectAutoRouteModelSync`. */
export const PLATFORM_MODEL_ROUTES: readonly PlatformModelRoute[] = [
  { id: "auto-default", label: "Auto · default", modelIds: [m.anthropic.sonnet.id] },
  {
    id: "auto-quick",
    label: "Auto · quick",
    modelIds: [m.anthropic.haiku.id, m.google.flashLite.id],
  },
  { id: "auto-code", label: "Auto · code", modelIds: [m.anthropic.sonnet.id] },
  {
    id: "auto-architecture",
    label: "Auto · architecture",
    modelIds: [m.anthropic.sonnet.id, m.anthropic.opus_5_5.id],
  },
  { id: "auto-math", label: "Auto · math", modelIds: [m.anthropic.opus_5_5.id] },
  { id: "auto-research", label: "Auto · research", modelIds: [m.google.pro.id] },
  {
    id: "auto-creative",
    label: "Auto · creative",
    modelIds: [m.anthropic.sonnet.id, m.openai.flagship.id],
  },
  {
    id: "auto-delphi",
    label: "Delphi Auto · ZDR",
    modelIds: [m.google.flashLite.id, m.anthropic.opus_5_5.id],
  },
  {
    id: "auto-delphi-standard",
    label: "Delphi Auto · ZDR off",
    modelIds: [m.google.flashLite.id, m.anthropic.opus.id],
  },
  { id: "auto-picker", label: "Auto picker", modelIds: [m.google.flashLite.id] },
  { id: "auto-gate", label: "Auto gate · thought router", modelIds: [m.typesafe.jev.id] },
  { id: "default-pick", label: "Default pick", modelIds: [m.openai.flagship.id] },
  {
    id: "subagent-workers",
    label: "Subagent workers",
    modelIds: [
      m.google.flashLite.id,
      m.anthropic.haiku.id,
      m.anthropic.sonnet.id,
      m.anthropic.opus_5_5.id,
    ],
  },
  {
    id: "thread-titles",
    label: "Thread titles",
    modelIds: [m.google.flashLite_3_1.id, m.anthropic.opus_5_5.id],
  },
  { id: "tab-titles", label: "Tab titles", modelIds: [m.google.flashLite_3_1.id] },
  { id: "chat-state", label: "Chat state updates", modelIds: [m.google.flash.id] },
  { id: "web-search", label: "Web search writer", modelIds: [m.google.flash.id] },
  { id: "rabbit-hole-articles", label: "Rabbit Hole articles", modelIds: [m.openai.sol.id] },
  { id: "rabbit-hole-branches", label: "Rabbit Hole branches", modelIds: [m.openai.luna.id] },
  {
    id: "rabbit-hole-context",
    label: "Rabbit Hole context",
    modelIds: [m.google.flashLite_2_5.id],
  },
  { id: "memory-queries", label: "Memory queries", modelIds: [m.openai.luna.id] },
  {
    id: "github-distillers",
    label: "GitHub distillers",
    modelIds: [m.openai.luna.id, m.openai.terra.id, m.anthropic.haiku.id, m.moonshotai.kimi_2_6.id],
  },
  { id: "aion-presence", label: "Aion presence", modelIds: [m.openai.oss20b.id] },
  { id: "speech-replies", label: "Speech replies", modelIds: [m.openai.gpt4oMini.id] },
];

function routesForModel(id: string): string[] {
  return PLATFORM_MODEL_ROUTES.filter((route) => route.modelIds.includes(id)).map(
    (route) => route.label
  );
}

export function toPlatformModelRow(model: ChatModel): PlatformModelRow {
  const id = String(model.id);
  const cost = listedModelCost(id);

  return {
    id,
    name: model.name,
    provider: providerFromModelId(id),
    picker: model.picker !== false,
    supportsZeroDataRetention: model.supportsZeroDataRetention === true,
    requiresZeroDataRetention: model.requiresZeroDataRetention === true,
    adminOnly: model.adminOnly === true,
    contextTokens: id === AUTO_CHAT_MODEL.id ? undefined : listedContextWindowTokens(id),
    inputPerMillion: cost?.inputPerMillion,
    outputPerMillion: cost?.outputPerMillion,
    effortLevels:
      id === AUTO_CHAT_MODEL.id
        ? []
        : getEffortLevelsForModel(id)
            .filter((level) => level.id !== "auto")
            .map((level) => level.name),
    routes: routesForModel(id),
  };
}

/** Admin sandbox: Auto plus the full catalog, including catalog-only pins that routes call. */
export function listPlatformModels(): PlatformModelRow[] {
  return [AUTO_CHAT_MODEL, ...ChatModelCatalog].map(toPlatformModelRow);
}

export function resolvePlatformOpenHref(action: PlatformOpenAction): string | null {
  if (action.kind === "href") return action.href;
  if (action.kind === "draft") return appendDraftQueryParam(action.href, action.draft);

  return null;
}

export function findPlatformTask(id: string | null | undefined): PlatformTask | undefined {
  if (!id) return undefined;

  return PLATFORM_TASKS.find((task) => task.id === id);
}

export function findPlatformTool(id: string | null | undefined): PlatformTool | undefined {
  if (!id) return undefined;

  return PLATFORM_TOOLS.find((tool) => tool.id === id);
}

/** Case-insensitive substring match across product-facing strings. */
export function matchesPlatformQuery(query: string, ...parts: readonly (string | undefined)[]) {
  const needle = query.trim().toLowerCase();

  if (!needle) return true;

  return parts.some((part) => part?.toLowerCase().includes(needle));
}

export function groupByCategory<T extends { category: string }>(
  items: readonly T[]
): { category: string; items: T[] }[] {
  const order: string[] = [];
  const buckets = new Map<string, T[]>();

  for (const item of items) {
    const existing = buckets.get(item.category);

    if (existing) {
      existing.push(item);
      continue;
    }
    order.push(item.category);
    buckets.set(item.category, [item]);
  }

  return order.map((category) => ({ category, items: buckets.get(category)! }));
}
