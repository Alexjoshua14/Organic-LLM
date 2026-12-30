import { beforeEach, describe, expect, mock, test } from "bun:test";

mock.module("server-only", () => ({}));

let contents: { url: string; title?: string | null; text?: string }[] = [];

mock.module("@/lib/exa/client", () => ({
  searchWeb: async () => ({ sources: [], error: null }),
  getContents: async () => ({ contents, error: null }),
}));

import { buildDefaultStrataSections } from "@/lib/schemas/strata";
import { fetchExternalContent } from "@/lib/security/external-content/fetch-external-content";
import { editSources, newSource, readSources } from "@/lib/strata/editor-sources";
import { fetchUrlCommitViaExa } from "@/lib/strata/fetch-url-exa";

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

  test("titles are kept as written, with the address as the fallback", async () => {
    const title = async (value?: string) => {
      contents = [{ url, title: value, text: "Text" }];
      const result = await fetchUrlCommitViaExa(url);

      return result.ok && result.titleHint;
    };

    expect(await title("JavaScript:  The\nGood Parts")).toBe("JavaScript: The Good Parts");
    expect(await title("The <script> element")).toBe("The <script> element");
    expect(await title(" ")).toBe("pools.example.gov — chapter-10");
  });

  test("a page cut to size still fits on an empty Strata page, even with a long title", async () => {
    contents = [{ url, title: "t".repeat(600), text: "word ".repeat(40_000) }];
    const result = await fetchUrlCommitViaExa(url);

    if (!result.ok) throw new Error(result.error);
    expect(result.truncated).toBe(true);
    const raw = buildDefaultStrataSections().raw_text;
    const nodes = [newSource("url", result.titleHint, result.text)];

    expect(editSources(raw, readSources(raw), { type: "append", nodes })).not.toHaveProperty(
      "error"
    );
  });

  test("an empty page is a failure, not an empty success", async () => {
    contents = [{ url, text: " " }];
    expect(await exa()).toMatchObject({ ok: false, code: "empty_content" });
  });
});
