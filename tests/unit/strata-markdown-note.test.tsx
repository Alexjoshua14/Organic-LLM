import type { Editor } from "@tiptap/core";
import type { StrataPageWithSections } from "@/lib/schemas/strata";
import type { StrataNotepadBlock } from "@/lib/strata/notepad-blocks";

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { useState } from "react";

import { StrataSourceTab } from "@/app/sandbox/prototypes/strata/_components/strata-shell/StrataSourceTab";
import { usePageTextExtraction } from "@/app/sandbox/prototypes/strata/_components/strata-shell/usePageTextExtraction";
import { BlockNotepadSurface } from "@/components/strata/notepad/BlockNotepadSurface";
import { STRATA_TEXT_SOURCE_BODY_MAX, buildDefaultStrataSections } from "@/lib/schemas/strata";
import { generationSnapshot } from "@/lib/strata/editor-document";
import { blocksForSource, readSources } from "@/lib/strata/editor-sources";
import {
  installMarkdownEditorDom,
  noteEditor,
  typeInEditor as type,
} from "../helpers/markdown-editor";
import { render } from "../helpers/render";

const ID = "00000000-0000-4000-8000-000000000001";
const ID_2 = "00000000-0000-4000-8000-000000000002";
const LINK = "00000000-0000-4000-8000-000000000003";
const text = (value: string, id = ID): StrataNotepadBlock => ({ id, type: "text", text: value });

let restore: () => void;

beforeEach(() => {
  restore = installMarkdownEditorDom();
});
afterEach(() => {
  cleanup();
  restore();
});

const key = (editor: Editor, name: string, init: KeyboardEventInit = {}) => {
  let proceed = true;

  act(() => {
    proceed = fireEvent.keyDown(editor.view.dom, { key: name, code: name, ...init });
  });

  return proceed;
};

function paste(editor: Editor, plain: string, html = "") {
  const event = new window.Event("paste", { bubbles: true, cancelable: true });

  Object.defineProperty(event, "clipboardData", {
    value: {
      getData: (kind: string) => (kind === "text/plain" ? plain : kind === "text/html" ? html : ""),
      files: [],
      items: [],
      types: ["text/plain"],
    },
  });
  act(() => void editor.view.dom.dispatchEvent(event));
}

/** The note surface over real state, recording every write. */
function surface(
  initial: StrataNotepadBlock[],
  options: {
    accept?: (next: StrataNotepadBlock[]) => boolean;
    onProcessLink?: Parameters<typeof BlockNotepadSurface>[0]["onProcessLink"];
  } = {}
) {
  const writes: StrataNotepadBlock[][] = [];
  let setExternal!: (next: StrataNotepadBlock[]) => void;

  function Host() {
    const [blocks, setBlocks] = useState(initial);

    setExternal = setBlocks;

    return (
      <BlockNotepadSurface
        blocks={blocks}
        reduceMotion
        onBlocksChange={(next) => {
          if (options.accept && !options.accept(next)) return false;
          writes.push(next);
          setBlocks(next);

          return true;
        }}
        onProcessLink={options.onProcessLink}
      />
    );
  }
  const ui = render(<Host />);

  return {
    ui,
    writes,
    body: () => (writes.at(-1) ?? initial).map((b) => (b.type === "text" ? b.text : b.url)),
    setExternal: (next: StrataNotepadBlock[]) => act(() => setExternal(next)),
  };
}

