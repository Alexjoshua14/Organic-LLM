import { describe, expect, test } from "bun:test";

import {
  PLATFORM_CONTEXT_SOURCES,
  PLATFORM_MODEL_ROUTES,
  PLATFORM_SAFETY_FACTS,
  PLATFORM_TASKS,
  PLATFORM_TOOLS,
  PLATFORM_VIEWS,
  findPlatformTask,
  groupByCategory,
  listPlatformModels,
  matchesPlatformQuery,
  parsePlatformView,
  resolvePlatformOpenHref,
} from "@/lib/sandbox/platform-catalog";
import { listedContextWindowTokens } from "@/lib/chat/context-budget";
import { GITHUB_DISTILLER_MODEL_IDS } from "@/lib/llm/github/models";
import {
  AUTO_PICKER_GATEWAY_MODEL_ID,
  type AutoModelDomainShift,
  type AutoModelRouteInput,
  selectAutoRouteModelSync,
  tierToGatewayModelId,
} from "@/lib/llm/auto-model-router";
import { getSubagentTierModel } from "@/lib/llm/subagents/orchestrator/cost-policy";
import { JEV_GATEWAY_MODEL_ID } from "@/lib/llm/subagents/orchestrator/router-zdr";
import {
  BROWSER_TAB_TITLE_MODEL,
  TITLE_PIPELINE_SHORT_TITLE_MODEL,
  TITLE_PIPELINE_SUMMARIZER_MODEL,
} from "@/lib/llm/title-models";
import { listedModelCost } from "@/lib/rate-limit/llm-cost";
import { RABBIT_HOLE_MEMORY_CONTEXT_MODEL } from "@/lib/rabbit-holes/memory-context-models";
import { RABBIT_HOLE_NODE_SUMMARY_MODEL } from "@/lib/rabbit-holes/graph-context-models";
import { AUTO_CHAT_MODEL, ChatModelCatalog, DEFAULT_CHAT_MODEL, models } from "@/lib/schemas/chat";

