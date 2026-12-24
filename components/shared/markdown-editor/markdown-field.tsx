"use client";

import type { Editor } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import type { Ref } from "react";
import type { MarkdownView } from "./markdown-toolbar";

import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { Slice } from "@tiptap/pm/model";
import { EditorContent, useEditor } from "@tiptap/react";
import { Placeholder } from "@tiptap/extensions";

import { handleEditorCodeFenceEnter } from "./commands";
import { handleMarkdownEditingKey } from "./editing-keys";
import { MarkdownLinkInput } from "./link-input";
import {
  checkMarkdownSupport,
  documentExtensions,
  FILE_PATH_REASON,
  openMarkdownDocument,
  parseMarkdown,
} from "./markdown-document";
import { SlashMenu, useSlashMenu } from "./slash-menu";
import "@/components/chat/core-input/editor/composer-editor.css";
import "./markdown-field.css";

import { Button } from "@/components/third-party/ui/button";
import { cn } from "@/lib/utils";

export type MarkdownFieldHandle = { focus: () => void };

export type MarkdownFieldProps = {
  ref?: Ref<MarkdownFieldHandle>;
  /** The text as Markdown. It is only ever changed by an edit, never by opening it. */
  value: string;
  /** Return false to refuse an edit (a full page); the field goes back to the accepted text. */
  onChange: (markdown: string) => boolean | void;
  /** The view asked for. Text that formatted editing cannot hold stays in source regardless. */
  view: MarkdownView;
  "aria-label": string;
  placeholder?: string;
  className?: string;
  /** Backspace in an empty field. Return true to take the key. */
  onBackspaceEmpty?: () => boolean;
  /** The live editor when it takes focus; null when it goes away or source takes focus. */
  onActive?: (editor: Editor | null) => void;
};

/**
 * One Markdown text, edited formatted or as source, that owns nothing but the text: no sending,
 * attachments or app commands. The value stays a plain string for whoever stores it.
 */
export function MarkdownField({ ref, value, onChange, view, ...rest }: MarkdownFieldProps) {
  const [opened, setOpened] = useState(() => ({
    source: value,
    support: checkMarkdownSupport(value),
    view,
    key: 0,
  }));
  const sent = useRef<string[]>([]);
  const lastValue = useRef(value);
  const field = useRef<MarkdownFieldHandle>(null);
  const refocus = useRef(false);
  const reopen = (source: string) =>
    setOpened(({ key }) => ({ source, support: checkMarkdownSupport(source), view, key: key + 1 }));

  // Returning to the formatted view reads whatever the source has become.
  if (opened.view !== view) {
    if (view === "formatted") reopen(value);
    else setOpened({ ...opened, view });
  }

  useImperativeHandle(ref, () => ({ focus: () => field.current?.focus() }), []);

  // A value this field did not send came from outside and replaces the document. Sent values are
  // remembered until they come back, so a render that lags behind typing is not taken for one.
  useLayoutEffect(() => {
    if (value === lastValue.current) return;
    lastValue.current = value;
    const own = sent.current.lastIndexOf(value);

    if (own >= 0) sent.current.splice(0, own + 1);
    else {
      sent.current = [];
      reopen(value);
    }
  });

  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    field.current?.focus();
  }, [opened]);

  const change = (next: string) => {
    sent.current.push(next);
    if (onChange(next) !== false) return true;
    sent.current.pop();

    return false;
  };
  const openHere = (source: string) => {
    refocus.current = true;
    reopen(source);
  };

  if (view === "formatted" && opened.support.ok) {
    return (
      <FormattedField
        key={opened.key}
        ref={field}
        source={opened.source}
        onChange={change}
        onOpenSource={(source) => {
          if (change(source)) openHere(source);
        }}
        {...rest}
      />
    );
  }

  return (
    <SourceField
      ref={field}
      reason={view === "formatted" && !opened.support.ok ? opened.support.reason : null}
      value={value}
      onChange={change}
      onRetry={() => openHere(value)}
      {...rest}
    />
  );
}

type FieldProps = Pick<
  MarkdownFieldProps,
  "aria-label" | "placeholder" | "className" | "onBackspaceEmpty" | "onActive"
> & {
  ref: Ref<MarkdownFieldHandle>;
  /** False when the edit was refused. */
  onChange: (markdown: string) => boolean;
};