describe("a Strata note", () => {
  test("opening, focusing and switching views never writes", async () => {
    const source = "* one\n* two\n\n__bold__ AT&T\n\n```ts\nx\n```\n";
    const { ui, writes } = surface([text(source)]);
    const editor = await noteEditor(ui);

    expect(editor.view.dom.querySelector("strong")?.textContent).toBe("bold");
    act(() => void editor.commands.focus("end"));
    act(() => void editor.commands.setTextSelection(2));
    fireEvent.click(ui.getByRole("button", { name: "Markdown source" }));
    expect((ui.getByRole("textbox", { name: "Note text" }) as HTMLTextAreaElement).value).toBe(
      source
    );
    fireEvent.click(ui.getByRole("button", { name: "Markdown source" }));
    await noteEditor(ui);
    expect(writes).toEqual([]);
  });

  test("an edit is written at once, as plain Markdown", async () => {
    const { ui, body, writes } = surface([text("* one\n\nAT&T and a_b")]);

    type(await noteEditor(ui), "!", "end");
    expect(body()).toEqual(["* one\n\nAT&T and a_b!"]);
    expect(writes.length).toBe(1);
  });

  test("source edits carry into the formatted view and back", async () => {
    const { ui, body } = surface([text("plain")]);

    await noteEditor(ui);
    fireEvent.click(ui.getByRole("button", { name: "Markdown source" }));
    fireEvent.change(ui.getByRole("textbox", { name: "Note text" }), {
      target: { value: "## Head\n\n- [a](https://x.com) link" },
    });
    fireEvent.click(ui.getByRole("button", { name: "Markdown source" }));
    const editor = await noteEditor(ui);

    expect(editor.view.dom.querySelector("h2")?.textContent).toBe("Head");
    expect(editor.view.dom.querySelector("li a")?.getAttribute("href")).toBe("https://x.com");
    type(editor, " more", "end");
    expect(body()).toEqual(["## Head\n\n- [a](https://x.com) link more"]);
  });

  test("syntax the formatted view would lose stays in source, with the reason", async () => {
    const table = "| a | b |\n|---|---|\n| 1 | 2 |";
    const { ui, body, writes } = surface([text(table)]);
    const field = ui.getByRole("textbox", { name: "Note text" }) as HTMLTextAreaElement;

    expect(field.tagName).toBe("TEXTAREA");
    expect(field.value).toBe(table);
    expect(ui.getByRole("status").textContent).toContain("can’t keep tables");
    fireEvent.click(ui.getByRole("button", { name: "Try formatted view" }));
    expect(ui.getByRole("textbox", { name: "Note text" }).tagName).toBe("TEXTAREA");
    expect(writes).toEqual([]);

    fireEvent.change(ui.getByRole("textbox", { name: "Note text" }), {
      target: { value: "**now fine**" },
    });
    fireEvent.click(ui.getByRole("button", { name: "Try formatted view" }));
    const editor = await noteEditor(ui);

    expect(editor.view.dom.querySelector("strong")?.textContent).toBe("now fine");
    expect(body()).toEqual(["**now fine**"]);
  });

  test("a refused edit goes back to the stored text and can be undone past", async () => {
    let full = false;
    const { ui, body } = surface([text("kept")], { accept: () => !full });
    const editor = await noteEditor(ui);

    type(editor, " more", "end");
    full = true;
    type(editor, " refused", "end");
    expect(editor.getText()).toBe("kept more");
    expect(body()).toEqual(["kept more"]);
    full = false;
    type(editor, " again", "end");
    expect(body()).toEqual(["kept more again"]);
  });

  test("text replaced from outside shows; the note's own echo does not reset the caret", async () => {
    const { ui, setExternal } = surface([text("mine")]);
    const editor = await noteEditor(ui);

    type(editor, "A", "start");
    expect((await noteEditor(ui)).state.selection.from).toBe(2);
    expect(await noteEditor(ui)).toBe(editor);
    setExternal([text("**theirs**")]);
    expect((await noteEditor(ui)).getText()).toBe("theirs");
  });

  test("typing while a link summary arrives keeps both", async () => {
    let finish!: (result: { title: string; summary: string }) => void;
    const onProcessLink = mock(
      () => new Promise<{ title: string; summary: string }>((resolve) => (finish = resolve))
    );
    const { ui, writes } = surface(
      [text("note"), { id: LINK, type: "link", url: "https://example.com", state: "idle" }],
      { onProcessLink }
    );
    const editor = await noteEditor(ui);

    fireEvent.click(ui.getByText("Summarize link"));
    await waitFor(() => expect(onProcessLink).toHaveBeenCalled());
    await act(async () => {
      editor.view.dispatch(editor.state.tr.insertText("!", editor.state.doc.content.size - 1));
      finish({ title: "Example", summary: "Short." });
      await Promise.resolve();
    });
    await waitFor(() => expect(ui.getByText("Short.")).toBeTruthy());
    expect(writes.at(-1)).toMatchObject([{ text: "note!" }, { title: "Example" }]);
    expect(await noteEditor(ui)).toBe(editor);
  });

  test("Backspace in an empty later block removes it and returns to the one before", async () => {
    const { ui, body } = surface([text("first"), text("", ID_2)]);

    await noteEditor(ui);
    key(await noteEditor(ui, "Text block 2"), "Backspace");
    expect(body()).toEqual(["first"]);
  });
});

