import type { UIMessage } from "ai";

import { describe, expect, test } from "bun:test";

import {
  type StampedUIMessage,
  ARCADIA_IDLE_COMPACTION_AFTER_MS,
  arcadiaIdleCompactOptions,
  arcadiaIdleContextWindowLabel,
  findLatestArcadiaIdleGap,
  isPendingToolInteractionMessage,
  lastTrustedThreadActivityMs,
  shouldCompactArcadiaIdleThread,
  stampTrustedMessageCreatedAt,
  trustedCreatedAtMs,
} from "@/lib/chat/arcadia-idle-compaction";
import {
  ARCADIA_MIN_RECENT_MESSAGES,
  selectArcadiaContextMessages,
} from "@/lib/chat/arcadia-token-context";
import { getContextMessageLimit } from "@/lib/api/chat-turn-context";
import { messageTextTokenCountSync } from "@/lib/chat/token-count";

const HOUR = 60 * 60 * 1000;
const TEN_HOURS = ARCADIA_IDLE_COMPACTION_AFTER_MS;

function userMessage(
  id: string,
  text: string,
  createdAt?: number,
  pinned = false
): StampedUIMessage {
  return {
    id,
    role: "user",
    serverCreatedAtMs: createdAt,
    metadata: pinned ? { pinned: true } : undefined,
    parts: [{ type: "text", text }],
  };
}

