#!/usr/bin/env -S bun --no-env-file
/**
 * Pure helpers for the organic-compact skill: trigger detection (including false positives)
 * and multi-thread recovery pointer paths under .handover/organic-compact/.
 *
 * Usage:
 *   bun run scripts/organic-compact.ts --check "New thing."
 *   bun run scripts/organic-compact.ts --path --key thread-abc
 */
import { join } from "node:path";

export type OrganicCompactTriggerKind =
  | "slash"
  | "dollar"
  | "new-thing"
  | "different-thought";

export type OrganicCompactTriggerResult =
  | { triggered: true; kind: OrganicCompactTriggerKind; focus: string }
  | { triggered: false; reason: string };

export type OrganicCompactHost = "claude-code" | "codex" | "cursor" | "antigravity" | "unknown";

export type NativeCompactGuidance = {
  host: OrganicCompactHost;
  supported: boolean;
  command: string | null;
  howToFinish: string;
};

const STANDALONE_TRIGGERS: Record<string, OrganicCompactTriggerKind> = {
  "New thing.": "new-thing",
  "Different thought here.": "different-thought",
};

const RECOVERY_DIR = ".handover/organic-compact";

/** Strip paired quotes/backticks that wrap the entire message. */
function unwrapAllOuterQuotes(text: string): string | null {
  const t = text.trim();
  if (t.length < 2) return null;
  const pairs: Array<[string, string]> = [
    ['"', '"'],
    ["'", "'"],
    ["`", "`"],
    ["“", "”"],
    ["‘", "’"],
  ];
  for (const [open, close] of pairs) {
    if (t.startsWith(open) && t.endsWith(close) && t.length >= open.length + close.length + 1) {
      return t.slice(open.length, -close.length).trim();
    }
  }
  return null;
}

function isEntirelyQuotedOrFenced(text: string): boolean {
  const trimmed = text.trim();
  if (/^```[\s\S]*```$/.test(trimmed)) return true;
  if (/^`[^`]*`$/.test(trimmed)) return true;
  if (unwrapAllOuterQuotes(trimmed) !== null) return true;
  // Whole message is a markdown blockquote paste.
  if (trimmed.split(/\r?\n/).every((line) => line.trim() === "" || /^\s*>/.test(line))) {
    return true;
  }
  return false;
}

function leadingCommand(
  text: string,
  command: "/organic-compact" | "$organic-compact"
): { focus: string } | null {
  const trimmed = text.trim();
  if (trimmed === command) return { focus: "" };
  const prefix = `${command} `;
  if (trimmed.startsWith(prefix)) {
    return { focus: trimmed.slice(prefix.length).trim() };
  }
  // Allow a single newline after the command before focus text.
  const multiline = new RegExp(
    `^${command.replace("$", "\\$")}(?:\\r?\\n|\\s+)([\\s\\S]+)$`
  );
  const m = multiline.exec(trimmed);
  if (m) return { focus: m[1].trim() };
  return null;
}

/**
 * Detect whether a user turn is an organic-compact request.
 * Standalone phrase triggers must be the entire message. Slash/$ forms must lead.
 * Quoted, fenced, or blockquoted pastes are ignored even when they contain the phrases.
 */
export function detectOrganicCompactTrigger(userText: string): OrganicCompactTriggerResult {
  const text = userText.replace(/^\uFEFF/, "");
  if (!text.trim()) {
    return { triggered: false, reason: "empty" };
  }

  if (isEntirelyQuotedOrFenced(text)) {
    return { triggered: false, reason: "quoted-or-pasted" };
  }

  const slash = leadingCommand(text, "/organic-compact");
  if (slash) {
    return { triggered: true, kind: "slash", focus: slash.focus };
  }

  const dollar = leadingCommand(text, "$organic-compact");
  if (dollar) {
    return { triggered: true, kind: "dollar", focus: dollar.focus };
  }

  const standalone = STANDALONE_TRIGGERS[text.trim()];
  if (standalone) {
    return { triggered: true, kind: standalone, focus: "" };
  }

  // Mid-message mentions / pasted instruction blocks are not triggers.
  if (
    text.includes("/organic-compact") ||
    text.includes("$organic-compact") ||
    text.includes("New thing.") ||
    text.includes("Different thought here.")
  ) {
    return { triggered: false, reason: "embedded-or-pasted" };
  }

  return { triggered: false, reason: "no-match" };
}

/** Keep recovery filenames portable and collision-safe across threads. */
export function sanitizeIsolationKey(raw: string): string {
  const cleaned = raw
    .trim()
    // Drop path traversal segments before character filtering.
    .replace(/\.\./g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 120);
  return cleaned || "local-unknown";
}

export function recoveryPointerPath(repoRoot: string, isolationKey: string): string {
  return join(repoRoot, RECOVERY_DIR, `${sanitizeIsolationKey(isolationKey)}.md`);
}

export function recoveryDir(repoRoot: string): string {
  return join(repoRoot, RECOVERY_DIR);
}

/** Sections a handoff must cover (order matters for scanners). */
export const HANDOFF_SECTION_HEADINGS = [
  "Agent identity",
  "Links",
  "Decisions and approval boundaries",
  "Live / unfinished work",
  "Next action",
] as const;

export function handoffOmitsForbiddenContent(body: string): boolean {
  const lower = body.toLowerCase();
  const forbidden = [
    "api_key",
    "apikey",
    "secret=",
    "password=",
    "authorization: bearer",
    "begin private key",
    ".env",
  ];
  return !forbidden.some((f) => lower.includes(f));
}

/**
 * Documented native finish commands. Agents prepare the handoff first; they do not fake a tool.
 * Sources checked 2026-12-13 against vendor docs linked from the skill.
 */
export function nativeCompactGuidance(host: OrganicCompactHost): NativeCompactGuidance {
  switch (host) {
    case "claude-code":
      return {
        host,
        supported: true,
        command: "/compact",
        howToFinish:
          "Run /compact with focus instructions that keep identity, links, decisions/approvals, live work, and next action.",
      };
    case "codex":
      return {
        host,
        supported: true,
        command: "/compact",
        howToFinish:
          "Run /compact after the handoff is written; restate focus in the next turn if needed.",
      };
    case "cursor":
      return {
        host,
        supported: true,
        command: "/summarize",
        howToFinish:
          "Run /summarize (alias /compress) between turns after the handoff is visible.",
      };
    case "antigravity":
      return {
        host,
        supported: true,
        command: "/compact",
        howToFinish:
          "Run a leading /compact with focus text; mid-sentence /compact is ignored by Antigravity.",
      };
    default:
      return {
        host: "unknown",
        supported: false,
        command: null,
        howToFinish:
          "No documented native compact command for this host. Keep the durable handoff and recovery pointer; finish with the host's real compact/summarize command when available — do not fake a tool.",
      };
  }
}

function printCli(argv: string[]): void {
  if (argv.includes("--check")) {
    const idx = argv.indexOf("--check");
    const sample = argv[idx + 1] ?? "";
    console.log(JSON.stringify(detectOrganicCompactTrigger(sample), null, 2));
    return;
  }
  if (argv.includes("--path")) {
    const keyIdx = argv.indexOf("--key");
    const key = argv[keyIdx + 1] ?? "local-unknown";
    console.log(recoveryPointerPath(process.cwd(), key));
    return;
  }
  console.log(`organic-compact helpers
  --check "<user text>"   Detect whether the text is a compact trigger
  --path --key <id>       Print the recovery pointer path for an isolation key`);
}

if (import.meta.main) {
  printCli(process.argv.slice(2));
}
