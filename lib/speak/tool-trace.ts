import type { z } from "zod";

/**
 * One transcript line per Realtime tool call, so a person can see what the voice agent tried and
 * why it failed instead of only hearing the outcome. The server logs the same call with its
 * argument keys (`lib/speak/execute-speak-tool.ts`).
 */
export type SpeakToolTrace = {
  name: string;
  ok: boolean;
  ms: number;
  error?: string;
  issues?: string[];
};

/**
 * Traced only when they fail: background bookkeeping, and memory recall, which is silent by
 * design (`docs/speak/tool-behavior.md`, principle 2).
 */
const QUIET_WHEN_OK = new Set(["update_thread_title", "summarize_thread", "search_memories"]);

/** Keeps one rejected call to a readable line or two. */
const MAX_TRACE_ISSUES = 3;

export function formatSpeakToolTrace(trace: SpeakToolTrace): string | null {
  if (trace.ok && QUIET_WHEN_OK.has(trace.name)) return null;

  const timing = `${Math.max(0, Math.round(trace.ms))} ms`;

  if (trace.ok) return `Tool ${trace.name} · done · ${timing}`;

  const issues = trace.issues?.slice(0, MAX_TRACE_ISSUES) ?? [];
  const more = (trace.issues?.length ?? 0) - issues.length;
  const reason = issues.length
    ? `${issues.join("; ")}${more > 0 ? ` (+${more} more)` : ""}`
    : (trace.error ?? "no reason given");

  return `Tool ${trace.name} · failed · ${timing} — ${reason}`;
}

/** Enough for the model to fix a call and for a person to see why it failed; never the values. */
const MAX_REPORTED_ISSUES = 6;

/** Zod issues as `path: message` lines, e.g. `block.keyPoints: Invalid input: expected array`. */
export function formatArgIssues(error: z.ZodError): string[] {
  return error.issues.slice(0, MAX_REPORTED_ISSUES).map((issue) => {
    const path = issue.path.map(String).join(".");

    return path ? `${path}: ${issue.message}` : issue.message;
  });
}

/** Keys whose literal values say which shape was attempted and never hold the user's words. */
const SHAPE_LITERAL_KEYS = new Set(["type", "version", "status", "variant", "confidence"]);
const SHAPE_MAX_DEPTH = 5;
const SHAPE_MAX_KEYS = 30;
const SHAPE_LITERAL_MAX = 40;

/**
 * The input's outline without its content: keys, value types, string lengths and array counts.
 * Only enum-like keys (`type`, `version`, `status`…) keep a short literal. Text, URLs, ids and
 * numbers are reduced to their type, so a log or trace can show why a block was rejected without
 * repeating what the user said.
 *
 * `{ block: { type: "recipe-card", title: "Lemon bars", ingredients: ["2 lemons"] } }` →
 * `{ block: { type: "recipe-card", title: "str(10)", ingredients: ["str(8)"] } }`
 */
export function redactedShape(value: unknown, key?: string, depth = 0): unknown {
  if (value === null) return null;
  if (typeof value === "string") {
    return key && SHAPE_LITERAL_KEYS.has(key) && value.length <= SHAPE_LITERAL_MAX
      ? value
      : `str(${value.length})`;
  }
  if (typeof value === "number") return key && SHAPE_LITERAL_KEYS.has(key) ? value : "num";
  if (typeof value === "boolean") return "bool";
  if (depth >= SHAPE_MAX_DEPTH) return Array.isArray(value) ? `array(${value.length})` : "obj";
  if (Array.isArray(value)) {
    // The first item stands for the rest: rejections are almost always one item shape.
    return value.length === 0
      ? []
      : value.length === 1
        ? [redactedShape(value[0], undefined, depth + 1)]
        : [redactedShape(value[0], undefined, depth + 1), `…${value.length} items`];
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    const shape: Record<string, unknown> = {};

    for (const [k, v] of entries.slice(0, SHAPE_MAX_KEYS)) shape[k] = redactedShape(v, k, depth + 1);
    if (entries.length > SHAPE_MAX_KEYS) shape["…"] = `${entries.length - SHAPE_MAX_KEYS} more keys`;

    return shape;
  }

  return typeof value;
}

/** Where the Realtime session runs: the Speak page and live bar, or the Stage voice agent. */
export type SpeakToolSurface = "speak" | "stage" | "unknown";

/**
 * One developer-readable record per Realtime tool call, logged by the server. Searching the logs
 * for `speak_tool_rejected` lists every refused call with its reason; `traceId` matches the
 * transcript line and the client's tool result.
 */
export type SpeakToolTraceRecord = {
  event: "speak_tool_call" | "speak_tool_rejected";
  at: string;
  traceId: string;
  /** Session id hashed: correlates calls from one session without a reusable identifier. */
  session: string;
  surface: SpeakToolSurface;
  tool: string;
  ok: boolean;
  ms: number;
  error?: string;
  issues?: string[];
  effects: string[];
  /** See {@link redactedShape}. `"unparseable"` when the arguments were not JSON. */
  input: unknown;
};

export function buildSpeakToolTraceRecord(args: {
  tool: string;
  surface: SpeakToolSurface;
  traceId: string;
  sessionHash: string;
  argumentsJson: string;
  ok: boolean;
  ms: number;
  error?: string;
  issues?: string[];
  effects: string[];
  now?: Date;
}): SpeakToolTraceRecord {
  let input: unknown;

  try {
    input = redactedShape(JSON.parse(args.argumentsJson || "{}"));
  } catch {
    input = "unparseable";
  }

  return {
    event: args.ok ? "speak_tool_call" : "speak_tool_rejected",
    at: (args.now ?? new Date()).toISOString(),
    traceId: args.traceId,
    session: args.sessionHash,
    surface: args.surface,
    tool: args.tool.slice(0, 60),
    ok: args.ok,
    ms: Math.max(0, Math.round(args.ms)),
    ...(args.error ? { error: args.error } : {}),
    ...(args.issues?.length ? { issues: args.issues } : {}),
    effects: args.effects,
    input,
  };
}

/** `speak_tool_rejected render_gen_ui {…}`: greppable by event and tool, the record whole. */
export function formatSpeakToolTraceLog(record: SpeakToolTraceRecord): string {
  return `${record.event} ${record.tool} ${JSON.stringify(record)}`;
}

/** Housekeeping the model always has; listing them hides the tools that matter. */
const ALWAYS_PRESENT = new Set(["update_thread_title", "summarize_thread"]);

/**
 * The call's first transcript line: which tools the model was given and which visual channels
 * are off. A card that never appears is usually a channel that was off, and no tool trace can
 * show a call the model had no tool for.
 */
export function formatSpeakSessionTools(args: {
  toolNames: string[];
  modalities: { text: boolean; genUi: boolean; web: boolean };
}): string {
  const names = args.toolNames.filter((name) => !ALWAYS_PRESENT.has(name));
  const off = [
    !args.modalities.text && "text",
    !args.modalities.genUi && "GenUI",
    !args.modalities.web && "web preview",
  ].filter(Boolean);

  return `Tools: ${names.length ? names.join(", ") : "none"}${off.length ? ` · off: ${off.join(", ")}` : ""}`;
}
