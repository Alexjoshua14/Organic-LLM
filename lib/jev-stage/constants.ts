/** Tunable confidence floor for selecting a Jev action (research follow-up). */
export const JEV_STAGE_CONFIDENCE_FLOOR = 0.45;

/** Respond tool: max USD of input context for the selected model. */
export const JEV_STAGE_RESPOND_INPUT_BUDGET_USD = 0.2;

/** Respond tool: max USD of output. Cap hits are visible errors in the prototype. */
export const JEV_STAGE_RESPOND_OUTPUT_BUDGET_USD = 0.1;

/** Soft ceiling so a cheap model cannot flood the context window. */
export const JEV_STAGE_MAX_CONTEXT_TOKENS = 100_000;

export const JEV_STAGE_MAX_OUTPUT_TOKENS_HARD = 8_000;

export const JEV_STAGE_ROUTER_TIMEOUT_MS = 2_500;

/**
 * Splits a typed message into several requests before routing. Off until the eval supports it;
 * `runJevStageTurn` takes `splitRequests` so tests can turn it on.
 */
export const JEV_STAGE_SPLIT_ENABLED = false;

/** Provisional splitter model. `scripts/eval-jev-stage-router.ts --model=` compares others. */
export const JEV_STAGE_SPLIT_MODEL = "openai/gpt-6-luna";

/** A slower split falls back to the whole message. Provisional until the eval measures p95. */
export const JEV_STAGE_SPLIT_TIMEOUT_MS = 2_500;

/** Most requests one message can become. More than this falls back to the whole message. */
export const JEV_STAGE_MAX_REQUESTS = 6;

/** Keep a bounded insight history in the prototype snapshot. */
export const JEV_STAGE_MAX_TURN_INSIGHTS = 40;

/** Catalog id used when attributing the Jev routing hop in turn traces. */
export const JEV_GATEWAY_TRACE_MODEL = "typesafe-ai/jev";

/** Assistant reply hard cap (chars) before Stage conversation truncates with a visible note. */
export const JEV_STAGE_REPLY_CHAR_CAP = 8000;

/**
 * Unclipped answer a voice turn keeps for the spoken interface to narrate from. About 400 words:
 * more than eight spoken sentences, so the voice chooses what to say, and small enough to sit in
 * the Realtime history and on each stored insight.
 */
export const JEV_VOICE_ANSWER_CHAR_CAP = 2_400;

/**
 * AI SDK tool-loop limit for Respond and Orchestrate. The last step can still perform a
 * Stage action or specialist handoff when that completes the request.
 */
export const JEV_STAGE_MODEL_MAX_STEPS = 8;

/**
 * Turn execution steps after Jev routes: e.g. one direct tool + one Respond phrase hop.
 * Route itself is not counted here.
 */
export const JEV_STAGE_TURN_MAX_STEPS = 3;

/**
 * Cap for the compact digest a lookup direct tool hands to the Respond phrase hop.
 * Keeps the phrase call from re-spending a full memory/web payload in context.
 */
export const JEV_STAGE_PHRASE_CONTEXT_CHARS = 1_600;

/** Heartbeats confirm a quiet connection while a model or tool works. */
export const JEV_STAGE_HEARTBEAT_MS = 10_000;
export const JEV_STAGE_CLIENT_TIMEOUT_MS = 45_000;
export const JEV_STAGE_DESIGN_POLL_MS = 3_000;
export const JEV_STAGE_TURN_DEADLINE_MS = 260_000;
/** How often an interrupted turn's elapsed time updates while the client checks for it. */
export const JEV_STAGE_ELAPSED_TICK_MS = 1_000;
