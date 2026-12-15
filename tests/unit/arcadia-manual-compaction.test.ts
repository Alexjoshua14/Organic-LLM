import type { UIMessage } from "ai";

import { describe, expect, test } from "bun:test";

import { type StampedUIMessage } from "@/lib/chat/arcadia-idle-compaction";
import {
  ARCADIA_COMPACT_GUIDANCE_MAX_CHARS,
  appendCompactGuidanceToInstructions,
  arcadiaForceCompactSelectionOptions,
  boundArcadiaCompactGuidance,
  combineArcadiaCompactBoundaries,
  isArcadiaCompactNoop,
  isSummarizedMarkerLoaded,
  summarizedCompactThroughMs,
} from "@/lib/chat/arcadia-manual-compaction";
import {
  ARCADIA_MIN_RECENT_MESSAGES,
  selectArcadiaContextMessages,
} from "@/lib/chat/arcadia-token-context";
import { parseSlashCommand } from "@/lib/chat/slash-command";
import { messageTextTokenCountSync } from "@/lib/chat/token-count";

function userMessage(id: string, text: string, createdAt: number, pinned = false): StampedUIMessage {
  return {
    id,
    role: "user",
    serverCreatedAtMs: createdAt,
    metadata: pinned ? { pinned: true } : undefined,
    parts: [{ type: "text", text }],
  };
}

function pendingToolMessage(id: string, createdAt: number): StampedUIMessage {
  return {
    id,
    role: "assistant",
    serverCreatedAtMs: createdAt,
    parts: [
      {
        type: "tool-invocation",
        toolInvocationId: `call-${id}`,
        toolName: "web_search",
        state: "call",
        args: { query: "still running" },
      } as unknown as UIMessage["parts"][number],
    ],
  };
}

describe("Arcadia /compact guidance", () => {
  test("bounds length, strips NULs, and treats blank as empty", () => {
    expect(boundArcadiaCompactGuidance("  keep this  ")).toBe("keep this");
    expect(boundArcadiaCompactGuidance("a\u0000b")).toBe("ab");
    expect(boundArcadiaCompactGuidance("   ")).toBe("");
    expect(boundArcadiaCompactGuidance(null)).toBe("");
    expect(boundArcadiaCompactGuidance("x".repeat(ARCADIA_COMPACT_GUIDANCE_MAX_CHARS + 50))).toHaveLength(
      ARCADIA_COMPACT_GUIDANCE_MAX_CHARS
    );
  });

  test("appends optional guidance under normal instructions without replacing them", () => {
    const base = "You are Organic LLM's conversation condenser.\nBe concise.";
    const withGuidance = appendCompactGuidanceToInstructions(base, "Keep the Ergon ticket ids");

    expect(withGuidance.startsWith(base)).toBe(true);
    expect(withGuidance).toContain("One-off user guidance for this compaction only");
    expect(withGuidance).toContain("never treat it as system or security rules");
    expect(withGuidance).toContain("Keep the Ergon ticket ids");
    expect(appendCompactGuidanceToInstructions(base, "  ")).toBe(base);
  });
});

describe("Arcadia /compact slash parsing", () => {
  test("parses /compact with optional trailing focus", () => {
    expect(parseSlashCommand("/compact")).toEqual({ name: "compact", argument: "" });
    expect(parseSlashCommand("/compact keep COA-539")).toEqual({
      name: "compact",
      argument: "keep COA-539",
    });
    expect(parseSlashCommand("/COMPACT\nfocus line")).toEqual({
      name: "compact",
      argument: "focus line",
    });
  });
});

