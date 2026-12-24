import { afterEach, describe, expect, test } from "bun:test";
import { Editor } from "@tiptap/core";

import { markdownExtensions } from "@/components/shared/markdown-editor/extensions";
import {
  checkMarkdownSupport,
  openMarkdownDocument,
} from "@/components/shared/markdown-editor/markdown-document";

const editors: Editor[] = [];

function open(source: string) {
  const document_ = openMarkdownDocument(source);
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: markdownExtensions(),
    content: document_.content,
  });

  editors.push(editor);
  document_.attach(editor.state.doc);

  return { editor, text: () => document_.serialize(editor.state.doc) };
}

/** Type at the end of the first text that contains `needle`. */
function typeAfter(editor: Editor, needle: string, added: string) {
  let at = -1;

  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text!.includes(needle))
      at = pos + node.text!.indexOf(needle) + needle.length;
  });
  expect(at).toBeGreaterThan(-1);
  editor.view.dispatch(editor.state.tr.insertText(added, at));
}

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

const SUPPORTED: Record<string, string> = {
  emphasis: "**b** *i* __b2__ _i2_ ***bi*** ~~s~~ `c`",
  links: '[a](https://x.com) [t](https://x.com "Title") <https://y.com> https://z.com',
  "relative links": "[x](./file.md) [m](mailto:a@b.c) [h](#frag)",
  "bold link": "**[a](https://x.com)**",
  "nested bullets": "- a\n- b\n  - c\n\nafter",
  "star bullets": "* a\n* b",
  "loose bullets": "- a\n\n- b",
  "numbered from three": "3. a\n4. b",
  "mixed lists": "1. a\n   - b\n   - c\n2. d",
  "list with a second paragraph": "- a\n\n  second",
  quote: "> a\n> b\n>\n> c",
  "nested quote": "> a\n>\n> > b",
  callout: "> [!NOTE]\n> hey",
  headings: "# a\n\n## b\n\n###### c",
  "setext heading": "Title\n===\n\nbody",
  "fenced code": "```ts\nconst a = `x`;\n\n  y && z\n```",
  "code holding a fence": "````md\n```ts\nx\n```\n````",
  "tilde code": "~~~\na\n~~~",
  divider: "a\n\n---\n\nb",
  "single newlines": "line one\nline two\nline three",
  "hard breaks": "a  \nb\\\nc",
  "blank lines": "a\n\n\n\nb\n\n\n\n\n\nc",
  "plain prose": "AT&T costs <3 & 2 * 3 * 4, see a_b_c [draft] #tag $5 ~ $6 | x",
  directives: ':::note\nhi\n:::\n\n::card{ a="b" }',
  "windows newlines": "a\r\nb\r\n\r\nc",
  empty: "",
};

describe("support check", () => {
  for (const [name, source] of Object.entries(SUPPORTED)) {
    test(`formats ${name}`, () => {
      expect(checkMarkdownSupport(source)).toEqual({ ok: true });
    });
  }

  const UNSUPPORTED: [string, string][] = [
    ["| a | b |\n|---|---|\n| 1 | 2 |", "tables"],
    ["<div>hi</div>", "HTML"],
    ["text <kbd>K</kbd>", "HTML"],
    ["a\n\n<!-- keep -->\n\nb", "HTML"],
    ["![alt](https://x.com/a.png)", "images"],
    ["> - ![alt](https://x.com/a.png)", "images"],
    ["- [ ] todo\n- [x] done", "task lists"],
    ["[a][r]\n\n[r]: https://x.com", "reference links or footnotes"],
    ["x[^1]\n\n[^1]: note", "reference links or footnotes"],
    ["---\ntitle: x\n---\n\nbody", "front matter"],
    ["$$\nx \\\\ y\n$$", "math"],
    ["so $\\{x\\}$ holds", "math"],
  ];

  for (const [source, reason] of UNSUPPORTED) {
    test(`keeps ${reason} in source: ${JSON.stringify(source.slice(0, 24))}`, () => {
      expect(checkMarkdownSupport(source)).toEqual({ ok: false, reason });
    });
  }

  test("a long note is fine; one enormous block is edited as source", () => {
    const paragraph = "word ".repeat(200);

    expect(checkMarkdownSupport(Array(100).fill(paragraph).join("\n\n")).ok).toBe(true);
    expect(checkMarkdownSupport(Array(100).fill(paragraph).join("\n"))).toEqual({
      ok: false,
      reason: "a single passage this long",
    });
  });

  test("syntax shown inside code is not mistaken for the real thing", () => {
    expect(
      checkMarkdownSupport("Use `<div>` and `$$x$$`.\n\n```html\n<table></table>\n| a |\n```").ok
    ).toBe(true);
  });
});

