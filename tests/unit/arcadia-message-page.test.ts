import type { UIMessage } from "ai";

import { describe, expect, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";

import {
  parsePageRequest,
  queryMessagePage,
  toMessagePage,
} from "@/data/supabase/thread-message-page";
import { mergeMessagePage } from "@/lib/chat/thread-message-page";

const THREAD = "00000000-0000-4000-8000-000000000603";
const AT = "2026-12-20T10:30:00.000029+00:00";
const message = (id: string): UIMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "text", text: id }],
});

function row(n: number) {
  const id = `reply:${n}`;

  return {
    thread_id: THREAD,
    created_at: AT,
    role: "assistant" as const,
    schema_kind: "ui_message" as const,
    schema_version: 1,
    id,
    content: JSON.stringify({ ...message(id), serverCreatedAtMs: 1 }),
  };
}

function readCursor(position: { before: string } | { after: string }) {
  return parsePageRequest(THREAD, new URLSearchParams(position))!;
}

describe("Arcadia thread pages", () => {
  test("keeps just the newest ten in reading order and does not decrypt the lookahead", () => {
    const rows = Array.from({ length: 10 }, (_, n) => row(20 - n));
    const page = toMessagePage([...rows, { ...row(10), content: "enc:invalid" }], "owner");

    expect(page.messages.map((m) => m.id)).toEqual(rows.map((r) => r.id).reverse());
    expect(page.messages[0]).toMatchObject({ serverCreatedAtMs: Date.parse(AT) });
    expect(readCursor({ before: page.olderCursor! }).cursor).toEqual({
      thread_id: THREAD,
      created_at: AT,
      id: "reply:11",
      role: "assistant",
    });
    expect(readCursor({ after: page.newerCursor }).cursor?.id).toBe("reply:20");
    expect(toMessagePage(rows, "owner").olderCursor).toBeNull();
  });

  test("uses raw row boundaries even if a stored message cannot be displayed", () => {
    const rows = Array.from({ length: 11 }, (_, i) => row(30 - i));

    rows[9]!.content = "invalid";
    const page = toMessagePage(rows, "owner");

    expect(page.messages).toHaveLength(9);
    expect(readCursor({ before: page.olderCursor! }).cursor?.id).toBe("reply:21");
  });

  test("the first read is bounded in Supabase and the two cursors reverse every tie break", async () => {
    const queries: URLSearchParams[] = [];
    const client = createClient("https://database.test", "synthetic", {
      global: {
        fetch: async (input) => {
          queries.push(new URL(String(input)).searchParams);

          return Response.json([]);
        },
      },
    });
    const page = toMessagePage(
      Array.from({ length: 11 }, (_, n) => row(20 - n)),
      "owner"
    );

    await queryMessagePage(client, THREAD);
    await queryMessagePage(client, THREAD, readCursor({ before: page.olderCursor! }));
    await queryMessagePage(client, THREAD, readCursor({ after: page.newerCursor }));

    expect(queries).toHaveLength(3);
    for (const q of queries) {
      expect(q.get("thread_id")).toBe(`eq.${THREAD}`);
      expect(q.get("select")).not.toContain("*");
      expect(q.get("select")).not.toContain("text_excerpt");
    }
    expect(queries[0]!.get("order")).toBe("created_at.desc,role.asc,id.desc");
    expect(queries[0]!.get("limit")).toBe("11");
    expect(queries[0]!.has("or")).toBe(false);
    expect(queries[1]!.get("limit")).toBe("11");
    expect(queries[1]!.get("or")).toBe(
      `(created_at.lt."${AT}",and(created_at.eq."${AT}",role.gt.assistant),and(created_at.eq."${AT}",role.eq.assistant,id.lt."reply:11"))`
    );
    expect(queries[2]!.get("order")).toBe("created_at.asc,role.desc,id.asc");
    expect(queries[2]!.get("limit")).toBe("10");
    expect(queries[2]!.get("or")).toBe(
      `(created_at.gt."${AT}",and(created_at.eq."${AT}",role.lt.assistant),and(created_at.eq."${AT}",role.eq.assistant,id.gt."reply:20"))`
    );
  });

  test("an empty poll holds its position and a new thread can receive its first reply", () => {
    const empty = toMessagePage([], "owner");
    const firstRequest = readCursor({ after: empty.newerCursor });
    const first = toMessagePage([row(1), row(2)], "owner", firstRequest);
    const next = readCursor({ after: first.newerCursor });

    expect(empty.olderCursor).toBeNull();
    expect(firstRequest).toEqual({ direction: "after", cursor: null });
    expect(first.messages.map((m) => m.id)).toEqual(["reply:1", "reply:2"]);
    expect(next.cursor?.id).toBe("reply:2");
    expect(toMessagePage([], "owner", next).newerCursor).toBe(first.newerCursor);
  });

  test("rejects ambiguous, cross-thread and malformed filters", () => {
    const token = (tuple: string[]) => Buffer.from(JSON.stringify(tuple)).toString("base64url");

    for (const filter of [
      "before=",
      "before=start",
      "after=start&before=start",
      "after=start&after=start",
      "before=" + "X".repeat(1100),
      "before=" + token(["other", AT, "user", "id"]),
      "after=" + token([THREAD, AT, "assistant", 'id"),thread_id.neq.x']),
      "after=" + token([THREAD, AT, "user,id.neq.x", "id"]),
      "after=" + token([THREAD, AT + '")', "user", "id"]),
      "after=" + token([THREAD, "yesterday", "user", "id"]),
    ]) {
      expect(parsePageRequest(THREAD, new URLSearchParams(filter))).toBeNull();
    }
  });

  test("merges both directions without losing a local reply or duplicating an overlap", () => {
    const tail = [message("b"), message("local")];
    const before = mergeMessagePage(tail, [message("a"), message("b")], "before");
    const merged = mergeMessagePage(
      before,
      [message("local"), message("c"), message("c")],
      "after"
    );

    expect(merged.map((m) => m.id)).toEqual(["a", "b", "local", "c"]);
    expect(merged[2]).toBe(tail[1]);
    expect(mergeMessagePage(merged, tail, "after")).toBe(merged);
  });
});