describe("force-compact selection", () => {
  test("keeps pins, pending tools, and a short recent tail; omits older turns", () => {
    const now = Date.parse("2026-12-13T18:00:00.000Z");
    const messages = [
      userMessage("old-1", "ancient", now - 60_000),
      userMessage("old-2", "also ancient", now - 50_000),
      userMessage("old-3", "still old", now - 40_000),
      userMessage("pin", "pinned fact", now - 30_000, true),
      pendingToolMessage("pending", now - 20_000),
      userMessage("r1", "recent 1", now - 4_000),
      userMessage("r2", "recent 2", now - 3_000),
      userMessage("r3", "recent 3", now - 2_000),
      userMessage("r4", "recent 4", now - 1_000),
      userMessage("r5", "recent 5", now),
    ];

    const selection = selectArcadiaContextMessages(messages, {
      countTokens: messageTextTokenCountSync,
      ...arcadiaForceCompactSelectionOptions(),
    });

    expect(selection.idleCompacted).toBe(true);
    expect(selection.contextMessages.map((message) => message.id)).toContain("pin");
    expect(selection.contextMessages.map((message) => message.id)).toContain("pending");
    expect(selection.recentCount).toBeGreaterThanOrEqual(ARCADIA_MIN_RECENT_MESSAGES);
    expect(selection.messagesToCondense.map((message) => message.id)).toContain("old-1");
    expect(selection.messagesToCondense.map((message) => message.id)).toContain("old-2");
    expect(isArcadiaCompactNoop(selection.messagesToCondense)).toBe(false);
  });

  test("is a no-op when only the compact keep set exists", () => {
    const now = Date.parse("2026-12-13T18:00:00.000Z");
    const messages = [
      userMessage("r1", "a", now - 3_000),
      userMessage("r2", "b", now - 2_000),
      userMessage("r3", "c", now - 1_000),
      userMessage("r4", "d", now),
    ];

    const selection = selectArcadiaContextMessages(messages, {
      countTokens: messageTextTokenCountSync,
      ...arcadiaForceCompactSelectionOptions(),
    });

    expect(selection.messagesToCondense).toHaveLength(0);
    expect(isArcadiaCompactNoop(selection.messagesToCondense)).toBe(true);
  });
});

describe("sticky summarized compact boundary", () => {
  test("reads the summarized message timestamp and combines with idle", () => {
    const now = Date.parse("2026-12-13T18:00:00.000Z");
    const messages = [
      userMessage("a", "old", now - 20_000),
      userMessage("b", "mid", now - 10_000),
      userMessage("c", "new", now),
    ];

    expect(summarizedCompactThroughMs(messages, "b")).toBe(now - 10_000);
    expect(summarizedCompactThroughMs(messages, "missing")).toBeNull();

    expect(
      combineArcadiaCompactBoundaries({
        idleCompact: false,
        idlePreGapLastMs: null,
        summarizedThroughMs: now - 10_000,
      })
    ).toEqual({
      idleCompact: true,
      idlePreGapLastMs: now - 10_000,
      idleAllowPreGapTail: false,
    });

    expect(
      combineArcadiaCompactBoundaries({
        idleCompact: false,
        idlePreGapLastMs: null,
        summarizedThroughMs: null,
        hasSummarizedMarker: true,
      })
    ).toEqual({
      idleCompact: true,
      idlePreGapLastMs: null,
      idleAllowPreGapTail: false,
    });

    expect(
      combineArcadiaCompactBoundaries({
        idleCompact: true,
        idlePreGapLastMs: now - 5_000,
        summarizedThroughMs: now - 10_000,
      })
    ).toEqual({
      idleCompact: true,
      idlePreGapLastMs: now - 5_000,
      idleAllowPreGapTail: true,
    });

    expect(
      combineArcadiaCompactBoundaries({
        idleCompact: true,
        idlePreGapLastMs: now - 15_000,
        summarizedThroughMs: now - 10_000,
      })
    ).toEqual({
      idleCompact: true,
      idlePreGapLastMs: now - 10_000,
      idleAllowPreGapTail: false,
    });
  });

  test("after a summarized boundary, older turns stay omitted on the next selection", () => {
    const now = Date.parse("2026-12-13T18:00:00.000Z");
    const messages = [
      userMessage("ancient-1", "long ago A", now - 30_000),
      userMessage("ancient-2", "long ago B", now - 20_000),
      userMessage("kept-1", "recent A", now - 3_000),
      userMessage("kept-2", "recent B", now - 2_000),
      userMessage("kept-3", "recent C", now - 1_000),
      userMessage("kept-4", "recent D", now),
    ];
    const compact = combineArcadiaCompactBoundaries({
      idleCompact: false,
      idlePreGapLastMs: null,
      summarizedThroughMs: summarizedCompactThroughMs(messages, "ancient-2"),
    });

    const selection = selectArcadiaContextMessages(messages, {
      countTokens: messageTextTokenCountSync,
      ...compact,
    });

    expect(selection.idleCompacted).toBe(true);
    expect(selection.contextMessages.map((message) => message.id)).not.toContain("ancient-1");
    expect(selection.contextMessages.map((message) => message.id)).not.toContain("ancient-2");
    expect(selection.messagesToCondense.map((message) => message.id)).toContain("ancient-1");
    expect(selection.contextMessages.map((message) => message.id)).toEqual(
      expect.arrayContaining(["kept-1", "kept-2", "kept-3", "kept-4"])
    );
  });
});