describe("source preservation", () => {
  for (const [name, source] of Object.entries(SUPPORTED)) {
    test(`opening leaves ${name} byte for byte`, () => {
      const { editor, text } = open(source);

      editor.commands.focus("end");
      expect(text()).toBe(source);
    });

    test(`an edit elsewhere leaves ${name} alone`, () => {
      const { editor, text } = open(`Edit me\n\n${source}`);

      typeAfter(editor, "Edit me", "!");
      expect(text()).toBe(`Edit me!\n\n${source.replaceAll("\r\n", "\n")}`.trimEnd());
    });
  }

  test("undoing back to the opened document returns the exact source", () => {
    const source = "* one\n* two\n\n__bold__ and AT&T\n";
    const { editor, text } = open(source);

    typeAfter(editor, "two", " more");
    expect(text()).toContain("two more");
    editor.commands.undo();
    expect(text()).toBe(source);
  });

  test("deleting a block keeps its neighbours' source", () => {
    const { editor, text } = open("* one\n\ndrop me\n\n__bold__");
    const start = editor.state.doc.child(0).nodeSize;

    editor.view.dispatch(editor.state.tr.delete(start, start + editor.state.doc.child(1).nodeSize));
    expect(text()).toBe("* one\n\n__bold__");
  });
});

describe("writing an edited block", () => {
  test("prose is not littered with entities or escapes", () => {
    const { editor, text } = open("AT&T, a_b_c, 2 * 3 * 4 and [draft] at https://z.com");

    typeAfter(editor, "AT&T", " Inc");
    expect(text()).toBe("AT&T Inc, a_b_c, 2 * 3 * 4 and [draft] at https://z.com");
  });

  test("blank lines stay blank lines", () => {
    const { editor, text } = open("a");

    editor.commands.setContent({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "a" }] },
        { type: "paragraph" },
        { type: "paragraph" },
        { type: "paragraph", content: [{ type: "text", text: "b" }] },
        { type: "paragraph" },
      ],
    });
    expect(text()).toBe("a\n\n\n\n\n\nb");
  });

  // Text that looks like Markdown but was typed as text must come back as that text.
  for (const literal of [
    "*x*",
    "<div>",
    "1. a",
    "# h",
    "- a",
    "> q",
    "---",
    "`x",
    "&amp;",
    "\\*",
    "[x](y)",
    "~~x~~",
    "<!-- c -->",
    "![a](b)",
    "    indented",
    "[r]: https://x.com",
  ]) {
    test(`literal ${JSON.stringify(literal)} survives being saved and reopened`, () => {
      const { editor, text } = open("start");

      editor.commands.setContent({
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: literal }] }],
      });
      const saved = text();
      const again = open(saved);

      expect(checkMarkdownSupport(saved)).toEqual({ ok: true });
      expect(again.editor.state.doc.childCount).toBe(1);
      expect(again.editor.state.doc.child(0).type.name).toBe("paragraph");
      expect(again.editor.getText()).toBe(literal.trimStart());
    });
  }

  test("code holding a fence is wrapped in a longer one", () => {
    const code = "```ts\nx\n```";
    const { editor, text } = open("start");

    editor.commands.setContent({
      type: "doc",
      content: [
        { type: "codeBlock", attrs: { language: "md" }, content: [{ type: "text", text: code }] },
      ],
    });
    expect(text()).toBe("````md\n```ts\nx\n```\n````");
    expect(open(text()).editor.state.doc.child(0).textContent).toBe(code);
  });

  test("editing every block of a formatted note keeps its structure", () => {
    const source =
      "# Title\n\nSome **bold**, *soft* and [linked](https://x.com) text\n\n- one\n- two\n\n> quoted\n\n```ts\nconst a = 1;\n```";
    const { editor, text } = open(source);

    for (const word of ["Title", "Some ", "one", "quoted", "a = 1;"]) typeAfter(editor, word, "·");
    expect(text()).toBe(
      "# Title·\n\nSome ·**bold**, *soft* and [linked](https://x.com) text\n\n- one·\n- two\n\n> quoted·\n\n```ts\nconst a = 1;·\n```"
    );
  });
});
