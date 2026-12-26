/**
 * What one reply's model calls did, saved on the reply inside its context record
 * (`ContextBudgetLastTurn.trace`) and read back by the admin thread export. Numbers, ids and
 * one-way fingerprints only; never prompt, memory or tool text. Client-safe: types and readers.
 */

/** Length of one fingerprint. Each list of fingerprints is stored as one joined string. */
export const FINGERPRINT_LENGTH = 8;

/** The system prompt is fingerprinted in blocks, so a change can be placed, not just detected. */
export const SYSTEM_BLOCK_CHARS = 1_000;

/** Bounds a reply's record. A cached prefix starts at the oldest message, so the oldest are kept. */
export const HISTORY_FINGERPRINT_CAP = 400;

export type PromptFingerprint = {
  system: { chars: number; blocks: string };
  /** Names (app constants or connector tool names) and definitions, in the order sent. */
  tools: { names: string[]; hashes: string };
  /** The conversation as sent, without the per-turn runtime state that follows it. */
  history: { count: number; hashes: string };
};

export type TurnTraceStep = {
  inputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  costUsd?: number;
  /** The provider the Gateway sent this call to. */
  provider?: string;
  finishReason?: string;
  stepMs?: number;
  responseMs?: number;
  firstOutputMs?: number;
  tools: { id: string; name: string; ms?: number }[];
};

export type TurnTrace = {
  v: 1;
  startedAt: string;
  effort?: string;
  steps: TurnTraceStep[];
  /** Absent when the prompt could not be fingerprinted; the export then infers causes. */
  prompt?: PromptFingerprint;
};

export function splitFingerprints(joined: string): string[] {
  const out: string[] = [];

  for (let i = 0; i < joined.length; i += FINGERPRINT_LENGTH) {
    out.push(joined.slice(i, i + FINGERPRINT_LENGTH));
  }

  return out;
}
