import type { Editor } from "@tiptap/core";
import type { render } from "./render";

import { act, waitFor } from "@testing-library/react";
import { expect } from "bun:test";

import { installBrowserMedia } from "./browser-media";

type Ui = Pick<ReturnType<typeof render>, "getByRole">;

/** jsdom has no layout; the editor and its slash menu only need somewhere to sit. */
class Rect {
  constructor(
    readonly x = 0,
    readonly y = 0,
    readonly width = 0,
    readonly height = 0
  ) {}
  left = 0;
  top = 0;
  right = 0;
  bottom = 0;
  toJSON() {}
}

/** What the formatted Markdown field needs from a browser. Returns the cleanup. */
export function installMarkdownEditorDom() {
  const restore = installBrowserMedia();

  Object.assign(globalThis, { DOMRect: Rect });
  Object.assign(window.Range.prototype, {
    getClientRects: () => [new Rect()],
    getBoundingClientRect: () => new Rect(),
  });

  return () => {
    Reflect.deleteProperty(globalThis, "DOMRect");
    Reflect.deleteProperty(window.Range.prototype, "getClientRects");
    Reflect.deleteProperty(window.Range.prototype, "getBoundingClientRect");
    restore();
  };
}

/** The live editor behind a formatted field, once it has started. */
export async function noteEditor(ui: Ui, name = "Note text"): Promise<Editor> {
  let editor: Editor | undefined;

  await waitFor(() => {
    const field = ui.getByRole("textbox", { name });

    editor = (field as unknown as { editor?: Editor }).editor;
    expect(Boolean(editor)).toBe(true);
  });

  return editor!;
}

/** Type at the caret, or first move it to the edge of the last (or first) line of text. */
export const typeInEditor = (editor: Editor, value: string, at?: "start" | "end") =>
  act(() => {
    if (at === "start") editor.commands.setTextSelection(1);
    if (at === "end") {
      let end = 1;

      editor.state.doc.descendants((node, pos) => {
        if (node.isText) end = pos + node.nodeSize;
      });
      editor.commands.setTextSelection(end);
    }
    editor.view.dispatch(editor.state.tr.insertText(value));
  });
