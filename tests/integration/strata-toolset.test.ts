import { afterEach, expect, spyOn, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";

import { fixedTime, invoke, strataFixture } from "../helpers/strata-toolset";
import * as backend from "@/lib/supabase/server";
import * as encryption from "@/lib/crypto/message-encryption";
import { createStrataToolset } from "@/lib/llm/strata-toolset";
import { strataDeps } from "@/lib/llm/strata-toolset/deps";
import { listStrataSourcePages } from "@/data/supabase/strata";

const ownerId = crypto.randomUUID();
const pageId = crypto.randomUUID();
const restores: { mockRestore(): void }[] = [];

afterEach(() => {
  while (restores.length) restores.pop()?.mockRestore();
});

function setup(respond: (url: URL, body?: any) => Response) {
  const client = createClient("https://supabase.example", "synthetic-key", {
    auth: { persistSession: false, storageKey: crypto.randomUUID() },
    global: {
      fetch: (async (input, init) =>
        respond(
          new URL(String(input)),
          init?.body ? JSON.parse(String(init.body)) : undefined
        )) as typeof fetch,
    },
  });
  const service = encryption.createMessageEncryptionService({
    activeKeyId: "test",
    keyRegistry: { test: "synthetic-test-key" },
  });

  restores.push(
    spyOn(backend, "supabaseServer").mockResolvedValue(client as never),
    spyOn(encryption, "encryptForStorage").mockImplementation(service.encryptForStorage),
    spyOn(encryption, "decryptFromStorage").mockImplementation(service.decryptFromStorage)
  );
}

test("the chat adapter uses the signed-in Strata RPCs, preserves the editor JSON and reads each save back", async () => {
  const page = {
    id: pageId,
    title: "Trail log",
    owner_id: ownerId,
    revision: 0,
    created_at: fixedTime,
    updated_at: fixedTime,
  };
  const requests: string[] = [];
  const saves: any[] = [];
  let defaults: unknown[] = [];
  let raw = {};

  setup((url, body) => {
    if (url.pathname.endsWith("/rpc/create_strata_document")) {
      requests.push("create");
      defaults = body.p_defaults;
      return Response.json(page);
    }
    if (url.pathname.endsWith("/rpc/save_strata_document")) {
      requests.push("save");
      saves.push(body);
      raw = { ...body.p_sections[0], updated_at: fixedTime };
      page.revision++;
      return Response.json({ revision: page.revision, conflict: false });
    }
    const search = url.searchParams.has("owner_id");

    requests.push(search ? "search" : "read");
    return Response.json([{ ...page, strata_sections: [raw] }]);
  });
  const { deps } = strataFixture();
  const { tools } = createStrataToolset({
    sbUserId: ownerId,
    access: { kind: "chat", userText: "Keep a trail log in Strata." },
    deps: {
      ...deps,
      canCreate: async () => true,
      get: strataDeps.get,
      create: strataDeps.create,
      save: strataDeps.save,
      scan: strataDeps.scan,
    },
  });
  const block = { title: "Northern pass", buildPrompt: "  one\n\ntwo\n ", deployedUrl: "" };
  const created = await invoke(tools, "create_strata_page", { title: page.title, blocks: [block] });

  expect(created).toMatchObject({ pageId, receipt: { status: "verified" }, revision: 1 });
  expect(defaults).toHaveLength(5);
  const blockId = created.blockIds[0];
  const edited = await invoke(tools, "update_strata_block", {
    pageId,
    blockId,
    revision: 1,
    patch: { knownIssues: "Damaged signpost" },
  });

  expect(edited).toMatchObject({ revision: 2, receipt: { status: "verified" } });
  expect(requests).toEqual(["create", "save", "read", "read", "save", "read"]);
  expect(saves.map((s) => s.p_base)).toEqual([0, 1]);
  for (const save of saves) {
    expect(save.p_page).toBe(pageId);
    expect(save.p_sections).toHaveLength(1);
    const section = save.p_sections[0];

    expect(section.section_key).toBe("raw_text");
    expect(section.content).toStartWith("enc:");
    expect(section.content_json.notepadBlocksByNoteId[blockId][2].text).toBe(
      "## Build prompt\n" + block.buildPrompt
    );
  }
  const result = await invoke(tools, "search_strata_pages", { query: "damaged signpost" });

  expect(result.results).toMatchObject([{ pageId, blockIds: [blockId] }]);
  expect((await invoke(tools, "read_strata_page", { pageId })).blocks).toMatchObject([
    { ...block, blockId, knownIssues: "Damaged signpost" },
  ]);
});

test("search uses an owner-scoped keyset cursor and only loads the source section", async () => {
  const requests: URL[] = [];
  const rows = Array.from({ length: 13 }, () => ({
    id: crypto.randomUUID(),
    owner_id: ownerId,
    title: "Example",
    revision: 0,
    strata_sections: [],
  })).sort((a, b) => a.id.localeCompare(b.id));

  setup((url) => {
    requests.push(url);
    return Response.json(url.searchParams.has("id") ? rows.slice(12) : rows);
  });
  const first = await listStrataSourcePages(ownerId);
  const next = await listStrataSourcePages(ownerId, first.nextCursor);

  expect(first.pages).toHaveLength(12);
  expect(first.nextCursor).toBe(rows[11]!.id);
  expect(next.pages).toHaveLength(1);
  expect(next.nextCursor).toBeUndefined();
  expect(requests[1]!.searchParams.get("id")).toBe("gt." + rows[11]!.id);
  for (const url of requests) {
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      owner_id: "eq." + ownerId,
      "strata_sections.section_key": "eq.raw_text",
      order: "id.asc",
      limit: "13",
    });
  }
});

test("a wrong-owner response fails closed before decryption", async () => {
  setup(() =>
    Response.json([{ id: pageId, owner_id: crypto.randomUUID(), revision: 0, strata_sections: [] }])
  );
  await expect(listStrataSourcePages(ownerId)).rejects.toThrow("Invalid Strata snapshot");
});
