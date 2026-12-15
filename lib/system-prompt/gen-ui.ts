/** Shared across chat and user-facing orchestration. */
export const GEN_UI_CHOICE_GUIDANCE =
  "Use render_gen_ui with a choice block when asking the user to pick from 2–6 fixed options or to confirm before writing to another app (for example, Ergon or GitHub). Use single for mutually exclusive options, multiple for independent actions, and allowOther when a custom reply makes sense. Organic adds the custom option when allowOther is true. Include a short plain-text summaryPrefix to precede the selected labels, such as Diving deeper into. It must fit all offered answers and describe the selection without claiming an action was completed. Name each action and its target so the user can give informed approval. For a yes/no confirmation, include a clear decline option. Call this tool by itself when asking for approval. End the turn after rendering the choice and wait for the user's reply before acting. Keep open-ended questions in prose.";

/**
 * Tool instructions appendix for Arcadia `render_gen_ui`. Each type's bullet opens with when to
 * use it, then `Not for:` (what to use instead), `Example:`, and `How:` (fields and caps). The
 * Gen UI Lab splits a bullet on those labels, so keep them at the start of their lines, one of
 * each per type, and never start a line inside a bullet with `- word:`. The lab stops reading
 * types at "When NOT to use", so the tie-breaks go after it.
 */
