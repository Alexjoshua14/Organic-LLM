import type { StrataTextSourceNode } from "@/lib/schemas/strata";

import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";

import { installMarkdownEditorDom, noteEditor, typeInEditor } from "../helpers/markdown-editor";
import { render } from "../helpers/render";

import { StrataSourceTab } from "@/app/sandbox/prototypes/strata/_components/strata-shell/StrataSourceTab";
import { usePageTextExtraction } from "@/app/sandbox/prototypes/strata/_components/strata-shell/usePageTextExtraction";
import { buildDefaultStrataSections } from "@/lib/schemas/strata";
import { newSource } from "@/lib/strata/editor-sources";
import { buildCorpusFromTextSources, isEmptyStrataSource } from "@/lib/strata/text-sources";

const realFetch = globalThis.fetch;
let restore: () => void;

beforeEach(() => {
  restore = installMarkdownEditorDom();
});
afterEach(() => {
  cleanup();
  restore();
  globalThis.fetch = realFetch;
});

const PAGE_URL = "https://pools.example.gov/guide";
const page = (): StrataTextSourceNode => ({
  ...newSource("url", "Pools", "Extracted page text."),
  meta: { url: PAGE_URL },
});

function open(nodes: StrataTextSourceNode[], content = buildCorpusFromTextSources(nodes)) {
  let latest = buildDefaultStrataSections();

  latest.raw_text = {
    ...latest.raw_text,
    content,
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
        localOnlyMode={false}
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
    chooser: () => view.queryByRole("group", { name: "Source type" }),
    saved: () => (latest.raw_text.contentJson?.textSources ?? []) as StrataTextSourceNode[],
  };
}

describe("Strata source identity", () => {
  test("importing a link stores a web page and shows it as one, not as a note", async () => {
    const node = page();

    globalThis.fetch = (async () => Response.json({ node })) as unknown as typeof fetch;
    const { view, chooser, saved } = open([]);

    expect(chooser()).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Link" }));
    const field = view.getByLabelText("Import a web page") as HTMLInputElement;

    fireEvent.change(field, { target: { value: PAGE_URL } });
    fireEvent.submit(field.form!);
    fireEvent.click(await view.findByRole("button", { name: "Add to sources" }));

    await waitFor(() => expect(chooser()).toBeNull());
    expect(view.queryByRole("button", { name: "Note" })).toBeNull();
    expect(view.getByText("Web page")).toBeTruthy();
    expect(view.getByRole("link", { name: /pools\.example\.gov/ }).getAttribute("href")).toBe(
      PAGE_URL
    );
    expect(view.getByRole("link", { name: /pools\.example\.gov/ }).className).not.toContain(
      "organic-focus"
    );
    expect((view.getByLabelText("Web page title") as HTMLInputElement).value).toBe("Pools");
    expect((await noteEditor(view)).getText()).toBe("Extracted page text.");
    expect(saved()).toEqual([node]);
    // The whole flow through the real tab; slow on a busy machine.
  }, 20_000);

  test("a new empty source brings the chooser back, and the page keeps its identity", () => {
    const { view, chooser, saved } = open([page()]);

    expect(chooser()).toBeNull();
    fireEvent.click(view.getAllByRole("button", { name: "New source" })[0]!);
    expect(chooser()).toBeTruthy();
    expect(view.getByRole("button", { name: "Note" }).getAttribute("aria-pressed")).toBe("true");
    expect(saved()).toHaveLength(1);
    fireEvent.click(view.getByRole("button", { name: /^Pools/ }));
    expect(chooser()).toBeNull();
    expect(view.getByText("Web page")).toBeTruthy();
  });

  test("typing swaps the chooser for the note's identity without remounting the text", async () => {
    const { view, chooser, saved } = open([]);
    const editor = await noteEditor(view);
    const text = editor.view.dom;

    act(() => text.focus());
    typeInEditor(editor, "First thought");
    expect(chooser()).toBeNull();
    expect(view.getByRole("textbox", { name: "Note text" })).toBe(text);
    expect(document.activeElement).toBe(text);
    expect(saved()[0]).toMatchObject({ kind: "user_text", body: "First thought" });
    act(() => void editor.commands.clearContent(true));
    expect(saved()[0]?.body ?? "").toBe("");
    expect(chooser()).toBeTruthy();
  });

  test.each([
    ["user_text", "Note"],
    ["clipboard", "Pasted text"],
    ["file", "File"],
    ["web_query", "Web search result"],
    ["url", "Web page"],
  ] as const)("a stored %s source reads as %s", (kind, label) => {
    const { view, chooser } = open([newSource(kind, "Stored", "Some text")]);

    expect(chooser()).toBeNull();
    expect(view.getByLabelText(`${label} title`)).toBeTruthy();
    expect(view.getByText(label)).toBeTruthy();
  });

  test("legacy data opens unchanged: plain text, a missing URL and an unsafe URL", async () => {
    const plain = open([], "Older page text");

    expect(plain.view.getByText("Note")).toBeTruthy();
    expect((await noteEditor(plain.view)).getText()).toBe("Older page text");
    expect(plain.saved()).toEqual([]);
    cleanup();

    for (const meta of [undefined, { url: "javascript:alert(1)" }]) {
      const node = { ...newSource("url", "Old import", "Text"), meta };
      const { view, saved } = open([node]);

      expect(view.getByText("Web page")).toBeTruthy();
      expect(view.queryByRole("link")).toBeNull();
      expect(saved()).toEqual([node]);
      cleanup();
    }
  });

  test("an emptied import keeps its identity", () => {
    expect(isEmptyStrataSource({ ...page(), body: "" })).toBe(false);
    expect(isEmptyStrataSource(newSource("user_text", "Titled only"))).toBe(true);
    expect(isEmptyStrataSource(newSource("clipboard"))).toBe(true);
  });
});
