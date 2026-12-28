/**
 * The orchestrator's per-dispatch choices of model, effort and tools. Each is validated here and
 * refused with a reason when it can't be honoured exactly; nothing is swapped, clamped or widened.
 */
import type { ChatModel } from "@/lib/schemas/chat-models";

import {
  getEffortCapabilityForModel,
  isEffortHonored,
  type ChatEffortLevel,
} from "@/lib/schemas/chat-effort";
import { ChatModelCatalog } from "@/lib/schemas/chat-models";

type Refusal = { ok: false; error: string };

/** Vendor words that don't identify a model on their own. */
const VENDOR_WORDS = new Set(["gpt", "gemini", "claude", "openai", "google", "anthropic"]);
const VERSION_WORD = /^v?\d/;

/** Always attached to an assignment: it reads only that assignment's own context. */
export const CONTEXT_READER_TOOL_NAME = "read_context_item";

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9.]+/)
    .filter(Boolean);
}

const isPublic = (model: ChatModel) => model.picker !== false && !model.adminOnly;

/** Models a dispatch may name this turn. */
export function listDispatchableModels(zeroDataRetention: boolean): ChatModel[] {
  return ChatModelCatalog.filter(
    (model) => isPublic(model) && (!zeroDataRetention || model.supportsZeroDataRetention === true)
  );
}

/**
 * A catalog id, alias or name, or the words of one name ("Neon 4"). Every word given must be in
 * the name, so a version that isn't in the catalog never resolves to a neighbouring one.
 */
export function resolveDispatchModel(
  requested: string,
  zeroDataRetention: boolean
): { ok: true; model: ChatModel } | Refusal {
  const wanted = requested.trim().toLowerCase();
  const available = () =>
    listDispatchableModels(zeroDataRetention)
      .map((model) => `${model.id} (${model.name})`)
      .join(", ");
  let matches = ChatModelCatalog.filter((model) =>
    [model.id, model.alias, model.name].some((value) => value?.toLowerCase() === wanted)
  );

  if (matches.length === 0) {
    const asked = words(wanted);

    if (asked.some((word) => !VENDOR_WORDS.has(word) && !VERSION_WORD.test(word))) {
      matches = ChatModelCatalog.filter((model) => {
        const name = new Set(words(model.name));

        return asked.every((word) => name.has(word));
      });
    }
  }

  if (matches.length === 0) {
    return {
      ok: false,
      error: `No model "${requested}" is available, and nothing was substituted. Tell the user, or use one of: ${available()}.`,
    };
  }
  const usable = matches.filter(isPublic);

  if (usable.length === 0) {
    return { ok: false, error: `${matches[0]!.name} isn't available to subagents.` };
  }
  if (usable.length > 1) {
    return {
      ok: false,
      error: `"${requested}" matches more than one model: ${usable.map((model) => model.id).join(", ")}. Pass the exact id.`,
    };
  }
  const model = usable[0]!;

  if (zeroDataRetention && model.supportsZeroDataRetention !== true) {
    return {
      ok: false,
      error: `${model.name} doesn't support the zero data retention this turn requires, and nothing was substituted.`,
    };
  }

  return { ok: true, model };
}

export function resolveDispatchEffort(
  modelId: string,
  effort: ChatEffortLevel | undefined
): { ok: true; effort: ChatEffortLevel } | Refusal {
  if (!effort || effort === "auto") return { ok: true, effort: "auto" };
  if (isEffortHonored(modelId, effort)) return { ok: true, effort };
  const supported = getEffortCapabilityForModel(modelId).levels.filter((level) =>
    isEffortHonored(modelId, level)
  );

  return {
    ok: false,
    error: supported.length
      ? `${modelId} doesn't support effort "${effort}". Supported: ${supported.join(", ")}, or omit effort.`
      : `${modelId} has no effort control. Omit effort.`,
  };
}

/** Refuses a name the subagent doesn't already have; an allowlist can only narrow. */
export function checkToolAllowlist(
  agentName: string,
  requested: ReadonlyArray<string>,
  available: ReadonlyArray<string>
): { ok: true } | Refusal {
  const unknown = requested.filter(
    (name) => name !== CONTEXT_READER_TOOL_NAME && !available.includes(name)
  );

  return unknown.length === 0
    ? { ok: true }
    : {
        ok: false,
        error: `${agentName} doesn't have ${unknown.join(", ")}. An allowlist can only narrow their tools: ${available.join(", ") || "none"}.`,
      };
}