function pendingToolMessage(id: string, createdAt?: number): StampedUIMessage {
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

function select(
  messages: UIMessage[],
  options: Partial<Parameters<typeof selectArcadiaContextMessages>[1]> = {}
) {
  return selectArcadiaContextMessages(messages, {
    countTokens: messageTextTokenCountSync,
    ...options,
  });
}

describe("trusted Arcadia idle timestamps", () => {
  test("parses database ISO timestamps and finite epoch ms", () => {
    expect(trustedCreatedAtMs("2026-01-01T00:00:00.000Z")).toBe(
      Date.parse("2026-01-01T00:00:00.000Z")
    );
    expect(trustedCreatedAtMs(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(trustedCreatedAtMs("not-a-date")).toBeNull();
    expect(trustedCreatedAtMs(undefined)).toBeNull();
  });

  test("stamps the row created_at over a client payload timestamp", () => {
    const spoofed = userMessage("m1", "hi", Date.parse("2099-01-01T00:00:00.000Z"));
    const stamped = stampTrustedMessageCreatedAt(spoofed, "2026-06-01T12:00:00.000Z");

    expect(stampTrustedMessageCreatedAt(spoofed, null).serverCreatedAtMs).toBeUndefined();
    expect(stamped.serverCreatedAtMs).toBe(Date.parse("2026-06-01T12:00:00.000Z"));
  });

  test("does not compact at exactly 10 hours, does compact after more than 10 hours", () => {
    const now = Date.parse("2026-12-13T18:00:00.000Z");
    const atBoundary = [userMessage("old", "hello", now - TEN_HOURS)];
    const justOver = [userMessage("old", "hello", now - TEN_HOURS - 1)];

    expect(shouldCompactArcadiaIdleThread({ messages: atBoundary, nowMs: now })).toBe(false);
    expect(shouldCompactArcadiaIdleThread({ messages: justOver, nowMs: now })).toBe(true);
  });

  test("ignores the current request when measuring the open gap to now", () => {
    const now = Date.parse("2026-12-13T18:00:00.000Z");
    const messages = [
      userMessage("old", "hello", now - TEN_HOURS - HOUR),
      userMessage("current", "I am back", now),
    ];

    expect(
      shouldCompactArcadiaIdleThread({
        messages,
        nowMs: now,
        excludeIds: ["current"],
      })
    ).toBe(true);
    expect(findLatestArcadiaIdleGap({ messages, nowMs: now, excludeIds: ["current"] })).toEqual({
      compact: true,
      preGapLastMs: now - TEN_HOURS - HOUR,
    });
    expect(shouldCompactArcadiaIdleThread({ messages, nowMs: now })).toBe(true);
  });

  test("keeps the latest history gap after a follow-up minutes later", () => {
    const returnedAt = Date.parse("2026-12-13T18:00:00.000Z");
    const followUpAt = returnedAt + 20 * 60 * 1000;
    const oldAt = returnedAt - TEN_HOURS - HOUR;
    const messages = [
      userMessage("ancient-1", "drop 1", oldAt),
      userMessage("ancient-2", "drop 2", oldAt),
      userMessage("return", "I am back", returnedAt),
      userMessage("follow-up", "and another thing", followUpAt),
    ];

    expect(
      shouldCompactArcadiaIdleThread({
        messages,
        nowMs: followUpAt,
        excludeIds: ["follow-up"],
      })
    ).toBe(true);
    expect(
      findLatestArcadiaIdleGap({
        messages,
        nowMs: followUpAt,
        excludeIds: ["follow-up"],
      }).preGapLastMs
    ).toBe(oldAt);
  });

  test("does not compact when no trusted timestamps exist", () => {
    const messages = [userMessage("a", "no clock"), userMessage("b", "still none")];

    expect(
      shouldCompactArcadiaIdleThread({
        messages,
        nowMs: Date.parse("2026-12-13T18:00:00.000Z"),
      })
    ).toBe(false);
    expect(lastTrustedThreadActivityMs(messages)).toBeNull();
  });
});

describe("idle-compacted Arcadia selection", () => {
  test("keeps pins, pending tools, the current request, and a recent tail instead of filling the budget", () => {
    const now = Date.parse("2026-12-13T18:00:00.000Z");
    const old = now - TEN_HOURS - HOUR;
    const messages = [
      userMessage("pin", "keep me", old, true),
      userMessage("ancient-1", "drop 1", old),
      userMessage("ancient-2", "drop 2", old),
      pendingToolMessage("pending", old),
      ...Array.from({ length: 8 }, (_, index) =>
        userMessage(`old-${index}`, `old turn ${index}`, old)
      ),
      userMessage("current", "I am back", now),
    ];

    const selection = select(messages, {
      ...arcadiaIdleCompactOptions({
        messages,
        nowMs: now,
        excludeIds: ["current"],
      }),
      keepMessageIds: ["current"],
      tokenBudget: 50_000,
    });

    const ids = selection.contextMessages.map((message) => message.id);

    expect(selection.idleCompacted).toBe(true);
    expect(selection.needsCondensation).toBe(false);
    expect(ids).toContain("pin");
    expect(ids).toContain("pending");
    expect(ids).toContain("current");
    expect(ids.filter((id) => id?.startsWith("old-")).length).toBeLessThanOrEqual(
      ARCADIA_MIN_RECENT_MESSAGES
    );
    expect(ids).not.toContain("ancient-1");
    expect(selection.messagesToCondense.map((message) => message.id)).toContain("ancient-1");
    expect(isPendingToolInteractionMessage(messages[3]!)).toBe(true);
  });

  test("a later in-session turn without an idle gap uses the full window", () => {
    const later = Date.parse("2026-12-13T18:20:00.000Z");
    const messages = Array.from({ length: 12 }, (_, index) =>
      userMessage(
        `m${index}`,
        `turn ${index} with enough text to keep`,
        later - (12 - index) * 1_000
      )
    );

    expect(
      shouldCompactArcadiaIdleThread({
        messages,
        nowMs: later,
        excludeIds: ["m11"],
      })
    ).toBe(false);

    const selection = select(messages, {
      ...arcadiaIdleCompactOptions({ messages, nowMs: later, excludeIds: ["m11"] }),
      tokenBudget: 50_000,
    });

    expect(selection.idleCompacted).toBe(false);
    expect(selection.contextMessages).toHaveLength(12);
    expect(selection.messagesToCondense).toHaveLength(0);
  });

  test("a follow-up minutes later keeps post-gap turns and omits the pre-gap 50k", () => {
    const returnedAt = Date.parse("2026-12-13T18:00:00.000Z");
    const followUpAt = returnedAt + 12 * 60 * 1000;
    const oldAt = returnedAt - TEN_HOURS - HOUR;
    const preGap = [
      userMessage("pin", "keep me", oldAt, true),
      userMessage("ancient-1", "drop 1 ".repeat(200), oldAt),
      userMessage("ancient-2", "drop 2 ".repeat(200), oldAt),
      pendingToolMessage("pending", oldAt),
      ...Array.from({ length: 20 }, (_, index) =>
        userMessage(`old-${index}`, `old turn ${index} `.repeat(80), oldAt)
      ),
    ];
    const postGap = [
      userMessage("return", "I am back", returnedAt),
      userMessage("after-1", "still here", returnedAt + 60_000),
      userMessage("after-2", "another beat", returnedAt + 120_000),
      userMessage("after-3", "and more", returnedAt + 180_000),
      userMessage("after-4", "kept too", returnedAt + 240_000),
      userMessage("follow-up", "minutes later", followUpAt),
    ];
    const messages = [...preGap, ...postGap];
    const idle = arcadiaIdleCompactOptions({
      messages,
      nowMs: followUpAt,
      excludeIds: ["follow-up"],
    });

    expect(idle.idleCompact).toBe(true);

    const selection = select(messages, {
      ...idle,
      keepMessageIds: ["follow-up"],
      tokenBudget: 50_000,
    });
    const ids = selection.contextMessages.map((message) => message.id);

    expect(selection.idleCompacted).toBe(true);
    expect(ids).toContain("pin");
    expect(ids).toContain("pending");
    expect(ids).toEqual(expect.arrayContaining(postGap.map((message) => message.id)));
    expect(ids.filter((id) => id?.startsWith("old-")).length).toBeLessThanOrEqual(
      ARCADIA_MIN_RECENT_MESSAGES
    );
    expect(ids).not.toContain("ancient-1");
    expect(selection.messagesToCondense.map((message) => message.id)).toContain("ancient-1");
  });

  test("HUD packing without excluding the current turn still uses the loaded history gap", () => {
    const returnedAt = Date.parse("2026-12-13T18:00:00.000Z");
    const now = returnedAt + 8 * 60 * 1000;
    const oldAt = returnedAt - TEN_HOURS - HOUR;
    const messages = [
      ...Array.from({ length: 16 }, (_, index) =>
        userMessage(`old-${index}`, `old turn ${index}`, oldAt)
      ),
      userMessage("return", "I am back", returnedAt),
      userMessage("follow-up", "queued next", now),
    ];
    const idle = arcadiaIdleCompactOptions({ messages, nowMs: now });
    const selection = select(messages, { ...idle, tokenBudget: 50_000 });
    const ids = selection.contextMessages.map((message) => message.id);

    expect(idle.idleCompact).toBe(true);
    expect(ids).toContain("return");
    expect(ids).toContain("follow-up");
    expect(ids).not.toContain("old-0");
  });

  test("ordinary chat history limits stay at 10", () => {
    expect(getContextMessageLimit(undefined)).toBe(10);
    expect(getContextMessageLimit("topic_explore")).toBe(10);
  });

  test("a long old answer cannot fill the compact window and pending approvals survive", () => {
    const pending = pendingToolMessage("approval", 1);

    pending.parts = [
      {
        type: "tool-sample",
        state: "approval-requested",
        toolCallId: "call",
        input: {},
        approval: { id: "approval" },
      },
    ];
    const selection = selectArcadiaContextMessages([pending, userMessage("long", "prior", 2)], {
      idleCompact: true,
      idlePreGapLastMs: 2,
      tokenBudget: 50000,
      countTokens: (item) => (item.id === "long" ? 49000 : 20),
    });

    expect(selection.contextMessages.map((item) => item.id)).toEqual(["approval"]);
    expect(
      arcadiaIdleContextWindowLabel({
        keptCount: 1,
        omittedCount: 1,
        olderPointerIds: ["id\nuntrusted text"],
      })
    ).not.toContain("untrusted");
  });

  test("idle window label points at omitted ids without copying their text", () => {
    const label = arcadiaIdleContextWindowLabel({
      keptCount: 5,
      omittedCount: 3,
      olderPointerIds: ["a", "b", "c"],
    });

    expect(label).toContain("conversation summary");
    expect(label).toContain("a…c");
    expect(label).toContain("get_more_chat_history");
    expect(label).not.toContain("secret body");
  });
});
