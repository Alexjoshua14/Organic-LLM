import type { StrataTextSourceNode } from "@/lib/schemas/strata";

import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";

import { installMarkdownEditorDom, noteEditor, typeInEditor } from "../helpers/markdown-editor";
import { render } from "../helpers/render";

import { StrataSourceTab } from "@/app/sandbox/prototypes/strata/_components/strata-shell/StrataSourceTab";
import { usePageTextExtraction } from "@/app/sandbox/prototypes/strata/_components/strata-shell/usePageTextExtraction";
import { buildDefaultStrataSections } from "@/lib/schemas/strata";
import { generationState } from "@/lib/strata/editor-document";
import { newSource } from "@/lib/strata/editor-sources";
import { buildCorpusFromTextSources, webSourceGap } from "@/lib/strata/text-sources";

const URL_ = "https://journal.example.com/articles/1";
const TITLE =
  "Induced magnetic fields as evidence for subsurface oceans beneath the ice of two large moons";
const EXCERPT = "Two moons carry induced fields.";
const LINE = `Source URL: ${URL_}`;
const PAGE = `Abstract. ${EXCERPT} A salty ocean explains them.`;

const realFetch = globalThis.fetch;
let restore: () => void;
let snippet: string;
let extractions: {
  body: { url: string };
  signal: AbortSignal;
  answer: (response: Response) => Promise<void>;
}[];

beforeEach(() => {
  restore = installMarkdownEditorDom();
  snippet = "";
  extractions = [];
  globalThis.fetch = (async (_input: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));

    if (body.op === "search")
      return Response.json({ results: [{ title: TITLE, url: URL_, snippet }] });

    return new Promise<Response>((resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
      extractions.push({
        body,
        signal: init.signal!,
        answer: (response) => act(async () => resolve(response)),
      });
    });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
  restore();
  globalThis.fetch = realFetch;
});

const page = (body = PAGE, truncated = false) =>
  Response.json({
    node: { ...newSource("url", "Server title", body), meta: { url: URL_ } },
    truncated,
  });
const webSource = (body: string): StrataTextSourceNode => ({
  ...newSource("web_query", TITLE, body),
  meta: { url: URL_, query: "ocean moons" },
});

function open(nodes: StrataTextSourceNode[] = [], localOnly = false) {
  let latest = buildDefaultStrataSections();

  latest.raw_text = {
    ...latest.raw_text,
    content: buildCorpusFromTextSources(nodes),
    contentJson: nodes.length ? { textSources: nodes } : null,
  };
  const importDraft = { current: null };

  function Host() {
    const [sections, setSections] = useState(latest);
    const [selected, setSelected] = useState<string>();

    const extraction = usePageTextExtraction("00000000-0000-4000-8000-000000000099", setSections);

    latest = sections;

    return (
      <StrataSourceTab
        pageId="00000000-0000-4000-8000-000000000099"
        selected={selected}
        setSelected={setSelected}
        sections={sections}
        setSections={setSections}
        sourceDocLayout="raw"
        localOnlyMode={localOnly}
        reduceMotion
        adding={false}
        onAddReady={() => {}}
        onAddSources={() => {}}
        importDraft={importDraft}
        extraction={extraction}
      />
    );
  }
  const view = render(<Host />);

  return {
    view,
    /** Replace all of the note's text. */
    type: async (value: string) => {
      const editor = await noteEditor(view);

      act(() => void editor.commands.clearContent(true));
      if (value) typeInEditor(editor, value);
    },
    newSource: () => fireEvent.click(view.getAllByRole("button", { name: "New source" })[0]!),
    saved: () => (latest.raw_text.contentJson?.textSources ?? []) as StrataTextSourceNode[],
    state: () => generationState(latest),
    add: async () => {
      fireEvent.click(view.getByRole("button", { name: "Web" }));
      const query = view.getByLabelText("Search the web") as HTMLInputElement;

      fireEvent.change(query, { target: { value: "ocean moons" } });
      fireEvent.submit(query.form!);
      fireEvent.click(await view.findByRole("button", { name: "Add to sources" }));
    },
  };
}

/** What a source holds once its page is extracted. */
const FULL = `${PAGE}\n\n${LINE}`;

