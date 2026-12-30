import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { measureLocalTransformSize } from "../helpers/local-transform-size";

/**
 * COA-910 regression: first paint for chat / Arcadia must not statically pull optional
 * overlays or the full multitask provider. Evidence is the source import graph plus a
 * local esbuild transform-size delta (no Next build).
 */

const CHAT = "components/chat/chat.tsx";
const CHAT_THREAD = "components/chat/chat-thread.tsx";
const DASHBOARD = "app/sandbox/arcadia/_components/multitask-dashboard.tsx";

const CHAT_LAZY_PANELS = [
  "./arcadia-chat-settings-dialog",
  "./chat-style-picker",
  "./btw/btw-panel",
  "./btw/side-ticket",
  "./thread-tuning/thread-tuning-panel",
  "./dissection/message-dissection-layer",
  "@/components/personas/persona-starters",
  "@/components/mermaid/diagram-takeover-shell",
  "@/components/memory/memory-lens",
] as const;

const DASHBOARD_LAZY_BOARD = [
  "./multitask-sidebar-gate",
  "./send-target-picker",
  "./subagent-card",
  "./subagent-detail",
  "./subagent-swipe-row",
] as const;

/** Value imports only — `import type` erases at compile time and is allowed. */
function staticValueImportSpecifiers(source: string): string[] {
  const out: string[] = [];
  const re = /(?:^|\n)import\s+(?!type\b)(?:[\s\S]*?\sfrom\s+)?["']([^"']+)["']/g;
  let match: RegExpExecArray | null;

  while ((match = re.exec(source))) {
    out.push(match[1]!);
  }

  return out;
}

function assertDynamicOnly(source: string, specifier: string) {
  const staticHits = staticValueImportSpecifiers(source).filter((s) => s === specifier);

  expect(staticHits).toEqual([]);
  expect(source).toContain(`import("${specifier}")`);
}

describe("chat / Arcadia initial module graph (COA-910)", () => {
  test("chat does not statically import the heavy multitask provider", () => {
    const chat = readFileSync(CHAT, "utf8");
    const thread = readFileSync(CHAT_THREAD, "utf8");

    expect(chat).not.toContain('multitask-provider"');
    expect(thread).not.toContain('multitask-provider"');
    expect(chat).toContain('multitask-context"');
    expect(thread).toContain('multitask-context"');
  });

  test("optional chat panels load through next/dynamic import()", () => {
    const source = readFileSync(CHAT, "utf8");

    expect(source).toContain('from "next/dynamic"');
    for (const specifier of CHAT_LAZY_PANELS) {
      assertDynamicOnly(source, specifier);
    }
  });

  test("Arcadia board chrome loads through next/dynamic import()", () => {
    const source = readFileSync(DASHBOARD, "utf8");

    expect(source).toContain('from "next/dynamic"');
    for (const specifier of DASHBOARD_LAZY_BOARD) {
      assertDynamicOnly(source, specifier);
    }
  });

  test("thin multitask context transform stays far below the provider", async () => {
    const [contextBytes, providerBytes] = await Promise.all([
      measureLocalTransformSize("app/sandbox/arcadia/_components/multitask-context.tsx"),
      measureLocalTransformSize("app/sandbox/arcadia/_components/multitask-provider.tsx"),
    ]);

    // Context is types + hooks; provider pulls board sync / Speak / polling.
    expect(contextBytes).toBeLessThan(5_000);
    expect(providerBytes).toBeGreaterThan(50_000);
    expect(providerBytes / contextBytes).toBeGreaterThan(20);
  });

  test("lazy chat panels each measure as a non-trivial optional chunk", async () => {
    const sizes = await Promise.all(
      [
        "components/chat/btw/btw-panel.tsx",
        "components/chat/thread-tuning/thread-tuning-panel.tsx",
        "components/chat/dissection/message-dissection-layer.tsx",
        "components/mermaid/diagram-takeover-shell.tsx",
        "components/memory/memory-lens.tsx",
        "components/chat/arcadia-chat-settings-dialog.tsx",
        "components/chat/chat-style-picker.tsx",
      ].map(async (entry) => ({ entry, bytes: await measureLocalTransformSize(entry) }))
    );

    for (const { entry, bytes } of sizes) {
      expect(bytes, entry).toBeGreaterThan(10_000);
    }

    const total = sizes.reduce((sum, row) => sum + row.bytes, 0);
    // Documented evidence floor: these optional surfaces stay out of the first chat module.
    expect(total).toBeGreaterThan(200_000);
  });
});
