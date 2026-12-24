import type { AnyExtension } from "@tiptap/core";

import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";

import { MarkdownCodeBlock } from "./code-block-editor";
import { EditableCodeDelimiters, EditorCodeHighlight } from "./code-editing";

/**
 * The Markdown document every formatted editor shares: its schema, code editing and serializer.
 * Surfaces add their own behaviour (placeholder, limits, app commands) after these.
 */
export function markdownExtensions({ underline = true } = {}): AnyExtension[] {
  return [
    StarterKit.configure({
      codeBlock: false,
      link: { openOnClick: false },
      ...(underline ? {} : { underline: false as const }),
    }),
    MarkdownCodeBlock,
    EditableCodeDelimiters,
    EditorCodeHighlight,
    Markdown,
  ];
}