describe("a source added from a search", () => {
  test("is saved at once, then gets the page's text and keeps its identity", async () => {
    const { view, add, saved, state } = open();

    await add();
    const [before] = saved();

    expect(before).toMatchObject({ kind: "web_query", title: TITLE, body: LINE });
    expect(state()).toBe("empty");
    expect(view.getByText("Extracting text…")).toBeTruthy();
    expect(document.activeElement).toBe(view.getByRole("group", { name: "Page text" }));
    expect(extractions.map(({ body }) => body.url)).toEqual([URL_]);

    await extractions[0]!.answer(page());
    expect(saved()).toEqual([{ ...before!, body: FULL, textExtracted: true }]);
    expect(before!.meta).toEqual({ url: URL_, query: "ocean moons" });
    expect(state()).toBe("new");
    expect(view.getByText("Text extracted")).toBeTruthy();
    expect(view.queryByText("Link only")).toBeNull();
  }, 20_000);

  test("replaces an excerpt the text contains", async () => {
    snippet = EXCERPT;
    const { add, saved } = open();

    await add();
    expect(saved()[0]!.body).toBe(`${EXCERPT}\n\nSource URL: ${URL_}`);
    await extractions[0]!.answer(page());
    expect(saved()[0]!.body).toBe(FULL);
  }, 20_000);

  test("keeps an excerpt the text doesn't contain", async () => {
    snippet = "Only in the search index.";
    const { add, saved } = open();

    await add();
    await extractions[0]!.answer(page());
    expect(saved()[0]!.body).toBe(`${snippet}\n\nSource URL: ${URL_}\n\n${PAGE}`);
  }, 20_000);

  test.each([
    ["a refusal", () => Response.json({ error: "This page can’t be read." }, { status: 422 })],
    ["an empty page", () => page("  ")],
  ])(
    "%s leaves the link, says why and can be retried",
    async (_name, answer) => {
      const { view, add, saved, state } = open();

      await add();
      await extractions[0]!.answer(answer());
      expect(view.getByRole("alert").textContent).toMatch(/can’t be read|No readable text/);
      expect(view.getByText(/^Only the link is saved/)).toBeTruthy();
      expect(view.getByText("Link only")).toBeTruthy();
      // Above the note, which shows the same address as a link.
      expect(
        view
          .getAllByRole("link", { name: /journal\.example\.com/ })
          .some((a) => !a.closest(".tiptap"))
      ).toBe(true);
      expect(saved()).toHaveLength(1);
      expect(state()).toBe("empty");

      fireEvent.click(view.getByRole("button", { name: "Try again" }));
      expect(view.queryByRole("alert")).toBeNull();
      await extractions[1]!.answer(page());
      expect(saved()).toHaveLength(1);
      expect(saved()[0]!.body).toBe(FULL);
    },
    20_000
  );

  test("a failure stays visible after typing", async () => {
    const { view, add, type, saved } = open();

    await add();
    await type("My own note.");
    await extractions[0]!.answer(page(""));
    expect(view.getByRole("alert")).toBeTruthy();
    expect(view.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(saved()[0]!.body).toBe("My own note.");
  }, 20_000);

  test("text and a title typed during extraction survive it", async () => {
    const { view, add, type, saved } = open();

    await add();
    await type("My own note.");
    fireEvent.change(view.getByLabelText("Web search result title"), {
      target: { value: "Moons" },
    });
    await extractions[0]!.answer(page());
    expect(saved()).toHaveLength(1);
    expect(saved()[0]).toMatchObject({ title: "Moons", body: `My own note.\n\n${FULL}` });
  }, 20_000);

  test("an edit in progress survives the text arriving, and typing goes on after it", async () => {
    snippet = "Only in the search index, max_size and all.";
    const { view, add, saved } = open();

    await add();
    const editor = await noteEditor(view);

    act(() => void editor.commands.focus("start"));
    typeInEditor(editor, "Mine: ", "start");
    await extractions[0]!.answer(page("## Moons\n\nA *salty* ocean and `a_b`."));
    const arrived = saved()[0]!.body;

    expect(arrived).toBe(`Mine: ${snippet}\n\n${LINE}\n\n## Moons\n\nA *salty* ocean and \`a_b\`.`);
    // The page is a block of its own, so the editor in use keeps its caret and undo history.
    expect((await noteEditor(view, "Text block 2")).getText()).toContain("A salty ocean and a_b.");
    expect(await noteEditor(view)).toBe(editor);
    typeInEditor(editor, "Still ", "start");
    expect(saved()[0]).toMatchObject({ body: `Still ${arrived}`, textExtracted: true });
  }, 20_000);

  test("opening other sources doesn't stop it, so several can be added in a row", async () => {
    const { view, add, saved, newSource: empty } = open();

    await add();
    empty();
    expect(extractions[0]!.signal.aborted).toBe(false);
    await extractions[0]!.answer(page());
    expect(saved()).toHaveLength(1);
    expect(saved()[0]!.body).toBe(FULL);
    // It doesn't take over the source that is open.
    expect(view.getByRole("group", { name: "Source type" })).toBeTruthy();
  }, 20_000);

  test("words typed in it don't take away the offer after a failure", async () => {
    const { view, add, type, saved, newSource: empty } = open();

    await add();
    await type("My own note.");
    await extractions[0]!.answer(page(""));
    empty();
    fireEvent.click(view.getByRole("button", { name: new RegExp(`^${TITLE}`) }));
    expect(extractions).toHaveLength(1);
    fireEvent.click(view.getByRole("button", { name: "Try again" }));
    await extractions[1]!.answer(page());
    expect(saved()[0]!.body).toBe(`My own note.\n\n${FULL}`);
  }, 20_000);

  test("removing the source drops its extraction", async () => {
    const { view, add, saved } = open();

    await add();
    fireEvent.keyDown(view.getByRole("button", { name: `Options for ${TITLE}` }), { key: "Enter" });
    fireEvent.click(await view.findByRole("menuitem", { name: "Remove source" }));
    fireEvent.click(await view.findByRole("button", { name: "Remove" }));
    expect(saved()).toEqual([]);
    expect(extractions[0]!.signal.aborted).toBe(true);
  }, 20_000);

  test("prefers the saved copy that has the text", async () => {
    const link = webSource(LINE);
    const imported = { ...newSource("url", "Moons", PAGE), meta: { url: URL_ } };
    const { view, add, saved, newSource: empty } = open([link, imported]);

    empty();
    await add();
    expect(extractions).toHaveLength(0);
    expect(saved()).toEqual([link, imported]);
    expect(view.getByLabelText("Web page title")).toBeTruthy();
  }, 20_000);

  test("a page already saved is opened, not added twice or fetched again", async () => {
    const existing = { ...newSource("url", "Moons", PAGE), meta: { url: `${URL_}#top` } };
    const { view, add, saved, newSource: empty } = open([existing]);

    empty();
    await add();
    expect(saved()).toEqual([existing]);
    expect(extractions).toHaveLength(0);
    expect((view.getByLabelText("Web page title") as HTMLTextAreaElement).value).toBe("Moons");
  }, 20_000);

  test("adding a saved link again extracts it in place", async () => {
    const existing = webSource(`Source URL: ${URL_}`);
    const { add, saved, newSource: empty } = open([existing]);

    empty();
    await add();
    await extractions[0]!.answer(page());
    expect(saved()).toEqual([{ ...existing, body: FULL, textExtracted: true }]);
  }, 20_000);
});

describe("an older link-only source", () => {
  test("opens unchanged, isn't offered for a draft, and extracts when asked", async () => {
    const existing = webSource(`Source URL: ${URL_}`);
    const { view, saved, state } = open([existing]);

    expect(extractions).toHaveLength(0);
    expect(saved()).toEqual([existing]);
    expect(state()).toBe("empty");
    expect(view.getByText("Link only")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Extract text" }));
    await extractions[0]!.answer(page(PAGE, true));
    expect(saved()).toEqual([{ ...existing, body: FULL, textExtracted: true }]);
    expect(view.getByText(/first \d+ characters only/)).toBeTruthy();
  });

  test("clearing the extracted text brings the offer back", async () => {
    const { view, type } = open([webSource("")]);

    fireEvent.click(view.getByRole("button", { name: "Extract text" }));
    await extractions[0]!.answer(page());
    await type("");
    expect(view.getByRole("button", { name: "Extract text" })).toBeTruthy();
    expect(view.queryByText(/^Text extracted/)).toBeNull();
  });

  test.each([
    [2_000, true],
    [119_500, false],
  ])("an article too long for a page with %i other characters", async (other, fits) => {
    const existing = webSource(`${EXCERPT}\n\n${LINE}`);
    const full = newSource("user_text", "Long", "a".repeat(other));
    const { view, saved } = open([existing, full]);

    fireEvent.click(view.getByRole("button", { name: "Extract text" }));
    await extractions[0]!.answer(page("word ".repeat(23_800)));
    if (fits) {
      expect(view.getByText(/^Text extracted, first [\d,]+ characters only$/)).toBeTruthy();
      expect(saved()[0]!.body.startsWith(EXCERPT)).toBe(true);
      expect(saved()[0]!.body.length).toBeGreaterThan(110_000);
      // There is still room to type.
      expect(buildCorpusFromTextSources(saved()).length).toBeLessThan(119_100);
    } else {
      expect(view.getByRole("alert").textContent).toMatch(/enough room/);
      expect(saved()).toEqual([existing, full]);
    }
    expect(saved()[1]).toEqual(full);
  });

  test("with sync paused, says what is needed instead of offering it", async () => {
    const { view } = open([webSource("")], true);

    await waitFor(() => expect(view.getByText(/Resume syncing/)).toBeTruthy());
    expect(view.queryByRole("button", { name: "Extract text" })).toBeNull();
  });

  test("a source with the reader's own words isn't called a link", () => {
    expect(webSourceGap(webSource("Notes on it"))).toBe("partial");
    expect(webSourceGap({ ...webSource("Notes on it"), textExtracted: true })).toBeNull();
    expect(webSourceGap(newSource("user_text", "", ""))).toBeNull();
  });
});

test("a long title wraps in full and stays one line of text", () => {
  const { view, saved } = open([{ ...webSource(PAGE), textExtracted: true }]);
  const title = view.getByLabelText("Web search result title") as HTMLTextAreaElement;

  expect(title.tagName).toBe("TEXTAREA");
  expect(title.className).toContain("field-sizing-content");
  fireEvent.change(title, { target: { value: "Two\nlines" } });
  expect(saved()[0]!.title).toBe("Two lines");
  expect(fireEvent.keyDown(title, { key: "Enter" })).toBe(false);
});
