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
