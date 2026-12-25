import { afterEach, expect, spyOn, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";

import * as backend from "@/lib/supabase/server";
import * as crypto from "@/lib/crypto/message-encryption";
import {
  listStrataPages,
  listStrataPagesCached,
  ownsStrataPage,
  saveStrataDocument,
} from "@/data/supabase/strata";

const ownerId = "00000000-0000-4000-8000-000000000001";
const pageId = "00000000-0000-4000-8000-000000000002";
const restores: { mockRestore(): void }[] = [];

afterEach(() => {
  while (restores.length) restores.pop()?.mockRestore();
});

function setup(respond: (url: URL, init?: RequestInit) => Response) {
  const urls: URL[] = [];
  const client = createClient("https://supabase.example", "synthetic-key", {
    auth: { persistSession: false, storageKey: globalThis.crypto.randomUUID() },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        urls.push(url);
        return respond(url, init);
      },
    },
  });
  restores.push(spyOn(backend, "supabaseServer").mockResolvedValue(client as never));
  return urls;
}

test("the full library reads past the row cap in a stable order and sorts on section edits", async () => {
  const early = "2026-01-01T00:00:00Z";
  const late = "2026-02-01T00:00:00Z";
  const row = {
    id: pageId,
    title: "Field notes",
    owner_id: ownerId,
    created_at: early,
    updated_at: early,
    strata_sections: [],
  };
  const batch = Array.from({ length: 1000 }, (_, i) => ({ ...row, id: String(2000 - i) }));
  const urls = setup((url) =>
    Response.json(
      url.searchParams.has("id") ? [{ ...row, strata_sections: [{ updated_at: late }] }] : batch
    )
  );
  const library = await listStrataPagesCached(ownerId);

  expect(library).toHaveLength(1001);
  expect(library[0]?.id).toBe(pageId);
  expect(library[0]?.updated_at).toBe(late);
  expect(library[0]).not.toHaveProperty("strata_sections");
  expect(urls).toHaveLength(2);
  expect(urls[1]?.searchParams.get("id")).toBe("lt.1001");
  for (const url of urls) {
    expect(url.searchParams.get("owner_id")).toBe("eq." + ownerId);
    expect(url.searchParams.get("order")).toBe("id.desc");
    expect(url.searchParams.get("select")).not.toContain("content");
  }
  await listStrataPages({ ownerId });
  expect(urls).toHaveLength(3);
  expect(urls.at(-1)?.searchParams.get("order")).toBe("updated_at.desc");
});

test("import permissions read just the page id and check both ids", async () => {
  const urls = setup(() => Response.json([{ id: pageId }]));
  expect(await ownsStrataPage(pageId, ownerId)).toBe(true);
  expect(Object.fromEntries(urls[0]!.searchParams)).toMatchObject({
    id: "eq." + pageId,
    owner_id: "eq." + ownerId,
    select: "id",
  });
});

test("one conditional save carries only the changed sections and encrypts their text for this owner and page", async () => {
  const service = crypto.createMessageEncryptionService({
    activeKeyId: "test",
    keyRegistry: { test: "synthetic-test-key" },
  });
  restores.push(spyOn(crypto, "encryptForStorage").mockImplementation(service.encryptForStorage));
  let rows: { content: string; section_key: string; page_id: string }[] = [];
  const urls = setup((_url, init) => {
    const body = JSON.parse(String(init?.body));
    rows = body.p_sections;
    expect(body.p_base).toBe(4);
    expect(body.p_page).toBe(pageId);
    return Response.json({ revision: 5, conflict: false });
  });

  await saveStrataDocument(
    pageId,
    ownerId,
    [
      { key: "raw_text", content: "Original", contentJson: null },
      { key: "refined_text", content: "Draft", contentJson: null },
    ],
    4,
    globalThis.crypto.randomUUID()
  );
  expect(urls).toHaveLength(1);
  expect(urls[0]?.pathname).toEndWith("/rpc/save_strata_document");
  expect(rows.map((row) => row.section_key)).toEqual(["raw_text", "refined_text"]);

  expect(rows[0]!.content).toStartWith("enc:");
  expect(
    service.decryptFromStorage(rows[0]!.content, {
      userId: ownerId,
      threadId: pageId,
      fieldName: "strata_sections.raw_text",
    })
  ).toBe("Original");
});
