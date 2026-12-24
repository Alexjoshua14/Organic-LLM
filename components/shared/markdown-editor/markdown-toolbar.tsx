"use client";

import type { Editor } from "@tiptap/core";

import { useEditorState } from "@tiptap/react";
import { Bold, FileCode2, Heading2, Italic, List, TextQuote } from "lucide-react";

import { applyMarkdownCommand } from "./commands";

import { Button } from "@/components/third-party/ui/button";

export type MarkdownView = "formatted" | "source";

/** The common formats. Numbered lists, code blocks and the rest are in the `/` menu. */
const FORMATS = [
  { name: "bold", label: "Bold", Icon: Bold },
  { name: "italic", label: "Italic", Icon: Italic },
  { name: "heading", label: "Heading", Icon: Heading2 },
  { name: "bulletList", label: "Bullet list", Icon: List },
  { name: "blockquote", label: "Quote", Icon: TextQuote },
] as const;

function toggle(editor: Editor, name: (typeof FORMATS)[number]["name"]) {
  const chain = editor.chain().focus();

  if (name === "bold") return chain.toggleBold().run();
  if (name === "italic") return chain.toggleItalic().run();
  if (name === "bulletList") return applyMarkdownCommand(chain, "list");
  if (editor.isActive(name))
    return name === "heading" ? chain.setParagraph().run() : chain.unsetBlockquote().run();

  return applyMarkdownCommand(chain, name === "heading" ? "heading" : "quote");
}

export function MarkdownToolbar({
  editor,
  view,
  onViewChange,
}: {
  /** The editor the buttons act on: the one last focused. Null shows only the view switch. */
  editor: Editor | null;
  view: MarkdownView;
  onViewChange: (view: MarkdownView) => void;
}) {
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) =>
      FORMATS.map(({ name }) => (current && !current.isDestroyed ? current.isActive(name) : false)),
  });

  return (
    <div className="flex shrink-0 items-center justify-between gap-inline-sm">
      <div aria-label="Text formatting" className="flex min-w-0 items-center" role="group">
        {view === "formatted" &&
          FORMATS.map(({ name, label, Icon }, index) => (
            <Button
              key={name}
              aria-label={label}
              aria-pressed={active?.[index] ?? false}
              className="size-11 rounded-full text-muted-foreground aria-pressed:bg-foreground/10 aria-pressed:text-foreground"
              disabled={!editor}
              size="icon"
              title={label}
              type="button"
              variant="ghost"
              onClick={() => editor && toggle(editor, name)}
              // Keep the selection, and the keyboard on a phone.
              onMouseDown={(event) => event.preventDefault()}
            >
              <Icon aria-hidden />
            </Button>
          ))}
      </div>
      <Button
        aria-label="Markdown source"
        aria-pressed={view === "source"}
        className="size-11 shrink-0 rounded-full text-muted-foreground aria-pressed:bg-foreground/10 aria-pressed:text-foreground"
        size="icon"
        title="Markdown source"
        type="button"
        variant="ghost"
        onClick={() => onViewChange(view === "source" ? "formatted" : "source")}
      >
        <FileCode2 aria-hidden />
      </Button>
    </div>
  );
}
