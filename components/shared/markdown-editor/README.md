# Shared Markdown editing

One Markdown editing core for every surface that writes Markdown. CoreInput and Strata notes both
use it, so a fix to formatting, code blocks or shortcuts reaches both.

| File | Holds |
|---|---|
| `extensions.ts` | `markdownExtensions()`: the schema, code highlighting and Markdown parser |
| `commands.ts`, `editing-keys.ts` | Formatting commands, line shortcuts, `/` matching, fences, list and code keys |
| `code-editing.ts`, `code-block-editor.tsx` | Editable code blocks and inline code |
| `markdown-document.ts` | What a kept document needs: a support check, and writing back only what changed |
| `markdown-field.tsx`, `markdown-toolbar.tsx`, `slash-menu.tsx` | A field with formatted and source views |

**A composer** uses the first three rows and adds its own sending, attachments and app commands
(`components/chat/core-input/editor/`). Keep chat behaviour there.

**A document** uses `MarkdownField`. It takes and returns a plain string, so storage never changes:

- Opening, focusing or switching views never writes. An edit rewrites only the block it is in.
- Text the formatted view would lose (tables, HTML, images, task lists, reference links, footnotes,
  math, front matter) opens as source, with the reason. So does a single block over
  `FORMATTED_BLOCK_MAX_LENGTH`.
- Edits are reported at once, with no delay, so saving on leave has the latest text. `onChange` can
  return `false` to refuse an edit, and the field goes back to the last accepted text.

Adding syntax means adding its extension, then removing its case from `findUnsupported` with a
round-trip test in `tests/unit/markdown-document.test.ts`.

Tests: `tests/unit/markdown-*.test.ts`, `tests/unit/strata-markdown-note.test.tsx`, and
`tests/e2e/strata-markdown-note.spec.ts` (real browser, no server or account).
