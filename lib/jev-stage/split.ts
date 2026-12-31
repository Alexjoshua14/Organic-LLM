import { JEV_STAGE_MAX_REQUESTS, JEV_STAGE_SPLIT_TIMEOUT_MS } from "./constants";

/**
 * Divides one typed message into the requests it contains. A small model proposes quotes; code
 * decides whether to trust them. Every doubt resolves to the whole message, which is how a turn
 * behaves without splitting.
 *
 * No `server-only` and no runtime imports beyond constants, so tests and the eval can load it.
 * The model call lives in `split-model.ts`.
 */

/** Half-open UTF-16 offsets into the original message: `message.slice(start, end)`. */
export type RequestSpan = { start: number; end: number };

/** `text` is always cut from the original message, never taken from the model. */
export type StageRequest = RequestSpan & { id: string; text: string };

export type SplitUsage = { inputTokens: number; outputTokens: number };

export type SplitGenerate = (args: {
  message: string;
  maxRequests: number;
  abortSignal: AbortSignal;
}) => Promise<{
  /** What the model says the requests are, as verbatim quotes in message order. Untrusted. */
  quotes: unknown;
  model: string;
  usage?: SplitUsage;
  costUsd?: number;
}>;

export type JevStageSplit = {
  /** Never empty. One entry covering the whole message unless `source` is "split". */
  requests: StageRequest[];
  source: "skipped" | "split" | "fallback";
  /** Why the whole message was kept; null for a trusted answer. */
  reason: string | null;
  ms: number;
  model: string | null;
  usage: SplitUsage;
  costUsd: number;
};

/**
 * True when the message is certainly one request, so the model call can be skipped.
 *
 * To write (COA-1078). Match whole messages, not length or punctuation: a wrong skip silently
 * drops a request, while a missed skip only costs one cheap call. Until then nothing is skipped.
 */
export function shouldSkipSplit(_message: string): boolean {
  return false;
}

/**
 * Turns the model's quotes into spans of the original message, or null when they can't be
 * trusted. This is the safety boundary: text the user wrote must never vanish unnoticed.
 *
 * To write (COA-1078). The contract is `tests/unit/jev-stage-split.test.ts`: reject quotes that
 * are invented, reworded, blank, reordered or overlapping, more than `maxRequests`, and any
 * leftover text that isn't an allowed separator. Until then every split is rejected.
 */
export function resolveRequestSpans(
  _message: string,
  _quotes: readonly string[],
  _maxRequests: number = JEV_STAGE_MAX_REQUESTS
): RequestSpan[] | null {
  return null;
}

function toRequest(message: string, span: RequestSpan): StageRequest {
  return { ...span, id: crypto.randomUUID(), text: message.slice(span.start, span.end) };
}

/** Rejects when the signal fires, so a model call that ignores its signal can't hold the turn. */
function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(new Error("split timed out")), { once: true });
  });
}

/** Never throws. The caller always gets at least one request to run. */
export async function splitJevStageMessage(args: {
  message: string;
  generate: SplitGenerate;
  timeoutMs?: number;
  maxRequests?: number;
}): Promise<JevStageSplit> {
  const { message } = args;
  const maxRequests = args.maxRequests ?? JEV_STAGE_MAX_REQUESTS;
  const started = performance.now();
  let model: string | null = null;
  let usage: SplitUsage = { inputTokens: 0, outputTokens: 0 };
  let costUsd = 0;
  const finish = (
    source: JevStageSplit["source"],
    reason: string | null,
    spans: RequestSpan[] = [{ start: 0, end: message.length }]
  ): JevStageSplit => ({
    requests: spans.map((span) => toRequest(message, span)),
    source,
    reason: reason?.slice(0, 300) ?? null,
    ms: Math.round(performance.now() - started),
    model,
    usage,
    costUsd,
  });

  if (shouldSkipSplit(message)) return finish("skipped", "Known single request");

  try {
    const signal = AbortSignal.timeout(args.timeoutMs ?? JEV_STAGE_SPLIT_TIMEOUT_MS);
    const result = await Promise.race([
      args.generate({ message, maxRequests, abortSignal: signal }),
      rejectOnAbort(signal),
    ]);

    // A rejected split was still paid for, so record its usage before judging it.
    model = result.model;
    usage = result.usage ?? usage;
    costUsd = result.costUsd ?? 0;
    const { quotes } = result;

    if (
      !Array.isArray(quotes) ||
      !quotes.every((quote): quote is string => typeof quote === "string")
    ) {
      return finish("fallback", "The splitter returned an unexpected shape");
    }
    const spans = resolveRequestSpans(message, quotes, maxRequests);

    if (!spans?.length) {
      return finish("fallback", "The splitter's quotes didn't match the message");
    }

    // One request is the whole message, so nothing at its edges can be trimmed away.
    return spans.length === 1 ? finish("split", null) : finish("split", null, spans);
  } catch (error) {
    return finish("fallback", error instanceof Error ? error.message : String(error));
  }
}
