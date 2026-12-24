import { beforeEach, describe, expect, mock, test } from "bun:test";

mock.module("server-only", () => ({}));

let contents: { url: string; title?: string | null; text?: string }[] = [];

mock.module("@/lib/exa/client", () => ({
  searchWeb: async () => ({ sources: [], error: null }),
  getContents: async () => ({ contents, error: null }),
}));

import { fetchExternalContent } from "@/lib/security/external-content/fetch-external-content";

const url = "https://pools.example.gov/guides/chapter-10";
const exa = () =>
  fetchExternalContent({ url, options: { mode: "exa-only", maxChars: 20, initiatedBy: "user" } });

describe("Exa page extraction", () => {
  beforeEach(() => {
    contents = [{ url, title: "Swimming pools", text: "Short text" }];
  });

  test("passes the page's title through and reports a cut", async () => {
    expect(await exa()).toMatchObject({ title: "Swimming pools", truncated: false });
    contents = [{ url, title: null, text: "x".repeat(50) }];
    const cut = await exa();

    expect(cut).toMatchObject({ ok: true, truncated: true });
    expect(cut.ok && cut.title).toBeUndefined();
  });

  test("an empty page is a failure, not an empty success", async () => {
    contents = [{ url, text: " " }];
    expect(await exa()).toMatchObject({ ok: false, code: "empty_content" });
  });
});
