"use client";

import type { Editor } from "@tiptap/core";
import type { MarkdownCommand, SlashMatch } from "./commands";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Popover } from "radix-ui";

import { findEditorSlash, matchingMarkdownCommands, runMarkdownCommand } from "./commands";

import { cn } from "@/lib/utils";

/**
 * The `/` menu of Markdown formatting for an editor with no commands of its own. Focus stays in
 * the editor: pass its keys to `onKeyDown` before anything else and call `refresh` when the
 * document or the selection changes.
 */
export function useSlashMenu(editor: Editor | null) {
  const id = useId();
  const [slash, setSlash] = useState<SlashMatch | null>(null);
  const [active, setActive] = useState(0);
  const commands = slash ? matchingMarkdownCommands(slash.query) : [];
  const latest = useRef({ slash, active });

  latest.current = { slash, active };

  const refresh = useCallback((target: Editor) => {
    const next = findEditorSlash(target);

    setSlash((previous) =>
      previous?.from === next?.from && previous?.to === next?.to && previous?.query === next?.query
        ? previous
        : next
    );
    setActive(0);
  }, []);
  const close = useCallback(() => setSlash(null), []);

  const onKeyDown = useCallback((target: Editor, event: KeyboardEvent) => {
    const { slash: match, active: index } = latest.current;

    if (!match) return false;
    if (event.key === "Escape") {
      setSlash(null);
      // The menu is what Escape closed, not the dialog or panel around the editor.
      event.stopPropagation();

      return true;
    }
    const options = matchingMarkdownCommands(match.query);

    if (!options.length) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const step = event.key === "ArrowDown" ? 1 : -1;

      setActive((current) => (current + step + options.length) % options.length);

      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      runMarkdownCommand(target, match, options[index % options.length]!);
      setSlash(null);

      return true;
    }

    return false;
  }, []);

  const open = commands.length > 0;

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const { dom } = editor.view;

    if (open) {
      dom.setAttribute("aria-controls", id);
      dom.setAttribute("aria-activedescendant", `${id}-${active}`);
    } else {
      dom.removeAttribute("aria-controls");
      dom.removeAttribute("aria-activedescendant");
    }
  }, [editor, open, active, id]);

  const choose = (command: MarkdownCommand) => {
    if (editor && slash) runMarkdownCommand(editor, slash, command);
    setSlash(null);
  };

  const from = slash?.from;
  const anchor = useMemo(
    () => ({
      current: {
        getBoundingClientRect() {
          if (!editor || editor.isDestroyed || from === undefined) return new DOMRect();
          const { left, top, bottom } = editor.view.coordsAtPos(from);

          return new DOMRect(left, top, 0, bottom - top);
        },
      },
    }),
    [editor, from]
  );

  return { id, open, commands, active, anchor, choose, refresh, close, onKeyDown };
}

/** Opens at the caret. Focus stays in the editor throughout. */
export function SlashMenu({ menu }: { menu: ReturnType<typeof useSlashMenu> }) {
  return (
    <Popover.Root
      open={menu.open}
      onOpenChange={(next) => {
        if (!next) menu.close();
      }}
    >
      <Popover.Anchor virtualRef={menu.anchor} />
      <Popover.Portal>
        <Popover.Content
          align="start"
          aria-label="Formatting commands"
          className="z-50 max-h-(--radix-popover-content-available-height) w-64 overflow-y-auto overscroll-contain rounded-xl border border-border bg-popover p-inset-sm text-popover-foreground shadow-md outline-hidden"
          id={menu.id}
          role="listbox"
          side="bottom"
          onCloseAutoFocus={(event) => event.preventDefault()}
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          {menu.commands.map((command, index) => (
            <button
              key={command.id}
              aria-selected={menu.active === index}
              className={cn(
                "organic-focus flex min-h-11 w-full items-center justify-between gap-inline-sm rounded-lg px-inset-sm text-left text-sm",
                menu.active === index && "bg-muted"
              )}
              id={`${menu.id}-${index}`}
              role="option"
              tabIndex={-1}
              title={command.hint}
              type="button"
              onClick={() => menu.choose(command)}
              onMouseDown={(event) => event.preventDefault()}
            >
              <span>{command.label}</span>
              <span className="text-xs text-muted-foreground">/{command.id}</span>
            </button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
