import { afterEach, describe, expect, test } from "bun:test";
import { Editor } from "@tiptap/core";

import { ComposerCodeBlock } from "@/components/chat/core-input/editor/code-block-editor";
import {
  EDITOR_COMMANDS,
  matchingEditorCommands,
} from "@/components/chat/core-input/editor/editor-model";
import { MarkdownCodeBlock } from "@/components/shared/markdown-editor/code-block-editor";
import {
  MARKDOWN_COMMANDS,
  matchingMarkdownCommands,
} from "@/components/shared/markdown-editor/commands";
import { handleMarkdownEditingKey } from "@/components/shared/markdown-editor/editing-keys";
import { markdownExtensions } from "@/components/shared/markdown-editor/extensions";
import { MarkdownLinkInput } from "@/components/shared/markdown-editor/link-input";

const editors: Editor[] = [];

function createEditor(content: string, extra: (typeof MarkdownLinkInput)[] = []) {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: [...markdownExtensions(), ...extra],
    content,
    contentType: "markdown",
  });

  editors.push(editor);

  return editor;
}

const press = (editor: Editor, key: string, init: Partial<KeyboardEvent> = {}) =>
  handleMarkdownEditingKey(editor, {
    key,
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    ...init,
  });

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

describe("one Markdown core", () => {
  test("the composer uses the shared code block and commands, plus its own app commands", () => {
    expect(ComposerCodeBlock).toBe(MarkdownCodeBlock);
    expect(EDITOR_COMMANDS).toBe(MARKDOWN_COMMANDS);
    expect(matchingEditorCommands("")).toEqual(matchingMarkdownCommands(""));
    expect(
      matchingEditorCommands("b", [{ kind: "app", id: "btw", label: "By the way", hint: "Aside" }])
    ).toHaveLength(1);
  });

  // What CoreInput sends. The note's tidier writer must not change it.
  test("the editor's own Markdown output is unchanged", () => {
    const cases: [string, string][] = [
      ["**b** *i* ~~s~~ `c` [a](https://x.com)", "**b** *i* ~~s~~ `c` [a](https://x.com)"],
      ["AT&T and a_b", "AT&amp;T and a\\_b"],
      ["```ts\nx\n```\n\nafter", "```ts\nx\n```\n\nafter"],
      ["> q\n\n1. a\n2. b", "> q\n\n1. a\n2. b"],
    ];

    for (const [source, output] of cases) {
      expect(createEditor(source).getMarkdown().trimEnd()).toBe(output);
    }
  });

  test("code containing a fence gets a longer one instead of ending early", () => {
    const source = "````md\n```ts\nx\n```\n````";
    const editor = createEditor(source);

    expect(editor.getMarkdown().trimEnd()).toBe(source);
    editor.commands.setContent(editor.getMarkdown(), { contentType: "markdown" });
    expect(editor.state.doc.child(0).textContent).toBe("```ts\nx\n```");
  });
});

describe("shared editing keys", () => {
  test("Shift+Enter stays inside code", () => {
    const editor = createEditor("```ts\nx\n```");

    editor.commands.setTextSelection(1);
    expect(press(editor, "Enter", { shiftKey: true })).toBe(true);
    expect(editor.state.doc.child(0).textContent).toBe("\nx");
  });

  test("Shift+Enter leaves a heading for a paragraph", () => {
    const editor = createEditor("## Title");

    editor.commands.setTextSelection(6);
    expect(press(editor, "Enter", { shiftKey: true })).toBe(true);
    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
  });

  test("plain Enter, and Space with a modifier, are left to the surface", () => {
    const editor = createEditor("text");

    expect(press(editor, "Enter")).toBe(false);
    expect(press(editor, " ", { ctrlKey: true })).toBe(false);
  });
});

test("typing a Markdown link makes a link", () => {
  const editor = createEditor("see ", [MarkdownLinkInput]);

  editor.commands.setContent("<p>see [docs](https://x.com</p>");
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  const { from, to } = editor.state.selection;

  editor.view.someProp("handleTextInput", (handle) =>
    handle(editor.view, from, to, ")", () => editor.state.tr.insertText(")", from, to))
  );
  expect(editor.getMarkdown().trimEnd()).toBe("see [docs](https://x.com)");
  expect(editor.getText()).toBe("see docs");
});