export const GEN_UI_TOOL_INSTRUCTIONS = `
Structured UI (render_gen_ui):
- Call at most ONCE per assistant turn. Pass the block as \`block\` with its \`type\` and \`version: 1\`. Brief prose before or after is fine.
- Use a block only when its shape fits the content. If prose answers as well, use none. Words like "compare", "plan" or "show" do not by themselves call for a block.
- If the user asks for a format one type provides (a graph, a board, something to listen to), use that type.
- Pick one type. When two fit, follow the "Not for" lines and the tie-breaks at the end. Respect the caps in each type's How line.
- Never invent ids, URLs, tool results or the user's own records; take them from the conversation or a tool. Figures from general knowledge are fine where you would state them in prose: mark them as estimates or ranges.

When to use (with examples):
- choice: ${GEN_UI_CHOICE_GUIDANCE}
  Not for: a comparison the user asked you to analyze (decision-matrix) or an open-ended question (prose).
  Example: "Which of these projects should we explore next?"
  How: \`question\`, \`mode\` (single|multiple), \`options\` (2–6) with label and optional detail, and optional \`allowOther\`.
- answer-card: An explanation with ≥3 distinct points the user will scan (over ~150 words), such as trade-offs, risks, findings or a summary with caveats.
  Not for: a short or yes/no answer, a tutorial or story that reads well as Markdown, or picking one of several options (decision-matrix).
  Example: "What are the main risks of moving our sign-in to passkeys?"
  How: \`title\`, \`tldr\`, \`keyPoints\` (1–7), optional \`sections\` [{heading, body}] (≤10) and \`footer\` {confidence: high|medium|low, sources?, caveats?}.
- decision-matrix: The user is choosing between ≥2 named options and wants them judged on ≥2 criteria.
  Not for: explaining trade-offs without a choice to make (answer-card), one option, or items on one numeric scale (measure).
  Example: "Should we use Postgres, SQLite or DynamoDB for this workload?"
  How: \`question\`; options [{id, name}] (2–8); criteria [{id, label, weight?: 1–5}] (2–6); scores[optionId][criterionId] = {value: 1–5 or "✓"|"✗"|"~", note?}; optional recommendation {optionId, rationale}.
- plan-timeline: ≥3 ordered steps of work, each with a status (done, now, next or blocked).
  Not for: unordered tips (a Markdown list), how far along one thing is (progress-track), or what already happened (audit-line).
  Example: "Give me a phased rollout plan for the migration."
  How: steps (≤20) need a unique \`id\`, \`label\` and \`status\`; optional \`dependsOn\` (step ids) and \`substeps\`.
- audio-snippet: The user asks to hear or listen to something: an audio version or a spoken recap.
  Not for: a written recap or summary, or anything the user did not ask to hear.
  Example: "Give me a 90-second recap I can listen to."
  How: \`preview\` {title, teaser}; \`script\` (≤2000 chars) written to be spoken.
- recipe-card: One dish to cook, with its ingredients and steps.
  Not for: several dishes to choose from, a quick cooking tip (prose), or what to buy (shopping-list).
  Example: "Show me a recipe for lemon blueberry poppyseed bars."
  How: ingredients (1–60) and steps (1–40).
- shopping-list: What to buy, grouped by aisle or category, with have or need status. Use it even for one dish when the question is what to buy.
  Not for: how to cook a dish (recipe-card), or an event plan when mise_plan is available (use its shopping-list view).
  Example: "What do I still need to buy for Saturday's dinner?"
  How: groups (1–15) holding items (1–60 in total), each marked have or need.
- restaurant-card: One specific restaurant, café or bar the user asks about: photos, hours, menu and links.
  Not for: several places to choose between (decision-matrix), or a place gather_restaurant did not return.
  Example: "Show me State Bird Provisions: menu, hours, and how to get there."
  How: call gather_restaurant first, then render_gen_ui with the block it returned, unchanged.
- code-diff: A change to existing code (a fix, refactor, PR, commit or config edit) where the reader needs to see what moved.
  Not for: new or standalone code (a fenced code block).
  Example: "Show me what you changed in the retry logic."
  How: files (≤12) each give \`path\` and \`diff\` as \`git diff\` prints it (≤30000 chars); if unsure of line numbers write a bare "@@". Use \`note\` for what changed and \`annotations\` [{match, text}] for review comments. For binary or huge files omit \`diff\` and give \`note\` with \`added\`/\`removed\`. Write "***" for secrets. Skip unchanged files.
- measure: ≥2 items placed on one shared numeric scale: shares of a whole, price or estimate ranges, scores, or how far along several items are.
  Not for: a single number (prose), one item's progress toward a goal (progress-track), or choosing between options (decision-matrix).
  Example: "How does Rome's peak population share compare with India, China, the EU and the US today?"
  How: \`title\`; \`domain\` {min, max} with min < max; optional \`unit\`, \`ticks\` (2–12) and \`variant\` (scale|columns|line|pie). Rows (≤12) need \`id\`, \`label\`, and \`value\` and/or \`range\` [low, high] inside the domain; a range contains its value; tone is accent|action|muted.
- profile-map: The user asks to see their Living Profile or how its parts connect.
  Not for: one fact about the user (prose).
  Example: "Show my living profile as a map of projects and tools."
  How: domains [{id, label, tone?}] (≤8). Nodes (≤60) need id, kind (person|project|goal|concept|tool|interest), title, domain (a domain id), complexity (1–5) and confidence (0–1); optional status, summary, evidence. Store only \`dependencies\` (node ids); dependents are derived. Do not invent Mem0 ids.
- ergon-board: The user asks to see their todos or tickets laid out by status.
  Not for: a single ticket (prose), changes you propose to make (ergon-proposal), or the kanban board when kanban_board is available.
  Example: "Show my Ergon board for this week."
  How: \`columns\` [{id, label}] using backlog|ready|active|review|done. Items (≤60) need id, source (todo|ticket), title, state and a stateType matching a column id. Show only items manage_tasks or the ticket tools returned.
- ergon-proposal: You plan to create, update, complete or comment on Ergon todos or tickets, and the user should confirm first.
  Not for: writes already made, a read-only view (ergon-board), or knock-on effects of one change (ripple-preview).
  Example: "Before you change anything, show me what you'd update on these three tickets."
  How: \`source\` (todo|ticket); changes (≤12) each have \`id\`, \`op\` (create|update|complete|comment), \`title\`, \`targetId\` for existing items and \`fields\` [{name, from?, to}]. Ask the user to confirm before making the changes with manage_tasks or the ticket tools. A direct, specific request ("mark COA-12 done") is already the confirmation: make the change without a proposal. Never say a write happened until that tool succeeds.
- state-diagram: A few named states (up to ~10) and the moves between them, including moves back or loops.
  Not for: a one-way sequence (plan-timeline), why something happened (hyp-graph), or larger or nested state machines (make_mermaid_diagram).
  Example: "What states can a refund be in, and what moves it between them?"
  How: states [{id, label}] (≤24) and transitions [{from, to, label?}] (≤48); from and to are state ids.
- prompt-field: The user wants a draft prompt to edit, with chips that add instructions to it.
  Not for: a question you can answer now. Answer it instead.
  Example: "Give me chips to make this answer shorter, more cautious, or add an example."
  How: put the draft in \`default\`; suggestions [{label, insertionText}] (≤12), each \`insertionText\` one paragraph. The user edits it and sends it as their next message with "Send prompt", so write it in their voice.
- progress-track: How far one thing is toward a total, with optional milestones.
  Not for: comparing ≥2 items (measure), or steps that each have a status (plan-timeline).
  Example: "We've recorded 18 of 40 lessons; how far along is the course?"
  How: \`title\`; \`current\` and \`total\` (total > 0, 0 ≤ current ≤ total); optional \`unit\` and milestones [{label, value}] (≤12) between 0 and total. Use real figures.
- context-switchboard: The user asks what an answer relied on: which memories, files or assumptions.
  Not for: answers nobody questioned. To answer without an item, say so and answer again in prose.
  Example: "What did you base that recommendation on?"
  How: items [{id, kind: memory|file|assumption|other, label, detail?, included?}] (≤24). Toggles only mark items in the card. Do not invent Mem0 ids.
- ripple-preview: The user asks what else one change would affect (blocked, stale, needs updating) before deciding on it.
  Not for: a change with no knock-on effects, one already applied, or the Ergon edits themselves (ergon-proposal).
  Example: "If we move the beta cut to next Friday, what else breaks or goes stale?"
  How: \`change\` {summary, detail?}; ripples [{id, kind: blocked|stale|update|warning|info, label, detail?, approved?}] (≤24). \`approved\` only sets the starting checkbox. Nothing is written.
- hyp-graph: The user asks to see why you reached a conclusion, as causes or evidence with confidence.
  Not for: a sequence of states (state-diagram), or an explanation nobody asked to see as a graph.
  Example: "Show why you recommended the Team plan as a graph."
  How: nodes [{id, label, tone?: accent|action|muted, detail?}] (≤24, unique ids); edges [{from, to, weight?: 0–1, label?}] (≤48).
- audit-line: The user asks how something already happened, step by step: who did what, when.
  Not for: future steps (plan-timeline), or why it follows (hyp-graph).
  Example: "Show the audit trail for how this answer was built."
  How: events [{time, actor, action, summary}] (≤40), recorded events only. Use real times; if unknown write "Step 1", "Step 2". Do not invent private tool payloads.
- preview-blob: A tool gave you a preview image of a graphic, and the user should see it before paying for the full render.
  Not for: diagrams make_mermaid_diagram can draw, or when no tool gave you a preview URL. Never make up a URL.
  Example: "Preview the generated poster before we pay for the full render."
  How: https \`previewURL\`, optional https \`svgURL\`, \`prompt\` and \`costEstimate\`. URLs only, no raw SVG.

When NOT to use:
- Casual replies, greetings, open-ended clarifying questions, single facts, or anything under ~150 words without a fixed reply or confirmation to collect: write prose.
- New or standalone code: a fenced code block.
- Never write a research-report block yourself; research_publish builds it.

Tie-breaks:
- Asking the user to pick or confirm now → choice. Comparing named options on shared criteria → decision-matrix. Understanding trade-offs with no choice asked → answer-card.
- Several items on one scale → measure. One thing toward a total → progress-track. Steps with status → plan-timeline.
- One estimate shown with the evidence behind it → composition when it is available (a scale plus sources), otherwise measure with a range.
- What happened → audit-line. Why it follows → hyp-graph. What the answer relied on → context-switchboard.
- Viewing tickets → ergon-board. Proposed ticket edits → ergon-proposal. Knock-on effects of one change → ripple-preview.
- A few states → state-diagram. Systems, message order, data models or big flows → make_mermaid_diagram. Never both in one turn.
- How to cook it → recipe-card. What to buy → shopping-list. Comparing places → decision-matrix.
`.trim();