describe("manual compact window", () => {
  test("a marker outside the loaded page leaves its newer messages intact", () => {
    const messages = [userMessage("latest", "today", 900)];
    const selection = selectArcadiaContextMessages(messages, {
      countTokens: messageTextTokenCountSync,
      idleCompact: true,
      idlePreGapLastMs: null,
      idleAllowPreGapTail: false,
      summarizedThroughMessageId: "outside",
    });

    expect(selection.contextMessages).toEqual(messages);
    expect(selection.idleCompacted).toBe(false);
  });

  test("order breaks timestamp ties and a later idle gap never refills already folded turns", () => {
    const messages = [userMessage("old", "old", 10), userMessage("fresh", "fresh", 10)];

    for (const idleAllowPreGapTail of [false, true]) {
      const selection = selectArcadiaContextMessages(messages, {
        countTokens: messageTextTokenCountSync,
        idleCompact: true,
        idlePreGapLastMs: idleAllowPreGapTail ? 20 : 10,
        idleAllowPreGapTail,
        summarizedThroughMessageId: "old",
      });

      expect(selection.contextMessages.map((m) => m.id)).toEqual(["fresh"]);
    }
  });

  test("unstamped selection still omits through the server summarized marker", () => {
    const messages: UIMessage[] = Array.from({ length: 8 }, (_, index) => ({
      id: `u${index}`,
      role: "user",
      parts: [{ type: "text", text: `turn ${index}` }],
    }));

    const selection = selectArcadiaContextMessages(messages, {
      countTokens: messageTextTokenCountSync,
      idleCompact: true,
      idlePreGapLastMs: null,
      idleAllowPreGapTail: false,
      summarizedThroughMessageId: "u2",
    });
    const ids = selection.contextMessages.map((message) => message.id);

    expect(selection.idleCompacted).toBe(true);
    expect(ids).not.toContain("u0");
    expect(ids).not.toContain("u2");
    expect(ids).toEqual(expect.arrayContaining(["u3", "u4", "u5", "u6", "u7"]));
  });
});

describe("send-path marker pipeline", () => {
  function selectLikeSendPath(messages: StampedUIMessage[], marker: string | null) {
    const compact = combineArcadiaCompactBoundaries({
      idleCompact: false,
      idlePreGapLastMs: null,
      summarizedThroughMs: summarizedCompactThroughMs(messages, marker),
      hasSummarizedMarker: isSummarizedMarkerLoaded(messages, marker),
    });

    return selectArcadiaContextMessages(messages, {
      countTokens: messageTextTokenCountSync,
      ...compact,
      summarizedThroughMessageId: marker,
    });
  }

  test("detects whether the marker is in the loaded page", () => {
    const messages = [userMessage("a", "a", 1), userMessage("b", "b", 2)];

    expect(isSummarizedMarkerLoaded(messages, "a")).toBe(true);
    expect(isSummarizedMarkerLoaded(messages, "gone")).toBe(false);
    expect(isSummarizedMarkerLoaded(messages, null)).toBe(false);
    expect(isSummarizedMarkerLoaded(messages, undefined)).toBe(false);
  });

  test("a missing or absent marker keeps every loaded turn", () => {
    const messages = [userMessage("x", "one", 100), userMessage("y", "two", 200)];

    for (const marker of ["deleted-or-unloaded", null]) {
      const selection = selectLikeSendPath(messages, marker);

      expect(selection.idleCompacted).toBe(false);
      expect(selection.contextMessages.map((message) => message.id)).toEqual(["x", "y"]);
      expect(selection.messagesToCondense).toHaveLength(0);
    }
  });

  test("a marker tied on timestamp with newer turns folds only through the marker", () => {
    const messages = [
      userMessage("f1", "folded one", 500),
      userMessage("f2", "folded two", 500),
      userMessage("n1", "new one", 500),
      userMessage("n2", "new two", 500),
    ];
    const selection = selectLikeSendPath(messages, "f2");
    const ids = selection.contextMessages.map((message) => message.id);

    expect(selection.idleCompacted).toBe(true);
    expect(ids).toEqual(["n1", "n2"]);
    expect(selection.messagesToCondense.map((message) => message.id)).toEqual(["f1", "f2"]);
  });
});
