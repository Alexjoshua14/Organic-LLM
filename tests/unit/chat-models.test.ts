import { describe, expect, test } from "bun:test";

import { listedContextWindowTokens } from "@/lib/chat/context-budget";
import { REASONING_IDS_ZDR } from "@/lib/llm/auto-model-router";
import {
  SUBAGENT_MODEL_TIERS,
  getSubagentTierModel,
} from "@/lib/llm/subagents/orchestrator/cost-policy";
import { listDispatchableModels } from "@/lib/llm/subagents/orchestrator/dispatch-selection";
import { TITLE_PIPELINE_SHORT_TITLE_MODEL } from "@/lib/llm/title-models";
import { listedModelCost } from "@/lib/rate-limit/llm-cost";

import {
  AUTO_CHAT_MODEL_ID,
  AUTO_RESOLVED_SONNET_MODEL_ID,
  CHAT_MODEL_ALIASES,
  ChatModelCatalog,
  ChatModels,
  DEFAULT_CHAT_MODEL,
  MODEL_ALIASES,
  models,
  chatModelByAlias,
  chatModelById,
  providerModelSlug,
  requireChatModel,
  type ChatModel,
  type ModelAlias,
  type ModelProvider,
} from "@/lib/schemas/chat";

function everyModelsLeaf(): Array<{ alias: ModelAlias; row: ChatModel }> {
  const leaves: Array<{ alias: ModelAlias; row: ChatModel }> = [];

  for (const [provider, families] of Object.entries(MODEL_ALIASES) as [
    ModelProvider,
    readonly string[],
  ][]) {
    for (const family of families) {
      const alias = `${provider}.${family}` as ModelAlias;
      const row = (models[provider] as Record<string, ChatModel>)[family]!;
      leaves.push({ alias, row });
    }
  }

  return leaves;
}

describe("ChatModel catalog aliases", () => {
  test("every catalog row has a unique alias covering MODEL_ALIASES", () => {
    const seen = new Map<string, number>();

    for (const row of ChatModelCatalog) {
      expect(row.alias).toBeDefined();
      seen.set(row.alias!, (seen.get(row.alias!) ?? 0) + 1);
    }

    for (const alias of CHAT_MODEL_ALIASES) {
      expect(seen.get(alias)).toBe(1);
      expect(chatModelByAlias(alias).alias).toBe(alias);
    }

    expect(seen.size).toBe(CHAT_MODEL_ALIASES.length);
    expect(ChatModelCatalog).toHaveLength(CHAT_MODEL_ALIASES.length);
  });

  test("models.provider.family leaves match catalog rows", () => {
    const leaves = everyModelsLeaf();

    expect(leaves).toHaveLength(CHAT_MODEL_ALIASES.length);

    for (const { alias, row } of leaves) {
      expect(row.alias).toBe(alias);
      expect(chatModelByAlias(alias)).toEqual(row);
      // Multiple aliases may share a gateway id (e.g. terra → sol after GPT-6).
      expect(chatModelById(row.id)?.id).toBe(row.id);
    }
  });

  test("openai.terra is GPT-6.1 Terra, its own picker row", () => {
    expect(models.openai.terra.id).toBe("openai/gpt-6.1-terra");
    expect(models.openai.terra.id).not.toBe(models.openai.sol.id);
    expect(ChatModels.some((model) => model.alias === "openai.terra")).toBe(true);
  });

  test("picker excludes picker: false rows and starts with Auto", () => {
    expect(ChatModels[0]?.id).toBe(AUTO_CHAT_MODEL_ID);

    const pickerAliases = new Set(
      ChatModels.map((model) => model.alias).filter((alias): alias is ModelAlias => Boolean(alias))
    );
    const internal = ChatModelCatalog.filter((model) => model.picker === false);

    expect(internal.length).toBeGreaterThan(0);

    for (const row of internal) {
      expect(pickerAliases.has(row.alias!)).toBe(false);
      expect(requireChatModel(row.id).id).toBe(row.id);
    }
  });

  test("Opus without a ZDR route stays out of paths that promise one", () => {
    expect(models.anthropic.opus.supportsZeroDataRetention).toBe(false);
    expect(models.anthropic.opus_5_5.supportsZeroDataRetention).toBe(true);

    for (const id of REASONING_IDS_ZDR) {
      expect(chatModelById(id)?.supportsZeroDataRetention).toBe(true);
    }
    for (const tier of SUBAGENT_MODEL_TIERS) {
      expect(getSubagentTierModel(tier).supportsZeroDataRetention).toBe(true);
    }
    expect(chatModelById(String(TITLE_PIPELINE_SHORT_TITLE_MODEL))?.supportsZeroDataRetention).toBe(
      true
    );
  });

  test("new picker models are dispatchable only on compatible retention settings", () => {
    const unrestricted = listDispatchableModels(false);
    const zeroRetention = listDispatchableModels(true);

    for (const model of [
      models.google.helium,
      models.deepseek.flash_1214,
      models.moonshotai.kimiFlash,
    ]) {
      expect(ChatModels).toContain(model);
      expect(unrestricted).toContain(model);
    }
    expect(zeroRetention).toContain(models.google.helium);
    expect(zeroRetention).toContain(models.deepseek.flash_1214);
    expect(zeroRetention).not.toContain(models.moonshotai.kimiFlash);
    expect(zeroRetention).toContain(models.moonshotai.kimi);
  });

  test("every chat model has a listed cost and context window", () => {
    for (const model of ChatModelCatalog) {
      expect(listedModelCost(model.id)).toBeDefined();
      expect(listedContextWindowTokens(model.id)).toBeGreaterThan(0);
    }
  });

  test.each([
    ["openai/gpt-6.3-astra", 8, 40, 0.4, 1_050_000],
    ["anthropic/claude-opus-5.6", 4, 20, 0.2, 1_000_000],
    ["anthropic/claude-sonnet-5.6", 2, 10, 0.1, 1_000_000],
    ["google/gemini-4-neon", 3, 15, 0.15, 1_048_576],
    ["google/gemini-helium", 1.5, 7.5, 0.075, 1_048_576],
    ["moonshotai/kimi-k3.2-flash", 0.3, 1.2, 0.006, 1_048_576],
    ["deepseek/deepseek-v4.1-flash-1214", 0.25, 1, 0.005, 1_048_576],
  ])("%s has its Gateway price and window", (id, input, output, cached, context) => {
    expect(chatModelById(id)).toBeDefined();
    expect(listedModelCost(id)).toMatchObject({
      inputPerMillion: input,
      outputPerMillion: output,
      cachedInputPerMillion: cached,
    });
    expect(listedContextWindowTokens(id)).toBe(context);
  });

  test("DEFAULT_CHAT_MODEL and Auto-resolved Sonnet track models aliases", () => {
    expect(DEFAULT_CHAT_MODEL).toEqual(models.openai.flagship);
    expect(AUTO_RESOLVED_SONNET_MODEL_ID).toBe(models.anthropic.sonnet.id);
  });

  test("providerModelSlug strips the gateway prefix", () => {
    expect(providerModelSlug("openai/example-model")).toBe("example-model");
    expect(providerModelSlug("example-model")).toBe("example-model");
  });
});
