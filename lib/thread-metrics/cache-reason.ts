/**
 * Why a reply did or didn't reuse the prompt cache, in one line. Compares a reply with the one
 * before it. "Measured" causes come from the saved prompt fingerprints; "inferred" ones from the
 * model, the clock and the record older replies carry.
 */

import type { PromptFingerprint } from "@/lib/thread-metrics/trace";

import { SYSTEM_BLOCK_CHARS, splitFingerprints } from "@/lib/thread-metrics/trace";

/**
 * How long a provider is assumed to keep an idle prompt. Anthropic documents five minutes for the
 * default cache; the others don't promise a figure, so the same one is assumed (COA-539).
 */
export const ASSUMED_CACHE_LIFETIME_MS = 5 * 60_000;
/** Providers don't cache prompts shorter than about this. */
export const MIN_CACHEABLE_TOKENS = 1_024;
/** Share of the reusable prompt that must come from cache to call it a hit. */
export const CACHE_HIT_SHARE = 0.8;

export type CacheStatus = "hit" | "partial" | "miss" | "not_reported";

export type CacheReasonCode =
  | "first_reply"
  | "prompt_too_short"
  | "model_switched"
  | "provider_switched"
  | "tools_changed"
  | "system_changed"
  | "effort_changed"
  | "history_trimmed"
  | "history_changed"
  | "gap_too_long"
  | "last_reply_reread"
  | "unexplained"
  | "not_recorded";

export type CacheReason = {
  code: CacheReasonCode;
  text: string;
  basis: "measured" | "inferred";
};

export type CacheTurn = {
  modelId: string | null;
  provider?: string;
  effort?: string;
  toolNames?: readonly string[];
  /** First message id in the packed window. */
  windowStartId?: string;
  systemTokens?: number;
  startedAtMs: number | null;
  endedAtMs: number | null;
  prompt?: PromptFingerprint;
  /** Input of the first and last model call. Unknown for a multi-call reply saved without a trace. */
  firstCallInput?: number;
  lastCallInput?: number;
  /** Cache reads of the first call, or of the whole reply when calls weren't recorded. */
  cacheRead?: number;
  /** What `cacheRead` is a share of. */
  cacheInput?: number;
};

export function formatGap(ms: number): string {
  const minutes = ms / 60_000;

  if (minutes < 1) return `${Math.round(ms / 1000)}s`;
  if (minutes < 60) return `${Math.round(minutes)} min`;
  if (minutes < 48 * 60) return `${(minutes / 60).toFixed(1)} h`;

  return `${Math.round(minutes / 1440)} days`;
}

function firstDifference(before: readonly string[], now: readonly string[]): number {
  return before.findIndex((value, i) => value !== now[i]);
}

function toolChange(
  before: CacheTurn,
  now: CacheTurn
): { text: string; basis: CacheReason["basis"] } | null {
  const measured = Boolean(before.prompt && now.prompt);
  const namesBefore = (measured ? before.prompt!.tools.names : before.toolNames) ?? [];
  const namesNow = (measured ? now.prompt!.tools.names : now.toolNames) ?? [];

  if (measured && before.prompt!.tools.hashes === now.prompt!.tools.hashes) return null;
  if (!measured && (!before.toolNames || !now.toolNames)) return null;
  const added = namesNow.filter((name) => !namesBefore.includes(name));
  const removed = namesBefore.filter((name) => !namesNow.includes(name));
  const basis = measured ? ("measured" as const) : ("inferred" as const);

  if (added.length > 0 || removed.length > 0) {
    const changes = [
      added.length > 0 ? `added ${added.join(", ")}` : null,
      removed.length > 0 ? `removed ${removed.join(", ")}` : null,
    ].filter(Boolean);

    return { text: `The tool list changed: ${changes.join("; ")}.`, basis };
  }
  if (!measured) return null;
  const hashesBefore = splitFingerprints(before.prompt!.tools.hashes);
  const hashesNow = splitFingerprints(now.prompt!.tools.hashes);
  const byName = new Map(namesBefore.map((name, i) => [name, hashesBefore[i]]));
  const edited = namesNow.filter((name, i) => byName.get(name) !== hashesNow[i]);

  return {
    text:
      edited.length > 0
        ? `The definition of ${edited.join(", ")} changed.`
        : "The tools were sent in a different order.",
    basis,
  };
}

function historyChange(before: PromptFingerprint, now: PromptFingerprint): CacheReason | null {
  const past = splitFingerprints(before.history.hashes);
  const current = splitFingerprints(now.history.hashes);
  const index = firstDifference(past, current);

  if (index === -1) return null;
  const start = past.indexOf(current[0] ?? "");

  if (start > 0) {
    return {
      code: "history_trimmed",
      text: `The oldest ${start} message${start === 1 ? "" : "s"} left the context window, so the conversation no longer started the same way.`,
      basis: "measured",
    };
  }

  return {
    code: "history_changed",
    text: `Message ${index + 1} of the ${past.length} already sent was rewritten or removed, so everything after it was read again.`,
    basis: "measured",
  };
}