describe("platform explorer catalog", () => {
  test("parsePlatformView falls back to tasks", () => {
    expect(parsePlatformView(null)).toBe("tasks");
    expect(parsePlatformView("lab")).toBe("lab");
    expect(parsePlatformView("nope")).toBe("tasks");
  });

  test("every view has a stable id in PLATFORM_VIEWS", () => {
    expect([...PLATFORM_VIEWS]).toEqual(["tasks", "models", "tools", "context", "safety", "lab"]);
  });

  test("tasks expose real open actions without invented metrics copy", () => {
    expect(PLATFORM_TASKS.length).toBeGreaterThan(0);
    for (const task of PLATFORM_TASKS) {
      expect(task.id).toBeTruthy();
      expect(task.title).toBeTruthy();
      expect(task.open).toBeTruthy();
      const blob = `${task.title} ${task.summary}`.toLowerCase();
      expect(blob.includes("revolutionary")).toBe(false);
      expect(blob.includes("launch")).toBe(false);
    }
  });

  test("draft opens use the existing draft query helper path", () => {
    const draftTask = PLATFORM_TASKS.find((task) => task.open.kind === "draft");
    expect(draftTask).toBeTruthy();
    if (!draftTask || draftTask.open.kind !== "draft") return;
    const href = resolvePlatformOpenHref(draftTask.open);
    expect(href).toContain("draft=");
    expect(href?.startsWith(draftTask.open.href)).toBe(true);
  });

  test("lab open action stays on-platform", () => {
    const labTask = findPlatformTask("pipeline-lab");
    expect(labTask?.open.kind).toBe("lab");
    expect(resolvePlatformOpenHref(labTask!.open)).toBeNull();
  });

  test("models list Auto plus the full catalog, with only listed facts", () => {
    const rows = listPlatformModels();
    expect(rows.length).toBe(ChatModelCatalog.length + 1);
    expect(rows[0]?.id).toBe(AUTO_CHAT_MODEL.id);
    expect(rows.some((row) => row.id === models.typesafe.jev.id)).toBe(true);
    for (const row of rows) {
      expect(row).not.toHaveProperty("alias");
      expect(row.contextTokens).toBe(
        row.id === AUTO_CHAT_MODEL.id ? undefined : listedContextWindowTokens(row.id)
      );
      expect(row.inputPerMillion).toBe(listedModelCost(row.id)?.inputPerMillion);
    }
    // Unlisted ids never fall back to a provider default or the default price.
    expect(listedContextWindowTokens("example/unlisted")).toBeUndefined();
    expect(listedModelCost("example/unlisted")).toBeUndefined();
  });

  test("model routes match the code that calls each model", async () => {
    const route = (id: string) => PLATFORM_MODEL_ROUTES.find((r) => r.id === id)?.modelIds ?? [];
    const auto = (domain: AutoModelDomainShift, extra: Partial<AutoModelRouteInput> = {}) =>
      selectAutoRouteModelSync({ text: "x", domainOverride: domain, ...extra }).routedModelId;

    expect(route("auto-default")).toEqual([auto("none", { text: "" })]);
    expect(route("auto-quick")).toEqual([
      auto("trivial"),
      auto("trivial", { experience: "delphi" }),
    ]);
    expect(route("auto-code")).toEqual([auto("coding")]);
    expect(route("auto-architecture")).toEqual([
      auto("architecture"),
      auto("architecture", { activityState: "thinking", text: "x".repeat(420) }),
    ]);
    expect(route("auto-math")).toEqual([auto("math_science")]);
    expect(route("auto-research")).toEqual([auto("research")]);
    expect(route("auto-creative")).toEqual([
      auto("creative"),
      auto("creative", { activityState: "reviewing" }),
    ]);
    expect(route("auto-delphi")).toEqual([
      tierToGatewayModelId("reflex", true),
      tierToGatewayModelId("reasoning", true),
    ]);
    expect(route("auto-delphi-standard")).toEqual([
      tierToGatewayModelId("reflex", false),
      tierToGatewayModelId("reasoning", false),
    ]);
    expect(route("auto-picker")).toEqual([AUTO_PICKER_GATEWAY_MODEL_ID]);
    expect(route("auto-gate")).toEqual([JEV_GATEWAY_MODEL_ID]);
    expect(route("default-pick")).toEqual([DEFAULT_CHAT_MODEL.id]);
    expect(route("subagent-workers")).toEqual(
      (["micro", "economy", "standard", "frontier"] as const).map(
        (tier) => getSubagentTierModel(tier).id
      )
    );
    expect(route("thread-titles")).toEqual([
      TITLE_PIPELINE_SUMMARIZER_MODEL,
      TITLE_PIPELINE_SHORT_TITLE_MODEL,
    ]);
    expect(route("tab-titles")).toEqual([BROWSER_TAB_TITLE_MODEL]);
    expect(route("rabbit-hole-context")).toEqual(
      [RABBIT_HOLE_NODE_SUMMARY_MODEL, RABBIT_HOLE_MEMORY_CONTEXT_MODEL].filter(
        (id, i, all) => all.indexOf(id) === i
      )
    );
    expect(route("github-distillers")).toEqual(Object.values(GITHUB_DISTILLER_MODEL_IDS));

    // Call sites without an exported constant: the source must still name the model.
    const sourced: [string, string, string][] = [
      ["chat-state", "lib/llm/chat-helpers.ts", "models.google.flash.id"],
      ["web-search", "lib/llm/llm-tool-kit.ts", "models.google.flash.id"],
      ["rabbit-hole-articles", "lib/llm/rabbit-hole/generation.ts", "models.openai.sol.id"],
      ["rabbit-hole-branches", "lib/llm/rabbit-hole/generation.ts", "models.openai.luna.id"],
      ["memory-queries", "lib/memory/query-planner.ts", "models.openai.luna.id"],
      ["aion-presence", "lib/api/aion-event-handler.ts", "models.openai.oss20b"],
      ["speech-replies", "app/api/ai/speech/route.ts", "models.openai.gpt4oMini"],
    ];

    for (const [id, path, needle] of sourced) {
      expect(route(id).length).toBe(1);
      expect(await Bun.file(path).text()).toContain(needle);
    }
    expect(route("memory-queries")).toEqual([models.openai.luna.id]);

    const routeIds = new Set(PLATFORM_MODEL_ROUTES.map((r) => r.id));
    expect(routeIds.size).toBe(PLATFORM_MODEL_ROUTES.length);
  });

  test("tools and context catalogs stay non-empty and schema-free", () => {
    expect(PLATFORM_TOOLS.length).toBeGreaterThan(5);
    expect(PLATFORM_CONTEXT_SOURCES.length).toBeGreaterThan(3);
    expect(PLATFORM_SAFETY_FACTS.some((fact) => fact.id === "no-client-secrets")).toBe(true);
    for (const tool of PLATFORM_TOOLS) {
      const json = JSON.stringify(tool);
      expect(json.includes("z.object")).toBe(false);
      expect(json.toLowerCase().includes("api_key")).toBe(false);
      expect(tool.label).toBeTruthy();
      expect(tool.category).toBeTruthy();
      expect(tool.label.includes("_")).toBe(false);
    }
  });

  test("tasks, context, and safety carry human categories", () => {
    for (const task of PLATFORM_TASKS) {
      expect(task.category).toBeTruthy();
    }
    for (const source of PLATFORM_CONTEXT_SOURCES) {
      expect(source.category).toBeTruthy();
    }
    for (const fact of PLATFORM_SAFETY_FACTS) {
      expect(fact.category).toBeTruthy();
    }
  });

  test("safety claims about redaction and encryption match the code", async () => {
    const ids = PLATFORM_SAFETY_FACTS.map((fact) => fact.id);

    expect(ids).toEqual(
      expect.arrayContaining([
        "pii-redaction",
        "encryption-at-rest",
        "device-encryption",
        "no-e2ee",
      ])
    );

    const redact = await Bun.file("lib/pii/redact.ts").text();

    for (const placeholder of ["[EMAIL]", "[PHONE]", "[SSN]", "[CARD]"]) {
      expect(redact).toContain(placeholder);
    }
    expect(redact).toContain('NEXT_PUBLIC_REDACT_PII !== "false"');
    expect(redact.toLowerCase()).not.toContain("secret");
    expect(redact).toContain('REDACT_PII_IN_MEMORY !== "false"');
    const pii = PLATFORM_SAFETY_FACTS.find((fact) => fact.id === "pii-redaction")!;

    expect(pii.appliesTo).toEqual([
      "Chat",
      "Stage",
      "Noesis",
      "Introspection",
      "Rabbit Hole chat",
      "Prometheus",
      "Remy temporary chat",
      "Memory feedback drafts (on the server, before the model sees them)",
      expect.stringContaining(
        "Mem0 writes (separate server pass unless REDACT_PII_IN_MEMORY=false)"
      ),
    ]);
    expect(pii.summary).toContain("NEXT_PUBLIC_REDACT_PII=false");

    // Each surface named in the entry redacts on the client before it sends.
    const clientSurfaces = [
      "components/chat/chat.tsx",
      "components/stage/stage-chat.tsx",
      "components/sandbox/topic-explore-client.tsx",
      "components/introspection/IntrospectionChat.tsx",
      "hooks/use-rabbit-hole-session-chat.ts",
      "app/sandbox/prometheus/page.tsx",
      "app/remy/tmp/page.tsx",
    ];

    for (const path of clientSurfaces) {
      expect(await Bun.file(path).text()).toContain("isClientPIIRedactionEnabled");
    }
    expect(await Bun.file("lib/memory/store.ts").text()).toContain("isRedactPIIInMemoryEnabled");

    expect(await Bun.file("lib/crypto/message-encryption.ts").text()).toContain('"aes-256-gcm"');
    expect(await Bun.file("lib/crypto/stored-payload.ts").text()).toContain(
      'process.env.NODE_ENV === "production"'
    );
    expect(await Bun.file("lib/crypto/composer-device-key.ts").text()).toContain("IndexedDB");
    expect(await Bun.file("app/privacy-and-security/page.tsx").text()).toContain(
      "We do not use end-to-end encryption"
    );
  });

  test("matchesPlatformQuery and groupByCategory support the explorer UI", () => {
    expect(matchesPlatformQuery("", "Anything")).toBe(true);
    expect(matchesPlatformQuery("mem", "Memory search", "search_memories")).toBe(true);
    expect(matchesPlatformQuery("zzz", "Memory search")).toBe(false);

    const grouped = groupByCategory(PLATFORM_TOOLS);
    expect(grouped.length).toBeGreaterThan(1);
    expect(grouped.every((group) => group.items.length > 0)).toBe(true);
  });
});
