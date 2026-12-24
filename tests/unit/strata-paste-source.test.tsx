import type { StrataTextSourceNode } from "@/lib/schemas/strata";

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";

import { render } from "../helpers/render";

import { StrataSourceIngestPanels } from "@/app/sandbox/prototypes/strata/_components/strata-shell/StrataSourceIngestBar";

const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
let added: StrataTextSourceNode[] = [];
let appended: string[] = [];
let reads = 0;

const field = () => screen.getByRole("textbox", { name: "Pasted text" }) as HTMLTextAreaElement;
const button = () => screen.queryByRole("button", { name: "Paste from clipboard" });
const status = () => screen.getByRole("status").textContent;

function open(readText?: () => Promise<string>) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: readText && {
      readText: () => {
        reads++;

        return readText();
      },
    },
  });
  render(
    <StrataSourceIngestPanels
      mode="paste"
      onAppendNodes={(nodes) => added.push(...nodes)}
      onPaste={(text) => appended.push(text)}
      pageId="page"
      remaining={5}
    />
  );
}

beforeEach(() => {
  added = [];
  appended = [];
  reads = 0;
});
afterEach(() => {
  cleanup();
  if (original) Object.defineProperty(navigator, "clipboard", original);
  else Reflect.deleteProperty(navigator, "clipboard");
});

describe("Strata paste panel", () => {
  test("opens ready for the paste shortcut, without reading the clipboard", () => {
    open(async () => "secret");
    expect(document.activeElement).toBe(field());
    expect(reads).toBe(0);
    expect(field().value).toBe("");
  });

  test("the button fills the field, and only Add creates the source", async () => {
    open(async () => "  Tide pools\r\nsecond line\n");
    fireEvent.click(button()!);
    await waitFor(() => expect(field().value).toBe("  Tide pools\nsecond line\n"));
    expect(document.activeElement).toBe(field());
    expect(added).toEqual([]);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add as source" })).toHaveProperty(
        "disabled",
        false
      )
    );
    fireEvent.click(screen.getByRole("button", { name: "Add as source" }));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      kind: "clipboard",
      title: "Tide pools",
      body: "  Tide pools\nsecond line\n",
    });
    fireEvent.click(screen.getByRole("button", { name: "Append to note" }));
    expect(appended).toEqual(["  Tide pools\nsecond line\n"]);
  });

  test("the button replaces the selection and keeps the rest of the text", async () => {
    open(async () => "new");
    fireEvent.change(field(), { target: { value: "one old two" } });
    field().setSelectionRange(4, 7);
    fireEvent.click(button()!);
    await waitFor(() => expect(field().value).toBe("one new two"));
    expect(field().selectionStart).toBe(7);
    expect(field().selectionEnd).toBe(7);
  });

  test("a dismissed or blocked read keeps the text, explains and can be retried", async () => {
    let allowed = false;

    open(async () => {
      if (!allowed) throw new DOMException("denied", "NotAllowedError");

      return "copied";
    });
    fireEvent.change(field(), { target: { value: "typed " } });
    field().setSelectionRange(6, 6);
    field().blur();
    fireEvent.click(button()!);
    await waitFor(() => expect(status()).toContain("Nothing was pasted"));
    expect(field().value).toBe("typed ");
    expect(document.activeElement).toBe(field());
    expect(screen.queryByRole("alert")).toBeNull();

    allowed = true;
    fireEvent.click(button()!);
    await waitFor(() => expect(field().value).toBe("typed copied"));
    expect(status()).not.toContain("Nothing was pasted");
  });

  test("a clipboard without text says so", async () => {
    open(async () => "");
    fireEvent.click(button()!);
    await waitFor(() => expect(status()).toBe("There’s no text on the clipboard."));
  });

  for (const outcome of ["resolves", "rejects"]) {
    test(`a direct paste wins when a waiting read later ${outcome}`, async () => {
      let settle = () => {};

      open(
        () =>
          new Promise((resolve, reject) => {
            settle = () => (outcome === "resolves" ? resolve("late") : reject(new Error("late")));
          })
      );
      fireEvent.click(button()!);
      fireEvent.change(field(), { target: { value: "direct" } });
      await act(async () => settle());
      expect(field().value).toBe("direct");
      expect(status()).not.toContain("Nothing was pasted");
    });
  }

  test("without clipboard access only the field is offered", () => {
    open();
    expect(button()).toBeNull();
    expect(document.activeElement).toBe(field());
  });
});