/** Stands in for pasted source while the text around it is written; private use, never typed. */
const PASTE_MARK = "\ue000";
/** Clipboard HTML the schema would flatten. Its plain text keeps more. */
const FLATTENED_HTML = /<(?:table|img|picture|video|iframe|input)\b/i;

/** Pasted Markdown as a slice: paragraphs join the text around them, other blocks stand alone. */
function markdownSlice(editor: Editor, text: string) {
  const { content } = editor.schema.nodeFromJSON(parseMarkdown(text));

  return new Slice(
    content,
    content.firstChild?.type.name === "paragraph" ? 1 : 0,
    content.lastChild?.type.name === "paragraph" ? 1 : 0
  );
}

function FormattedField({
  ref,
  source,
  onChange,
  onOpenSource,
  "aria-label": label,
  placeholder = "",
  className,
  onBackspaceEmpty,
  onActive,
}: FieldProps & { source: string; onOpenSource: (source: string) => void }) {
  const hintId = useId();
  const [document_] = useState(() => openMarkdownDocument(source));
  const [extensions] = useState(() => [
    ...documentExtensions(),
    MarkdownLinkInput,
    Placeholder.configure({ placeholder: () => latest.current.placeholder }),
  ]);
  const written = useRef(source);
  const accepted = useRef<EditorState | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const focusWhenReady = useRef(false);
  const leave = useRef(false);
  const handlers = { onChange, onOpenSource, onBackspaceEmpty, onActive, placeholder };
  const latest = useRef(handlers);

  latest.current = handlers;

  const paste = (target: Editor, text: string) => {
    const support = checkMarkdownSupport(text);

    if (support.ok) {
      target.view.dispatch(
        target.state.tr
          .replaceSelection(markdownSlice(target, text))
          .setMeta("paste", true)
          .scrollIntoView()
      );

      return;
    }
    if (support.reason === FILE_PATH_REASON && !text.trim().includes("\n")) {
      target.view.dispatch(
        target.state.tr.insertText(text).setMeta("paste", true).scrollIntoView()
      );

      return;
    }
    // Formatting would lose part of it. Put the text in as it is and carry on in source.
    const inline = !text.trim().includes("\n");
    const marked = document_.serialize(target.state.tr.insertText(PASTE_MARK).doc);
    const at = marked.indexOf(PASTE_MARK);
    const before = marked.slice(0, at);
    const after = marked.slice(at + 1);
    const gap = (side: string) => (inline || !side.trim() ? "" : "\n\n");

    latest.current.onOpenSource(
      inline
        ? before + text + after
        : before.trimEnd() + gap(before) + text.trim() + gap(after) + after.trimStart()
    );
  };

  const editor = useEditor({
    extensions,
    content: document_.content,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    onTransaction: ({ editor: target, transaction }) => {
      if (!transaction.docChanged) accepted.current = target.state;
    },
    onUpdate: ({ editor: target }) => {
      const next = document_.serialize(target.state.doc);

      if (next !== written.current) {
        if (!latest.current.onChange(next)) {
          // Refused: show the text that is stored, with its own caret and undo history.
          if (accepted.current) target.view.updateState(accepted.current);
          menu.refresh(target);

          return;
        }
        written.current = next;
      }
      accepted.current = target.state;
      menu.refresh(target);
    },
    onSelectionUpdate: ({ editor: target }) => menu.refresh(target),
    onFocus: ({ editor: target }) => latest.current.onActive?.(target),
    onBlur: () => {
      leave.current = false;
      menu.close();
    },
    editorProps: {
      attributes: {
        class: "editor-surface organic-code editor-text-focus organic-lumen-field rounded-xl",
        role: "textbox",
        "aria-describedby": hintId,
        "aria-label": label,
        "aria-multiline": "true",
        spellcheck: "true",
      },
      handleDOMEvents: {
        // Tab indents inside code and lists, so Escape then Tab is the way out for a keyboard.
        keydown: (view, event) => {
          const { $from, $to } = view.state.selection;
          const inCode = Boolean($from.parent.type.spec.code);
          const list = $from.blockRange($to, (node) => node.firstChild?.type.name === "listItem");

          if (event.key === "Tab" && (inCode || list)) {
            // Shift+Tab outdents a nested item. At the top level it would unlist, so it leaves.
            const nested =
              list && list.depth > 1 && $from.node(list.depth - 1).type.name === "listItem";
            const leaving = leave.current || (event.shiftKey && !inCode && !nested);

            leave.current = false;
            if (leaving) return true;
            // Indenting a selection that runs past the code would pull the rest into it.
            if (inCode && !$from.sameParent($to)) {
              event.preventDefault();

              return true;
            }
          }
          if (event.key !== "Shift")
            leave.current = event.key === "Escape" && Boolean(inCode || list);

          return false;
        },
        pointerdown: () => {
          leave.current = false;

          return false;
        },
      },
      handleKeyDown: (view, event) => {
        const target = editorRef.current;

        if (!target || event.isComposing || view.composing) return false;
        if (menu.onKeyDown(target, event)) return true;
        if (handleMarkdownEditingKey(target, event)) return true;
        if (event.key === "Enter" && !event.shiftKey && !event.metaKey && !event.ctrlKey)
          return handleEditorCodeFenceEnter(target);
        // Only a plain empty first line: Backspace in an empty list or quote undoes that instead.
        const { $from } = target.state.selection;

        if (
          event.key === "Backspace" &&
          target.isEmpty &&
          $from.depth === 1 &&
          $from.index(0) === 0 &&
          $from.parent.type.name === "paragraph"
        )
          return latest.current.onBackspaceEmpty?.() ?? false;

        return false;
      },
      handlePaste: (view, event) => {
        const target = editorRef.current;
        const text = event.clipboardData?.getData("text/plain").replace(/\r\n?/g, "\n") ?? "";
        const html = event.clipboardData?.getData("text/html") ?? "";

        if (!target || !text.trim() || view.state.selection.$from.parent.type.spec.code)
          return false;
        // Rich text and a lone address already paste well.
        if ((html && !FLATTENED_HTML.test(html)) || /^\S+:\/\/\S+$/.test(text.trim())) return false;
        paste(target, text);

        return true;
      },
    },
  });
  const menu = useSlashMenu(editor);

  editorRef.current = editor;

  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        if (editorRef.current) editorRef.current.commands.focus("end");
        else focusWhenReady.current = true;
      },
    }),
    []
  );

  useLayoutEffect(() => {
    if (!editor) return;
    document_.attach(editor.state.doc);
    accepted.current = editor.state;
    if (focusWhenReady.current) editor.commands.focus("end");

    return () => latest.current.onActive?.(null);
  }, [editor, document_]);

  useEffect(() => {
    editor?.view.dom.setAttribute("aria-label", label);
  }, [editor, label]);

  return (
    // `relative` keeps the hidden hint inside whatever scrolls the note.
    <div
      className={cn("organic-composer markdown-field relative flex flex-col", className)}
      data-markdown-view="formatted"
    >
      {editor ? (
        <EditorContent className="flex grow flex-col" editor={editor} />
      ) : (
        // The text itself until the editor starts, so an opened note never flashes empty.
        <div aria-hidden className="editor-surface grow rounded-xl">
          {source}
        </div>
      )}
      <span className="sr-only" id={hintId}>
        Type / for formatting. In a list or code block, press Escape then Tab to move on.
      </span>
      <SlashMenu menu={menu} />
    </div>
  );
}

