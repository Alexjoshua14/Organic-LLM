import type { Editor } from "@tiptap/core";

import { handleEditorLineShortcut } from "./commands";

/**
 * Keys that edit Markdown the same way on every surface. Returns true when it handled the key.
 * Enter's own meaning (send, or a new paragraph) stays with the surface, which also decides when
 * a ``` line opens or closes a code block (`handleEditorCodeFenceEnter`).
 */
export function handleMarkdownEditingKey(
  editor: Editor,
  event: Pick<KeyboardEvent, "key" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey">
): boolean {
  if (event.key === "Enter" && event.shiftKey) {
    const { parent } = editor.state.selection.$from;

    // HardBreak's default Shift+Enter first tries exitCode; keep it inside code instead.
    if (parent.type.spec.code) {
      editor.commands.newlineInCode();

      return true;
    }
    // A heading is a single line: Shift+Enter leaves it for a plain paragraph.
    if (parent.type.name === "heading") {
      editor.chain().splitBlock().setParagraph().run();

      return true;
    }
  }
  if (event.key === " " && !event.metaKey && !event.ctrlKey && !event.altKey) {
    return handleEditorLineShortcut(editor);
  }

  return false;
}