/** Every cause that would stop `now` from reusing `before`'s prompt, most useful first. */
export function cacheBreakers(before: CacheTurn, now: CacheTurn): CacheReason[] {
  const reasons: CacheReason[] = [];
  const add = (code: CacheReasonCode, text: string, basis: CacheReason["basis"]) =>
    reasons.push({ code, text, basis });

  if (before.modelId && now.modelId && before.modelId !== now.modelId) {
    add(
      "model_switched",
      `The model changed from ${before.modelId} to ${now.modelId}; each model has its own cache.`,
      "measured"
    );
  } else if (before.provider && now.provider && before.provider !== now.provider) {
    add(
      "provider_switched",
      `The Gateway moved this thread from ${before.provider} to ${now.provider}; each provider has its own cache.`,
      "measured"
    );
  }

  const tools = toolChange(before, now);

  if (tools) add("tools_changed", tools.text, tools.basis);

  if (before.prompt && now.prompt) {
    const past = splitFingerprints(before.prompt.system.blocks);
    const current = splitFingerprints(now.prompt.system.blocks);
    const index = firstDifference(past, current);

    if (index !== -1 || past.length !== current.length) {
      const block = index === -1 ? past.length : index;
      const from = block * SYSTEM_BLOCK_CHARS;

      add(
        "system_changed",
        `The system prompt changed between characters ${from.toLocaleString("en-US")} and ${(from + SYSTEM_BLOCK_CHARS).toLocaleString("en-US")} of ${now.prompt.system.chars.toLocaleString("en-US")}, so everything after that was read again.`,
        "measured"
      );
    }
  }

  // Changing how hard Claude thinks invalidates its cached messages.
  if (
    before.effort &&
    now.effort &&
    before.effort !== now.effort &&
    now.modelId?.startsWith("anthropic/")
  ) {
    add(
      "effort_changed",
      `Effort changed from ${before.effort} to ${now.effort}, which clears Claude's cached messages.`,
      "inferred"
    );
  }

  if (before.prompt && now.prompt) {
    const history = historyChange(before.prompt, now.prompt);

    if (history) reasons.push(history);
  }

  const gap =
    before.endedAtMs != null && now.startedAtMs != null ? now.startedAtMs - before.endedAtMs : null;

  if (gap != null && gap > ASSUMED_CACHE_LIFETIME_MS) {
    add(
      "gap_too_long",
      `${formatGap(gap)} passed since the last reply; the cache is assumed to last about ${formatGap(ASSUMED_CACHE_LIFETIME_MS)}.`,
      "inferred"
    );
  }

  // Replies saved before fingerprints: these are hints, so they rank below the clock.
  if (!before.prompt || !now.prompt) {
    if (before.windowStartId && now.windowStartId && before.windowStartId !== now.windowStartId) {
      add(
        "history_trimmed",
        "The context window started at a different message, so the conversation no longer started the same way.",
        "inferred"
      );
    }
    if (
      before.systemTokens != null &&
      now.systemTokens != null &&
      before.systemTokens !== now.systemTokens
    ) {
      add(
        "system_changed",
        `The system prompt's size changed from about ${before.systemTokens.toLocaleString("en-US")} to ${now.systemTokens.toLocaleString("en-US")} tokens, so its text changed.`,
        "inferred"
      );
    }
  }

  return reasons;
}

export function explainCache(
  before: CacheTurn | null,
  now: CacheTurn
): { status: CacheStatus; reason: CacheReason | null; alsoChanged: CacheReason[] } {
  if (now.cacheRead == null || !now.cacheInput) {
    return {
      status: "not_reported",
      reason: {
        code: "not_recorded",
        text: "No cache figures were saved for this reply.",
        basis: "measured",
      },
      alsoChanged: [],
    };
  }
  const reusable =
    before?.lastCallInput != null && now.firstCallInput != null
      ? Math.min(before.lastCallInput, now.firstCallInput)
      : now.cacheInput;
  const share = reusable > 0 ? now.cacheRead / reusable : 0;
  const status: CacheStatus =
    now.cacheRead <= 0 ? "miss" : share >= CACHE_HIT_SHARE ? "hit" : "partial";

  if (status === "hit") return { status, reason: null, alsoChanged: [] };
  if (!before) {
    return {
      status,
      reason: {
        code: "first_reply",
        text: "First reply in the thread, so there was no earlier prompt to reuse.",
        basis: "measured",
      },
      alsoChanged: [],
    };
  }
  if (now.cacheInput < MIN_CACHEABLE_TOKENS) {
    return {
      status,
      reason: {
        code: "prompt_too_short",
        text: `The prompt was under ${MIN_CACHEABLE_TOKENS.toLocaleString("en-US")} tokens, too short for providers to cache.`,
        basis: "inferred",
      },
      alsoChanged: [],
    };
  }
  const breakers = cacheBreakers(before, now);

  // The whole prompt behind the last question came from cache, so it was neither cold nor changed.
  // Only that reply's own tool steps were read fresh.
  if (
    before.firstCallInput != null &&
    before.lastCallInput != null &&
    before.lastCallInput > before.firstCallInput &&
    now.cacheRead >= CACHE_HIT_SHARE * Math.min(before.firstCallInput, now.cacheInput) &&
    !breakers.some((reason) => reason.basis === "measured")
  ) {
    const reread = before.lastCallInput - before.firstCallInput;

    return {
      status,
      reason: {
        code: "last_reply_reread",
        text: `The prompt behind the last question was reused; the last reply's own tool steps (about ${reread.toLocaleString("en-US")} tokens) were not, because they followed notes we send for one turn only.`,
        basis: "inferred",
      },
      alsoChanged: [],
    };
  }
  const [first, ...rest] = breakers;

  if (first) return { status, reason: first, alsoChanged: rest };
  const proven = Boolean(before.prompt && now.prompt);

  return {
    status,
    reason: proven
      ? {
          code: "unexplained",
          text: "Nothing we send changed and the last reply was recent, so the provider simply didn't reuse the cache.",
          basis: "measured",
        }
      : {
          code: "unexplained",
          text: "This reply was saved before prompts were fingerprinted, and nothing in its record explains the miss.",
          basis: "inferred",
        },
    alsoChanged: [],
  };
}
