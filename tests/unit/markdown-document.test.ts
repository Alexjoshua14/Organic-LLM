import { afterEach, describe, expect, test } from "bun:test";
import { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import {
  checkMarkdownSupport,
  documentExtensions,
  openMarkdownDocument,
} from "@/components/shared/markdown-editor/markdown-document";

const editors: Editor[] = [];

function open(source: string) {
  const document_ = openMarkdownDocument(source);
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: documentExtensions(),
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
  "emphasis inside emphasis": "**very *important* thing** and ***both* bold** ~~a **b** c~~",
  "lines that start with a letter and a dot":
    "Dr. Who\n\nCapital?\na. Paris\nb) Rome\n\nJ. Smith, *Soil*\n\n```\na. code\n```",
  "lettered lines in items, quotes and headings":
    "- Question?\n  a. Paris\n  b. Rome\n- Seen by\n  Dr. Who\n\nx\n\n> Dr. Who said\n> hi\n\nDr. Who\n===",
  "code that wraps onto a letter and a dot": "Call `sum(a,\nb) + c` here, `one\na. two` now",
  "bold beside a path in code":
    "**Note:** keys are in `C:\\Users\\me\\.ssh` now\n\n**Regex** `a:\\*`\n\n- **Path**\n\n  ```\n  C:\\Users\\.ssh\n  ```",
  "a regular expression in an item": "- match `[^abc]` now",
  "escaped dollars": "\\$10 for team\\_a, \\$20 for team\\_b",
  "a full link before more text": "[https://x.com/a](https://x.com/a)然后 ok",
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

  test("syntax Tiptap would show as plain text stays in source", () => {
    expect(checkMarkdownSupport("- a\n\n  1. x\n  2. b\n\n     *c*").ok).toBe(false);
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

type Json = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: Json[];
  text?: string;
  marks?: Json[];
};

const words = (text: string, ...marks: string[]): Json => ({
  type: "text",
  text,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const BREAK: Json = { type: "hardBreak" };
const p = (...content: Json[]): Json => ({ type: "paragraph", ...(content.length && { content }) });
const li = (...content: Json[]): Json => ({ type: "listItem", content });
const ul = (...content: Json[]): Json => ({ type: "bulletList", content });
const quote = (...content: Json[]): Json => ({ type: "blockquote", content });

/** Save a document built in the editor, open the result, and return both. */
function saveAndReopen(...content: Json[]) {
  const { editor, text } = open("start");

  editor.commands.setContent({ type: "doc", content });
  const saved = text();

  return { saved, support: checkMarkdownSupport(saved), before: editor, after: open(saved).editor };
}

/** Text, structure and marks, spelled out so it does not lean on the code under test. */
function shape(editor: Editor) {
  const lines: string[] = [];
  let beside: ProseMirrorNode | null = null;

  editor.state.doc.descendants((node, _pos, parent) => {
    if (node.isText) {
      const marks = node.marks.map((mark) => mark.type.name + (mark.attrs.href ?? "")).sort();

      const own = node.marks.find((mark) => mark.type.name === "link");

      // An address linked to itself, or not linked yet, is the same text.
      if (own && ["", "http://", "mailto:"].some((at) => own.attrs.href === at + node.text))
        marks.splice(marks.indexOf(`link${own.attrs.href}`), 1);
      node.text!.split(/\s+/).forEach((word, index) => {
        // `-https://x.com` is one word, whether or not the address in it is a link yet.
        const joins = !index && beside === parent && lines.at(-1)?.endsWith(` ${marks}`);

        if (word && joins) lines.push(lines.pop()!.replace(/ (?=[^ ]*$)/, `${word} `));
        else if (word) lines.push(`${word} ${marks}`);
      });
      beside = /\s$/.test(node.text!) ? null : parent;

      return;
    }
    beside = null;
    if (node.type.name === "hardBreak") lines.push("break");
    else if (node.childCount || parent?.type.name === "listItem")
      lines.push(`<${node.type.name} ${node.attrs.level ?? node.attrs.language ?? ""}>`);
  });

  return lines;
}

describe("structure survives saving", () => {
  const CASES: Record<string, [Json[], string?]> = {
    "a list item that reads like a bullet": [
      [ul(li(p(words("a"))), li(p(words("- thing"))))],
      "- a\n- \\- thing",
    ],
    "a list item that reads like a heading": [[ul(li(p(words("# thing"))))], "- \\# thing"],
    "a line break then a bullet in an item": [
      [ul(li(p(words("a"), BREAK, words("- b"))), li(p(words("z"))))],
    ],
    "a line break then a number in an item": [
      [ul(li(p(words("a"), BREAK, words("1. b"))), li(p(words("z"))))],
    ],
    "a line break then a divider in an item": [[ul(li(p(words("a"), BREAK, words("---"))))]],
    "two line breaks in an item": [
      [ul(li(p(words("a"), BREAK, BREAK, words("b"))), li(p(words("z"))))],
    ],
    "two line breaks in a paragraph": [[p(words("a"), BREAK, BREAK, words("b"))]],
    "a line break then a number in a quote": [[quote(p(words("a"), BREAK, words("1. b")))]],
    "overlapping emphasis": [
      [p(words("one ", "bold"), words("two", "bold", "italic"), words(" three", "italic"))],
      "**one** ***two*** *three*",
    ],
    "an empty nested item": [[ul(li(p(words("a")), ul(li(p()))), li(p(words("z"))))]],
    "an empty numbered item at the end": [
      [{ type: "orderedList", content: [li(p(words("first"))), li(p())] }],
      "1. first\n2. ",
    ],
    "an empty numbered item in the middle": [
      [{ type: "orderedList", content: [li(p(words("x"))), li(p()), li(p(words("y")))] }],
    ],
    "an empty item with items of its own": [
      [ul(li(p(), ul(li(p(words("y"))))), li(p(words("z"))))],
      "-\n  - y\n- z",
    ],
    "an empty item with a quote": [[ul(li(p(), quote(p(words("q in")))))]],
    "numbers typed into a numbered list": [
      [{ type: "orderedList", content: [li(p(words("Fry"))), li(p(words("2. Add stock")))] }],
      "1. Fry\n2. 2\\. Add stock",
    ],
    "a year in a bullet": [[ul(li(p(words("2025. what a year"))))]],
    "a leading space in an item with a sub-list": [
      [
        {
          type: "orderedList",
          content: [li(p(words(" oat milk")), ul(li(p(words("2 litres"))))), li(p(words("Eggs")))],
        },
      ],
      "1. oat milk\n   - 2 litres\n2. Eggs",
    ],
    "a heading that ends in # and a space": [
      [{ type: "heading", attrs: { level: 1 }, content: [words("Learn C # ")] }],
      "# Learn C \\#",
    ],
    "a label that looks like a drive": [[ul(li(p(words("Option A:*maybe*"))))]],
    "an empty nested item holding a space": [[ul(li(p(words("Steps")), ul(li(p(words(" "))))))]],
    "an address straight after a dash": [[p(words("*x* -https://x.com/a_b"))]],
    "an address that code follows": [
      [p(words("note", "bold"), words("https://x.com/a_b"), words("q", "code"))],
    ],
    "two lists in a row": [[ul(li(p(words("a")))), ul(li(p(words("b"))))], "- a\n\n* b"],
    "code after a list": [
      [ul(li(p(words("a")))), { type: "codeBlock", content: [words("x\n\n  y")] }],
    ],
    "code in a list in a quote": [
      [quote(ul(li(p(words("a")), { type: "codeBlock", content: [words("x\n\ny")] })))],
    ],
    "a link with brackets": [
      [
        p({
          type: "text",
          text: "a [b]",
          marks: [{ type: "link", attrs: { href: "https://x.com/a_(b)" } }],
        }),
      ],
    ],
  };

  for (const [name, [content, expected]] of Object.entries(CASES)) {
    test(name, () => {
      const { saved, support, before, after } = saveAndReopen(...content);

      if (expected !== undefined) expect(saved).toBe(expected);
      expect(shape(after)).toEqual(shape(before));
      expect(support).toEqual({ ok: true });
    });
  }

  test("text added after a fence that was never closed stays outside it", () => {
    const source = "intro\n\n```js\ncode";
    const { editor, text } = open(source);

    expect(text()).toBe(source);
    editor.commands.insertContentAt(editor.state.doc.content.size, p(words("after")) as never);
    expect(text()).toBe(`${source}\n\`\`\`\n\nafter`);
    expect(open(text()).editor.state.doc.lastChild?.textContent).toBe("after");
  });

  test("a break and a space at the end leave no backslash", () => {
    expect(saveAndReopen(p(words("*x*"), BREAK, words(" "))).saved).toBe("\\*x\\*");
  });

  test("a list typed with letters is still a list after saving", () => {
    for (const marker of ["a.", "i.", "A.", "1."]) {
      const { editor, text } = open("");
      const { view } = editor;

      for (const key of `${marker} Paris`) {
        const { from, to } = view.state.selection;

        // Input rules run on typed text only.
        if (
          !view.someProp("handleTextInput", (type) =>
            type(view, from, to, key, () => view.state.tr)
          )
        )
          view.dispatch(view.state.tr.insertText(key));
      }
      expect(shape(open(text()).editor)).toEqual(shape(editor));
    }
  });

  /** Select the text and do something to it. */
  const select = (editor: Editor, words: string) => {
    editor.state.doc.descendants((node, pos) => {
      const at = node.isTextblock
        ? node.textBetween(0, node.content.size, "\n", "\n").indexOf(words)
        : -1;

      if (at >= 0)
        editor.commands.setTextSelection({ from: pos + 1 + at, to: pos + 1 + at + words.length });
    });

    return editor.chain();
  };
  const EDITS: Record<string, [string, (editor: Editor) => void, string]> = {
    "inline code over a line break": [
      "Call sum(a,\nb) + c here",
      (editor) => select(editor, "sum(a,\nb) + c").toggleCode().run(),
      "Call `sum(a,\nb) + c` here",
    ],
    "bold in the second of two lists": [
      "- milk\n- eggs\n\n* Total:10 MB",
      (editor) => select(editor, "Total:").toggleBold().run(),
      "- milk\n- eggs\n\n* <strong>Total:</strong>10 MB",
    ],
    "a list before another list": [
      "* first\n\n- __b__ ~5 and [draft]\n- C# is a|b",
      (editor) => typeAfter(editor, "first", "!"),
      "- first!\n\n* __b__ ~5 and [draft]\n* C# is a|b",
    ],
    "an exclamation mark against a link": [
      "Thanks! [Guide](https://x.com/g) is up",
      (editor) =>
        editor.view.dispatch(editor.state.tr.delete("Thanks!".length + 1, "Thanks! ".length + 1)),
      "Thanks\\![Guide](https://x.com/g) is up",
    ],
    "bold beside a path in code": [
      "Open `C:\\Users\\me\\` first",
      (editor) => select(editor, "first").toggleBold().run(),
      "Open `C:\\Users\\me\\` **first**",
    ],
    "a heading made from two lines": [
      "**Total:** 5 items\nand more",
      (editor) => select(editor, " 5").insertContent("5").toggleHeading({ level: 2 }).run(),
      "## <strong>Total:</strong>5 items and more",
    ],
    "dollar amounts beside escapes": [
      "- $10 for team_a, $20 for team_b\n- x",
      (editor) => typeAfter(editor, "x", " *maybe*"),
      "- \\$10 for team\\_a, \\$20 for team\\_b\n- x \\*maybe\\*",
    ],
    "an email address": [
      "mail bob@corp.io today",
      (editor) => typeAfter(editor, "today", "!"),
      "mail bob@corp.io today!",
    ],
    "a backslash in code": [
      "set max_size with `\\d+\\.\\d+` ok",
      (editor) => typeAfter(editor, " ok", "!"),
      "set max_size with `\\d+\\.\\d+` ok!",
    ],
  };

  for (const [name, [source, edit, saved]] of Object.entries(EDITS)) {
    test(`editing ${name} keeps the rest`, () => {
      const { editor, text } = open(source);

      edit(editor);
      const flat = (from: Editor) => shape(from).filter((line) => line !== "break");

      expect(text()).toBe(saved);
      expect(flat(open(text()).editor)).toEqual(flat(editor));
      expect(checkMarkdownSupport(text()).ok).toBe(!saved.includes("<strong>"));
    });
  }

  test("text typed against an address stays out of the link", () => {
    for (const source of [
      "查看 https://x.com/a 然后",
      "See https://x.com/docs now",
      "See https://x.com/docs (new) today",
    ]) {
      const { editor, text } = open(source);
      const links = (from: Editor) => JSON.stringify(from.getJSON()).match(/"href":"[^"]*"/g);
      const at = editor.state.doc.textContent.indexOf(" ", 8) + 1;

      editor.view.dispatch(editor.state.tr.delete(at, at + 1));
      expect(links(open(text()).editor)).toEqual(links(editor));
      expect(checkMarkdownSupport(text())).toEqual({ ok: true });
    }
  });

  test("bold survives next to an address that is not a link", () => {
    const { before, after } = saveAndReopen(
      p(words("Contact:", "bold"), words("Ann, "), words("mail", "italic"), words("ann@corp.io"))
    );

    expect(shape(after)).toEqual(shape(before));
  });

  test("an empty quote opens formatted", () => {
    expect(checkMarkdownSupport("Intro\n\n>")).toEqual({ ok: true });
  });

  test("a wide space that starts a paragraph is kept", () => {
    for (const space of ["\u3000", "\u00a0", "\u2003"]) {
      const { editor, text } = open(`${space}text a_b (5*3)`);

      typeAfter(editor, "3)", "!");
      expect(text()).toBe(`${space}text a_b (5*3)!`);
    }
  });

  test("bold that touches the next word keeps its text and formatting", () => {
    for (const bold of ["max_size:", "Total [net]:", "~10%", "a & b*."]) {
      const { before, after } = saveAndReopen(p(words(bold, "bold"), words("10 MB")));

      expect(shape(after)).toEqual(shape(before));
    }
  });

  test("formatting Markdown cannot spell is still saved, never dropped", () => {
    const { saved, before, after } = saveAndReopen(p(words("a.", "bold"), words("b")));

    expect(saved).toBe("<strong>a.</strong>b");
    expect(shape(after)).toEqual(shape(before));
  });

  test("text nothing can lose is what opens formatted", () => {
    for (const [source, reason] of [
      ["see [](https://x.com) now", "links without text"],
      ["- step\n\n  ```make\n  all:\n  \tgo build\n  ```\n- next", "tabs in a list’s code"],
      ["keys in C:\\Users\\me\\.ssh\\config", "the backslashes in a file path"],
      ["copy \\\\server\\share here", "the backslashes in a file path"],
    ] as const)
      expect(checkMarkdownSupport(source)).toEqual({ ok: false, reason });
    expect(checkMarkdownSupport("in C:\\Users\\me\\notes").ok).toBe(true);
  });

  test("an address at the very end is saved as it was typed", () => {
    for (const typed of ["read https://x.com", "see www.x.com", "mail a@b.com"]) {
      expect(saveAndReopen(p(words(typed))).saved).toBe(typed);
      expect(saveAndReopen(ul(li(p(words(typed))))).saved).toBe(`- ${typed}`);
    }
  });

  test("an address keeps its characters when the text around it needs escaping", () => {
    for (const typed of [
      "[ ] check https://github.com/my_org/my_repo",
      "use *x* at https://a.com/~me/a[1]",
      "__init__ docs: www.x.com/a_b",
      "*x* a_b@c.com",
    ]) {
      const { saved, support, after } = saveAndReopen(ul(li(p(words(typed)))));

      expect(saved).toContain(typed.split(" ").at(-1)!);
      expect(after.getText().trim()).toBe(typed);
      expect(support).toEqual({ ok: true });
    }
  });

  test("deleting a line after a line break keeps the break and the lines together", () => {
    const { editor, text } = open("line one  \nline two\nsoft wrap");

    editor.state.doc.descendants((node, pos) => {
      if (node.text?.startsWith("line two"))
        editor.view.dispatch(editor.state.tr.delete(pos, pos + "line two".length));
    });
    const again = open(text()).editor;

    expect(text()).not.toMatch(/\n\s*\n/);
    expect(shape(again)).toEqual(shape(editor));
  });

  test("a code span holding only a space survives an edit beside it", () => {
    const { editor, text } = open("Press ` ` now");

    typeAfter(editor, "now", "!");
    expect(text()).toBe("Press ` ` now!");
  });

  test("three lists stay three when the text between two of them goes", () => {
    const { editor, text } = open("- a\n\nmid\n\n- b\n\n* c");
    const start = editor.state.doc.child(0).nodeSize;

    editor.view.dispatch(editor.state.tr.delete(start, start + editor.state.doc.child(1).nodeSize));
    const lists = (from: Editor) =>
      from.getJSON().content!.filter((node) => node.type === "bulletList").length;

    expect(lists(editor)).toBe(3);
    expect(lists(open(text()).editor)).toBe(3);
  });

  test("a file path typed as text keeps its backslashes and opens formatted", () => {
    for (const path of [
      "\\d+\\.\\w*",
      "C:\\tmp\\*.*",
      "C:\\logs\\*\\*.txt",
      "C:\\my_app\\_build_",
      "C:\\Users\\me\\.ssh\\config",
      "\\\\server\\share\\_x",
    ]) {
      const { support, after } = saveAndReopen(p(words(`open ${path} now`)));

      expect(after.getText()).toBe(`open ${path} now`);
      expect(support).toEqual({ ok: true });
    }
  });

  // Documents nobody thought of: whatever the editor can hold must come back the same.
  test("random documents come back the same", () => {
    let seed = 975;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;

      return Math.floor((seed / 2147483648) * n);
    };
    const pick = <T>(from: T[]) => from[random(from.length)]!;
    const TEXT =
      "a|word|- b|1. c|# d|> e|---|===|a_b|*x*|[y]|[ ] z|`q|&amp;|AT&T|<b>|2 * 3|+|a\\b|~~|f(x)|$5|![i](j)|::x|a. b|Dr. Who|max_x:|C #|A:*b*|2. c|https://x.com/a_b|m_e@x.com|www.x.com/~me|\nsoft".split(
        "|"
      );
    const inline = (): Json[] =>
      Array.from({ length: 1 + random(4) }, (_, i) => {
        if (i && !random(4)) return BREAK;
        const marks = ["bold", "italic", "strike"].filter(() => !random(4));

        return words(`${pick(TEXT)}${random(6) ? " " : ""}`, ...(random(8) ? marks : ["code"]));
      });
    const block = (depth: number): Json => {
      const kind = random(depth ? 7 : 3);

      if (kind === 3)
        return { type: "heading", attrs: { level: 1 + random(6) }, content: [words(pick(TEXT))] };
      if (kind === 4)
        return { type: "codeBlock", content: [words(`${pick(TEXT)}\n\n  ${pick(TEXT)}`)] };
      if (kind === 5)
        return quote(...Array.from({ length: 1 + random(2) }, () => block(depth - 1)));
      if (kind === 6)
        return {
          type: pick(["bulletList", "orderedList"]),
          content: Array.from({ length: 1 + random(3) }, () =>
            li(random(5) ? p(...inline()) : p(), ...(random(3) ? [] : [block(depth - 1)]))
          ),
        };

      return p(...inline());
    };
    const wrong: string[] = [];
    let source = 0;

    for (let i = 0; i < 150; i++) {
      // Two numbered lists in a row are one list in Markdown, so never ask for them.
      const content = Array.from({ length: 1 + random(3) }, () => block(2)).filter(
        (node, at, all) => node.type !== "orderedList" || all[at - 1]?.type !== "orderedList"
      );
      const { saved, support, before, after } = saveAndReopen(...content);
      // Nor does it have a break, or a blank paragraph, at the end of a block.
      const clean = (editor: Editor) =>
        shape(editor)
          .join("\n")
          .replace(/(\nbreak)+(?=\n<|$)/g, "")
          // Or a blank paragraph above another in an item.
          .replace(/(<listItem >\n<paragraph >)\n<paragraph >/g, "$1")
          .replace(/(?<!<listItem >)\n<paragraph >(?=\n<|$)/g, "");

      // Tags open as source and still have to read back.
      const tagged = !support.ok && support.reason === "HTML";

      if (!support.ok && (!tagged || JSON.stringify(content).includes("orderedList"))) source++;
      else if (clean(before) !== clean(after))
        wrong.push(`${saved}\n---\n${clean(before)}\n---\n${clean(after)}`);
      for (const editor of editors.splice(0)) editor.destroy();
    }
    // Tiptap misreads some numbered items that hold more than one block, and empty items followed
    // by one. Those open as source, complete.
    expect(source).toBeLessThan(15);
    expect(wrong).toEqual([]);
    // Slow on a busy machine.
  }, 60_000);
});