describe("writing in a note", () => {
  test("the slash menu formats from the keyboard, and Enter never submits", async () => {
    const submit = mock((event: { preventDefault: () => void }) => event.preventDefault());
    const { ui, body } = surface([text("")]);

    ui.container.closest("body")!.addEventListener("submit", submit as never);
    const editor = await noteEditor(ui);

    type(editor, "/");
    expect(ui.getByRole("listbox", { name: "Formatting commands" })).toBeTruthy();
    expect(ui.queryByText("/btw")).toBeNull();
    expect(editor.view.dom.getAttribute("aria-activedescendant")).toBeTruthy();
    key(editor, "Escape");
    expect(ui.queryByRole("listbox")).toBeNull();
    type(editor, "q");
    key(editor, "Enter");
    type(editor, "said");
    expect(body()).toEqual(["> said"]);
    key(editor, "Enter");
    type(editor, "next");
    expect(body()).toEqual(["> said\n>\n> next"]);
    expect(submit).not.toHaveBeenCalled();
  });

  test("toolbar buttons format the focused text and report their state", async () => {
    const { ui, body } = surface([text("word")]);
    const editor = await noteEditor(ui);

    act(() => void fireEvent.focus(editor.view.dom));
    act(() => void editor.commands.setTextSelection({ from: 1, to: 5 }));
    const bold = ui.getByRole("button", { name: "Bold" });

    await waitFor(() => expect(bold.hasAttribute("disabled")).toBe(false));
    fireEvent.click(bold);
    expect(body()).toEqual(["**word**"]);
    await waitFor(() => expect(bold.getAttribute("aria-pressed")).toBe("true"));
    fireEvent.click(ui.getByRole("button", { name: "Heading" }));
    expect(body()).toEqual(["## **word**"]);
    fireEvent.click(ui.getByRole("button", { name: "Heading" }));
    expect(body()).toEqual(["**word**"]);
  });

  test("Tab indents code; Escape then Tab leaves it", async () => {
    const { ui, body } = surface([text("```ts\nx\n```")]);
    const editor = await noteEditor(ui);

    act(() => void editor.commands.setTextSelection(1));
    expect(key(editor, "Tab")).toBe(false);
    expect(body()[0]).toMatch(/^```ts\n\s+x\n```$/);
    key(editor, "Escape");
    expect(key(editor, "Tab")).toBe(true);
    expect(key(editor, "Tab")).toBe(false);
  });

  test("Shift+Tab leaves a list without unlisting it; Escape then Tab leaves from any item", async () => {
    const { ui, writes } = surface([text("- one\n- two")]);
    const editor = await noteEditor(ui);

    act(() => void editor.commands.setTextSelection(3));
    // `true`: nothing took the key, so the browser moves focus.
    expect(key(editor, "Tab", { shiftKey: true })).toBe(true);
    key(editor, "Escape");
    expect(key(editor, "Tab")).toBe(true);
    expect(writes).toEqual([]);
  });

  test("Tab and Shift+Tab never reach past what they can indent", async () => {
    for (const [note, from, to, shiftKey] of [
      ["- aa\n  - bb\n- cc", "bb", "cc", true],
      ["- a\n\n  > - bb", "bb", "bb", true],
      ["```\nxx\n```\n\npara two", "xx", "two", false],
      ["```\nxx\n```\n\npara two", "xx", "two", true],
    ] as const) {
      const { ui, writes } = surface([text(note)]);
      const editor = await noteEditor(ui);
      const at = (word: string) => {
        let found = 0;

        editor.state.doc.descendants((node, pos) => {
          if (node.isText && node.text!.includes(word)) found = pos + node.text!.indexOf(word);
        });

        return found;
      };

      act(() => void editor.commands.setTextSelection({ from: at(from), to: at(to) + 1 }));
      key(editor, "Tab", { shiftKey });
      expect(writes).toEqual([]);
      cleanup();
    }
  });

  test("Escape stops counting once the caret is put elsewhere", async () => {
    const { ui, body } = surface([text("- aa\n- bb")]);
    const editor = await noteEditor(ui);

    key(editor, "Escape");
    act(() => void fireEvent.pointerDown(editor.view.dom));
    act(() => void editor.commands.setTextSelection(9));
    key(editor, "Tab");
    expect(body()).toEqual(["- aa\n  - bb"]);
  });

  test("Backspace in an empty list undoes the list, not the block", async () => {
    const { ui, body } = surface([text("first"), text("", ID_2)]);
    const editor = await noteEditor(ui, "Text block 2");

    act(() => void editor.chain().focus().toggleBulletList().run());
    key(editor, "Backspace");
    expect(body()).toHaveLength(2);
    expect(editor.isActive("bulletList")).toBe(false);
    key(editor, "Backspace");
    expect(body()).toEqual(["first"]);
  });

  test("a refused / does not leave the menu open", async () => {
    const { ui } = surface([text("hello")], { accept: () => false });
    const editor = await noteEditor(ui);

    act(() => void editor.commands.focus("end"));
    act(() => void editor.commands.splitBlock());
    type(editor, "/");
    expect(ui.queryByRole("listbox")).toBeNull();
  });

  test("a pasted file path keeps its backslashes", async () => {
    const path = "open C:\\Users\\me\\.ssh\\config now";
    const { ui } = surface([text("")]);
    const editor = await noteEditor(ui);

    paste(editor, path);
    expect(editor.getText()).toBe(path);
  });

  test("pasted Markdown is formatted", async () => {
    const { ui, body } = surface([text("")]);

    paste(await noteEditor(ui), "# Plan\n\n- **one**\n- two\n\nline a\nline b");
    expect(body()).toEqual(["# Plan\n\n- **one**\n- two\n\nline a\nline b"]);
  });

  test("pasted Markdown the formatted view would lose opens in source, complete", async () => {
    const table = "| a | b |\n|---|---|\n| <b>1</b> | ![i](https://x.com/i.png) |";
    const { ui, body } = surface([text("before\n\nafter")]);
    const editor = await noteEditor(ui);

    act(() => void editor.commands.setTextSelection(7));
    paste(editor, table);
    expect(body()).toEqual([`before\n\n${table}\n\nafter`]);
    expect((ui.getByRole("textbox", { name: "Note text" }) as HTMLTextAreaElement).value).toBe(
      `before\n\n${table}\n\nafter`
    );
    expect(ui.getByRole("status").textContent).toContain("Markdown source");
  });
});

