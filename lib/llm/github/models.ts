import type { GithubDistiller } from "@/lib/github/policy";

import { models } from "@/lib/schemas/chat-models";

/**
 * Cheap zero-data-retention gateway models used to distill repository text.
 * `kimi` is Kimi K2.6: same price as K2.7 Code, which left the AI Gateway.
 * `terra` is the catalog alias, currently pinned to GPT-6 Sol.
 */
export const GITHUB_DISTILLER_MODEL_IDS: Record<GithubDistiller, string> = {
  luna: models.openai.luna.id,
  terra: models.openai.terra.id,
  haiku: models.anthropic.haiku.id,
  kimi: models.moonshotai.kimi_2_6.id,
};

export const GITHUB_JEV_MODEL_ID = "typesafe-ai/jev";
