import type { UIMessage } from "ai";
import type { ChatSnapshot } from "@/lib/chat/thread-message-page";

import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { THREAD_IDS, loadThreadMessages } from "../fixtures/arcadia-load-threads";
import { SAMPLE_COUNT, dataId } from "../helpers/arcadia-load-budget";

import { GET } from "@/app/api/chat/[id]/arcadia/messages/route";
import * as ownership from "@/lib/api/require-owned-thread";
import { encryptForStorage } from "@/lib/crypto/message-encryption";
import * as supabase from "@/lib/supabase/server";

const THREAD = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OWNER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const thread = {
  id: THREAD,
  owner_id: OWNER,
  active_stream_id: "stream-1",
  created_at: "2026-10-09T00:00:00.000Z",
  updated_at: "2026-10-09T00:00:00.000Z",
};

function row(index: number, source?: UIMessage) {
  const id = source?.id ?? `message-${index}`;
  const role = source?.role ?? (index % 2 ? "user" : "assistant");
  const message = source ?? {
    id,
    role,
    parts: [
      { type: "text", text: `Page example ${index}` },
      { type: "data-context-budget", data: { lastTurn: { inputTokens: 123, trace: ["private"] } } },
    ],
  };

  return {
    id,
    thread_id: THREAD,
    created_at: new Date(Date.parse(thread.created_at) + index).toISOString(),
    role,
    content: encryptForStorage(JSON.stringify(message), {
      userId: OWNER,
      threadId: THREAD,
      fieldName: "messages.content",
    }),
    schema_kind: "ui_message",
    schema_version: 1,
  };
}

const get = (query = "") =>
  GET(new Request(`https://organic.test/api/chat/${THREAD}/arcadia/messages${query}`), {
    params: Promise.resolve({ id: THREAD }),
  });

let restore: () => void;
let requests: URL[];
let readMessages: (params: URLSearchParams) => Response;
let denied: boolean;

const client = createClient("https://database.test", "synthetic", {
  global: {
    fetch: (async (input) => {
      const url = new URL(String(input));

      requests.push(url);

      if (url.searchParams.has("parent_thread_id")) return Response.json([]);

      return url.pathname.endsWith("/threads")
        ? Response.json(thread)
        : readMessages(url.searchParams);
    }) as typeof fetch,
  },
});
beforeEach(() => {
  requests = [];
  denied = false;
  readMessages = () => Response.json([]);
  const oldSecret = process.env.ORGANIC_LLM_ROOT_SECRET;

  process.env.ORGANIC_LLM_ROOT_SECRET = "test-root-secret";
  const db = spyOn(supabase, "supabaseServer").mockResolvedValue(client);
  const gate = spyOn(ownership, "requireOwnedThread").mockImplementation(async () =>
    denied
      ? { ok: false, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) }
      : { ok: true, actor: { sbUserId: OWNER, clerkUserId: "clerk-test" } }
  );

  restore = () => {
    if (oldSecret == null) delete process.env.ORGANIC_LLM_ROOT_SECRET;
    else process.env.ORGANIC_LLM_ROOT_SECRET = oldSecret;
    db.mockRestore();
    gate.mockRestore();
  };
});

afterEach(() => restore());

// This encrypted fixture includes a legacy lookup. Only that part should be
// absent on replay. Both the reply text and the separate web result must survive.
function expectedReplayParts(message: UIMessage) {
  return message.parts.filter((part) => part.type !== "tool-search_memories");
}

const benchmarkDirectory = process.env.ARCADIA_LOAD_DIR;

if (benchmarkDirectory) {
  test("prepare the Arcadia performance fixture", async () => {
    // The speed script launches this test in its own process. Exercise the page's actual
    // loading choices and capture what it hands to the client, including both cursors.
    const { renderToStaticMarkup } = await import("react-dom/server");
    let body = "";

    mock.module("next/headers", () => ({ cookies: async () => new Map() }));
    mock.module("@/lib/supabase/supabase-admin", () => ({ supabaseAdmin: client }));
    mock.module("@/lib/chat/chat-store", () => ({ loadChat: globalThis.__realChat.loadChat }));
    mock.module("@/components/chat/chat", () => ({
      Chat: ({ chatData }: { chatData: ChatSnapshot }) => {
        body = JSON.stringify(chatData);

        return null;
      },
    }));
    mock.module("@/app/sandbox/arcadia/_components/multitask-host", () => ({
      ArcadiaThreadMeta: () => null,
    }));
    mock.module("@/lib/metadata/resolve-browser-tab-title", () => ({
      resolveChatBrowserTabTitlePrimary: async () => null,
    }));
    const { default: ArcadiaChatPage } = await import("@/app/sandbox/arcadia/[slug]/page");
    // Seed outside the clock. Exercise the actual page for every case, including zero rows.
    for (const id of THREAD_IDS) {
      const messages = loadThreadMessages(id);
      const rows = messages.map((message, index) => row(index + 1, message));
      const expected = messages.slice(-10);
      const expectedParts = expected.map(expectedReplayParts);
      const samples = [];

      readMessages = (params) => Response.json(rows.slice(-Number(params.get("limit"))).reverse());
      for (let i = 0; i <= SAMPLE_COUNT; i++) {
        requests = [];
        body = "";
        const start = performance.now();

        renderToStaticMarkup(await ArcadiaChatPage({ params: Promise.resolve({ slug: THREAD }) }));
        const ms = performance.now() - start;
        const data: ChatSnapshot = JSON.parse(body);

        expect(data.messages.map((m) => m.id)).toEqual(expected.map((m) => m.id));
        expect(data.messages.map((m) => m.parts)).toEqual(expectedParts);
        if (messages.length > 10) expect(data.olderCursor).toBeTruthy();
        else expect(data.olderCursor).toBeNull();
        expect(data.newerCursor).toBeTruthy();
        expect(requests).toHaveLength(3);
        expect(requests.filter((u) => u.searchParams.has("parent_thread_id"))).toHaveLength(1);
        expect(
          requests.find((u) => u.pathname.endsWith("/messages"))?.searchParams.get("limit")
        ).toBe("11");
        if (i > 0) samples.push({ ms });
      }
      await Bun.write(join(benchmarkDirectory, `${dataId(id)}.json`), JSON.stringify(samples));
      await Bun.write(join(benchmarkDirectory, `snapshot-${id}.json`), body);
    }
  }, 30_000);
}

