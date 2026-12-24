import type { Editor } from "@tiptap/core";
import type { MarkdownCommand, SlashMatch } from "@/components/shared/markdown-editor/commands";

import {
  matchingMarkdownCommands,
  runMarkdownCommand,
} from "@/components/shared/markdown-editor/commands";

/*
 * The chat composer's layer over the shared Markdown core: draft fixtures for the lab, and the
 * commands a surface runs on send (`/btw`). The formatting itself lives in the core.
 */
export {
  MARKDOWN_COMMANDS as EDITOR_COMMANDS,
  findEditorSlash,
  handleEditorCodeFenceEnter,
  handleEditorLineShortcut,
} from "@/components/shared/markdown-editor/commands";
export type { MarkdownCommand, SlashMatch };

export const EDITOR_FIXTURES = {
  empty: "",
  short: "Help me think this through.",
  markdown:
    "Compare **two approaches** to `useChat`.\n\n- Keep the draft stable\n- Preserve selection on mobile\n\n```ts\nconst draft = 'A thought in progress';\n```\n\n> What would make this simpler?",
  long: Array.from(
    { length: 24 },
    (_, index) =>
      `Paragraph ${index + 1}: A longer thought with **emphasis**, an inline \`value\`, and enough text to exercise wrapping, scrolling, selection, and editing on a phone.`
  ).join("\n\n"),
} as const;

/**
 * A command CoreInput runs instead of sending (`/btw`). Choosing it writes `/name ` so the rest
 * of the draft becomes its argument; sending runs it.
 */
export type AppCommand = { kind: "app"; id: string; label: string; hint: string };
export type EditorCommand = MarkdownCommand | AppCommand;

/** A command only runs when the draft starts with it, so it is offered only on the first line. */
function startsDraft(match: SlashMatch) {
  return !match.split && match.from <= 1;
}

/**
 * The commands for a slash query: CoreInput's commands first (only at the start of the draft),
 * then Markdown formatting.
 */
export function matchingEditorCommands(
  query: string,
  appCommands: readonly AppCommand[] = [],
  match?: SlashMatch | null
): EditorCommand[] {
  const apps = !match || startsDraft(match) ? appCommands : [];

  return [
    ...apps.filter((command) => command.id.startsWith(query)),
    ...matchingMarkdownCommands(query),
  ];
}

export function runEditorCommand(editor: Editor, match: SlashMatch, command: EditorCommand) {
  if (command.kind === "app") {
    return editor
      .chain()
      .focus()
      .insertContentAt({ from: match.from, to: match.to }, `/${command.id} `)
      .run();
  }

  return runMarkdownCommand(editor, match, command);
}
