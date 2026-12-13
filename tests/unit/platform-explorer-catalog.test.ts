import { describe, expect, test } from "bun:test";

import {
  PLATFORM_CONTEXT_SOURCES,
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
import { ChatModels } from "@/lib/schemas/chat";

describe("platform explorer catalog", () => {
  test("parsePlatformView falls back to tasks", () => {
    expect(parsePlatformView(null)).toBe("tasks");
    expect(parsePlatformView("lab")).toBe("lab");
    expect(parsePlatformView("nope")).toBe("tasks");
  });

  test("every view has a stable id in PLATFORM_VIEWS", () => {
    expect([...PLATFORM_VIEWS]).toEqual([
      "tasks",
      "models",
      "tools",
      "context",
      "safety",
      "lab",
    ]);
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

  test("models mirror ChatModels public rows only", () => {
    const rows = listPlatformModels();
    expect(rows.length).toBe(ChatModels.length);
    for (const row of rows) {
      expect(row).toHaveProperty("id");
      expect(row).toHaveProperty("name");
      expect(row).toHaveProperty("supportsZeroDataRetention");
      expect(row).not.toHaveProperty("alias");
    }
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

  test("matchesPlatformQuery and groupByCategory support the explorer UI", () => {
    expect(matchesPlatformQuery("", "Anything")).toBe(true);
    expect(matchesPlatformQuery("mem", "Memory search", "search_memories")).toBe(true);
    expect(matchesPlatformQuery("zzz", "Memory search")).toBe(false);

    const grouped = groupByCategory(PLATFORM_TOOLS);
    expect(grouped.length).toBeGreaterThan(1);
    expect(grouped.every((group) => group.items.length > 0)).toBe(true);
  });
});
