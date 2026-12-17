import { describe, expect, test } from "bun:test";

import { isQueueEnter, type EnterKeyEvent } from "@/lib/experiments/steer-or-queue/queue-enter";
import { ensureDom } from "../helpers/render";

ensureDom();

const plain = { key: "Enter", shiftKey: false, metaKey: false, ctrlKey: false, altKey: false };

function event(target: unknown, overrides: Partial<EnterKeyEvent> = {}): EnterKeyEvent {
  return { ...plain, target, ...overrides };
}

/** The shape CoreInput renders: a Tiptap contenteditable textbox with a paragraph inside. */
function tiptap() {
  const editor = document.createElement("div");
  const paragraph = document.createElement("p");

  editor.setAttribute("role", "textbox");
  editor.setAttribute("contenteditable", "true");
  editor.append(paragraph);
  document.body.append(editor);

  return { editor, paragraph };
}

describe("isQueueEnter", () => {
  test("a plain Enter in the Tiptap textbox or a node inside it is a queue", () => {
    const { editor, paragraph } = tiptap();

    expect(isQueueEnter(event(editor))).toBe(true);
    expect(isQueueEnter(event(paragraph))).toBe(true);
  });

  test("the hidden form textarea still counts", () => {
    expect(isQueueEnter(event(document.createElement("textarea")))).toBe(true);
  });

  test("modified Enter, other keys and IME confirms are not", () => {
    const { editor } = tiptap();

    for (const modifier of ["shiftKey", "metaKey", "ctrlKey", "altKey"] as const) {
      expect(isQueueEnter(event(editor, { [modifier]: true }))).toBe(false);
    }
    expect(isQueueEnter(event(editor, { key: "a" }))).toBe(false);
    expect(isQueueEnter(event(editor, { isComposing: true }))).toBe(false);
  });

  test("Enter on buttons, inputs and non-elements is not", () => {
    expect(isQueueEnter(event(document.createElement("button")))).toBe(false);
    expect(isQueueEnter(event(document.createElement("input")))).toBe(false);
    expect(isQueueEnter(event(null))).toBe(false);
    expect(isQueueEnter(event(window))).toBe(false);
  });
});