function SourceField({
  ref,
  value,
  reason,
  onChange,
  onRetry,
  "aria-label": label,
  placeholder,
  className,
  onBackspaceEmpty,
  onActive,
}: FieldProps & { value: string; reason: string | null; onRetry: () => void }) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const noticeId = useId();

  useImperativeHandle(ref, () => ({ focus: () => textarea.current?.focus() }), []);

  return (
    <div className={cn("markdown-field flex flex-col", className)} data-markdown-view="source">
      {reason && (
        <div className="flex flex-wrap items-center gap-inline-sm px-inset-sm text-sm text-muted-foreground">
          <p id={noticeId} role="status">
            Showing Markdown source. The formatted view can’t keep {reason}.
          </p>
          <Button
            className="min-h-11 rounded-full"
            size="sm"
            type="button"
            variant="ghost"
            onClick={onRetry}
          >
            Try formatted view
          </Button>
        </div>
      )}
      <textarea
        ref={textarea}
        aria-describedby={reason ? noticeId : undefined}
        aria-label={label}
        className="organic-lumen-field field-sizing-content block min-h-24 w-full shrink-0 grow resize-none rounded-xl bg-transparent p-inset-sm font-mono text-base leading-7 text-foreground placeholder:text-muted-foreground"
        placeholder={placeholder}
        rows={3}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        onFocus={() => onActive?.(null)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.key !== "Backspace" || value) return;
          if (onBackspaceEmpty?.()) event.preventDefault();
        }}
      />
    </div>
  );
}