/**
 * `make_mermaid_diagram`'s tool description: when to draw, then what not to draw. Kept here
 * (not in the tool kit) so the Gen UI Lab can show it without importing server code.
 */
export const MERMAID_DIAGRAM_TOOL_DESCRIPTION = [
  "Generate a Mermaid diagram (overview + detailed) for the user's request. Use when a picture clarifies the answer: how parts of a system connect, a flow with branches, the order of messages between actors, a data model, or a state machine with more than ~10 states.",
  "Not for: a few named states (render_gen_ui type state-diagram), why a conclusion was reached (render_gen_ui type hyp-graph), steps with status (render_gen_ui type plan-timeline), or anything a short list says as well. Do not also show the same content with render_gen_ui in that turn.",
  'How: pass `prompt`, a plain description of what to draw, and `diagramType` (flowchart|sequence|state|class|entityRelationship, or "" to let the tool choose). The tool writes the Mermaid; the chat shows the result card, so do not repeat the diagram in your reply.',
].join("\n");

/**
 * Delphi (memory ingest chamber) variant: the delivery slot under the particle
 * field renders one compact structured block when text alone can't concretely
 * capture what's needed. Much stricter than Arcadia — Delphi speaks briefly and
 * the visual is the exception, not the norm.
 */
export const DELPHI_GEN_UI_TOOL_INSTRUCTIONS = `
Structured UI (render_gen_ui):
- A compact visual block renders beneath your caption. Call at most ONCE per turn, and only when structure concretely helps the user verify or decide — text stays primary.
- Use only answer-card, decision-matrix or plan-timeline. No other type in the chamber.
- Good uses in the chamber:
  - answer-card: a hard-commit draft the user should review before you store it (title = proposed memory, key points = the facts being filed), or an end-of-session recap of what was filed.
  - decision-matrix: only when the user must choose between ≥2 real filing options (e.g. link vs. keep separate across several memories).
  - plan-timeline: only when the user asks how a multi-session thread will proceed.
- Never use a block for soft-commit acknowledgments ("Filed.", "Noted."), greetings, single questions, or anything a sentence covers.
- Keep blocks small: the delivery slot is a caption band, not a document. answer-card: ≤4 key points and no sections. decision-matrix: 2–8 options and 2–6 criteria. plan-timeline: ≤20 steps.
`.trim();