// The whole path a note takes: the source tab's state, what is saved, and reopening it.
describe("persistence", () => {
  type Sections = StrataPageWithSections["sections"];

  function openTab(raw: Partial<Sections["raw_text"]>) {
    let current: Sections = buildDefaultStrataSections();

    current.raw_text = { ...current.raw_text, ...raw };
    let updates = 0;
    const importDraft = { current: null };

    function Host() {
      const [sections, setSections] = useState(current);
      const [selected, setSelected] = useState<string>();
      const extraction = usePageTextExtraction(ID, setSections);

      current = sections;

      return (
        <StrataSourceTab
          localOnlyMode
          reduceMotion
          pageId={ID}
          sections={sections}
          selected={selected}
          setSections={(next) => {
            updates++;
            setSections(next);
          }}
          setSelected={setSelected}
          sourceDocLayout="raw"
          adding={false}
          importDraft={importDraft}
          extraction={extraction}
          onAddReady={() => {}}
          onAddSources={() => {}}
        />
      );
    }

    return { ui: render(<Host />), saved: () => current, updates: () => updates };
  }

  const stored = (body: string) => ({
    content: `--- Source 1: T [user_text] ---\n${body}\n`,
    contentJson: {
      textSources: [
        { id: ID, kind: "user_text", title: "T", body, createdAt: "2026-12-01T00:00:00.000Z" },
      ],
      notepadBlocksByNoteId: { [ID]: [text(body)] },
      generationContext: { keep: true },
    },
  });

  test("a legacy plain text page opens untouched", async () => {
    const { ui, updates } = openTab({ content: "old * plain & text\nsecond line" });

    expect((await noteEditor(ui)).getText()).toContain("old * plain & text");
    expect(updates()).toBe(0);
  });

  test("an edit reaches the stored blocks and generation input, and reopens the same", async () => {
    const { ui, saved } = openTab(stored("R&D notes\n\n- a_b\n- c"));

    type(await noteEditor(ui), " done", "end");
    const body = "R&D notes\n\n- a_b\n- c done";
    const { raw_text } = saved();

    expect(raw_text.content).toBe(`--- Source 1: T [user_text] ---\n${body}\n`);
    expect(generationSnapshot(saved()).raw_text).toContain(body);
    expect(raw_text.contentJson?.generationContext).toEqual({ keep: true });

    const reopened = readSources(JSON.parse(JSON.stringify(raw_text)));

    expect(reopened.nodes[0]?.body).toBe(body);
    expect(blocksForSource(reopened.nodes[0]!, reopened)).toEqual([text(body)]);
  });

  test("a full page refuses the edit without losing what is stored", async () => {
    const paragraph = `${"word ".repeat(20)}end`;
    const count = Math.floor((STRATA_TEXT_SOURCE_BODY_MAX - 60) / (paragraph.length + 2));
    const bodies = [0, 1, 2].map(() =>
      Array(Math.floor(count / 3))
        .fill(paragraph)
        .join("\n\n")
    );
    const ids = [ID, ID_2, LINK];
    const room = STRATA_TEXT_SOURCE_BODY_MAX;
    const { ui, saved } = openTab({
      content: "x".repeat(10),
      contentJson: {
        textSources: ids.map((id, index) => ({
          id,
          kind: "user_text",
          title: "",
          body: bodies[index],
          createdAt: "2026-12-01T00:00:00.000Z",
        })),
      },
    });
    const editor = await noteEditor(ui);
    const before = editor.getText();

    type(editor, "y".repeat(2_000), "end");
    expect(editor.getText()).toBe(before);
    expect(saved().raw_text.content.length).toBeLessThanOrEqual(room);
  });

  test("New source puts the caret in the note", async () => {
    const { ui } = openTab(stored("existing"));

    await noteEditor(ui);
    fireEvent.click(ui.getAllByRole("button", { name: "New source" })[0]!);
    await waitFor(async () => {
      const editor = await noteEditor(ui);

      expect(editor.isEmpty).toBe(true);
      expect(editor.view.dom.contains(document.activeElement)).toBe(true);
    });
  });
});