describe("Arcadia paged reads", () => {
  test("replays the reply and web results without the stored memory lookup", async () => {
    const messages = loadThreadMessages("tools");
    const rows = messages.map((message, i) => row(i + 1, message));

    readMessages = () => Response.json(rows.slice(-11).reverse());
    const page: ChatSnapshot = await (await get()).json();

    expect(page.messages.map((m) => m.parts)).toEqual(messages.slice(-10).map(expectedReplayParts));
    expect(JSON.stringify(page)).not.toContain("We watched from the east bank.");
  });

  test("a long thread opens on the latest ten, while a full load still sees every message", async () => {
    const rows = Array.from({ length: 222 }, (_, i) => row(i + 1));

    readMessages = (params) => {
      if (!params.has("limit")) return Response.json(rows);

      return Response.json(rows.slice(-Number(params.get("limit"))).reverse());
    };
    const result = await globalThis.__realChat.loadChat(THREAD, "latest");

    expect(result.error).toBeNull();
    expect(result.data?.thread.active_stream_id).toBe("stream-1");
    expect(result.data?.messages.map((m) => m.id)).toEqual(rows.slice(-10).map((r) => r.id));
    expect(result.data?.olderCursor).toBeTruthy();
    expect(result.data?.newerCursor).toBeTruthy();
    expect(requests).toHaveLength(2);
    expect(requests.find((u) => u.pathname.endsWith("/messages"))?.searchParams.get("limit")).toBe(
      "11"
    );

    const full = await globalThis.__realChat.loadChat(THREAD);

    expect(full.data?.messages).toHaveLength(222);
    expect(full.data?.olderCursor).toBeUndefined();
    expect(full.data?.newerCursor).toBeUndefined();
  });

  test("GET defaults to ten and strips private per-call traces from both directions", async () => {
    readMessages = (query) => {
      if (query.get("order")?.startsWith("created_at.asc")) return Response.json([row(13)]);
      if (query.has("or")) return Response.json([row(2), row(1)]);

      return Response.json(Array.from({ length: 11 }, (_, i) => row(12 - i)));
    };
    const response = await get("?limit=2000");

    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const first = await response.json();

    expect(first.messages).toHaveLength(10);
    expect(first.messages[0].id).toBe("message-3");
    expect(requests[0]?.searchParams.get("limit")).toBe("11");
    const older = await (await get(`?before=${first.olderCursor}`)).json();
    const newer = await (await get(`?after=${first.newerCursor}`)).json();

    expect(older.olderCursor).toBeNull();
    expect(older.messages.map((m: { id: string }) => m.id)).toEqual(["message-1", "message-2"]);
    expect(newer.messages[0].id).toBe("message-13");
    for (const page of [first, older, newer]) {
      expect(JSON.stringify(page)).not.toContain("private");
      expect(page.messages[0].parts[1].data.lastTurn).toEqual({ inputTokens: 123 });
    }
  });

  test("checks ownership before parsing cursors and rejects bad cursors before any row read", async () => {
    denied = true;
    expect((await get("?before=bad")).status).toBe(403);
    expect((await get("?after=start")).status).toBe(403);
    denied = false;
    expect((await get("?after=start&before=bad")).status).toBe(400);
    expect((await get("?before=bad")).status).toBe(400);
    expect(requests).toHaveLength(0);
  });

  test("a database failure leaves history retryable", async () => {
    readMessages = () => Response.json({ message: "private details" }, { status: 400 });
    const response = await get("?after=start");

    expect(response.status).toBe(500);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.text()).not.toContain("private");
  });
});