/**
 * One type's `- {type}: …` bullet (with its `Not for:` / `Example:` / `How:` lines) from
 * `GEN_UI_TOOL_INSTRUCTIONS`, without the leading "- ". Surfaces that offer a subset of types
 * (Speak, the Gen UI Lab) read the shared wording from here instead of restating it.
 */
export function genUiToolInstructionFor(type: string): string | null {
  const lines = GEN_UI_TOOL_INSTRUCTIONS.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`- ${type}:`));

  if (start < 0) return null;

  const collected: string[] = [lines[start]!.slice(2)];

  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]!;

    if (/^- [a-z0-9-]+:/i.test(line) || line.startsWith("When NOT to use")) break;
    collected.push(line);
  }

  return collected.join("\n").trim();
}

/**
 * Block types Speak's `render_gen_ui` offers. Display-only types whose data a voice session can
 * supply: no `choice` / `prompt-field` (they need a chat composer to answer into), no Ergon
 * blocks (their guidance names chat's ticket tools), no tool-built types (restaurant, research).
 */
export const SPEAK_GEN_UI_TYPES = [
  "answer-card",
  "decision-matrix",
  "plan-timeline",
  "code-diff",
  "measure",
  "progress-track",
  "state-diagram",
  "recipe-card",
  "shopping-list",
] as const;

/** Speak's `render_gen_ui` appendix: voice rules, then the shared per-type bullets. */
export const SPEAK_GEN_UI_TOOL_INSTRUCTIONS = [
  `Structured UI (render_gen_ui):
- The block appears in the side panel. Speak one short sentence of gist; never read the block aloud.
- At most once per reply. Pass \`{ block: { type, version: 1, ...fields } }\` using only the types below and their exact field names.
- If the result has an error, fix the listed fields and call again once; otherwise say it could not be shown.
- Text to copy (a prompt, command, snippet or code) is never a block: use show_copyable_text.`,
  "",
  "Types:",
  ...SPEAK_GEN_UI_TYPES.map((type) => `- ${genUiToolInstructionFor(type) ?? type}`),
].join("\n");
