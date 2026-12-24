import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cleanup, createEvent, fireEvent, screen } from "@testing-library/react";

import { AppRouterProvider } from "../helpers/app-router";
import { render } from "../helpers/render";

import { StrataShellHeader } from "@/app/sandbox/prototypes/strata/_components/strata-shell/StrataShellHeader";

let renamed: string[] = [];

const titleButton = () => screen.getByRole("button", { name: "Rename page, Tide pools" });
const input = () => screen.queryByRole("textbox", { name: "Page title" }) as HTMLInputElement;

beforeEach(() => {
  renamed = [];
  render(
    <StrataShellHeader
      localOnly={false}
      onRename={(value) => renamed.push(value)}
      onSave={() => {}}
      pageId="page"
      status={{ state: "idle", message: "" }}
      title="Tide pools"
    />,
    { wrapper: AppRouterProvider }
  );
  fireEvent.click(titleButton());
  fireEvent.change(input(), { target: { value: "Changed" } });
});
afterEach(cleanup);

function expectCancelled() {
  expect(input()).toBeNull();
  expect(renamed).toEqual([]);
  expect(document.activeElement).toBe(titleButton());
  // The draft is discarded, not kept for the next edit.
  fireEvent.click(titleButton());
  expect(input().value).toBe("Tide pools");
}

describe("Strata page title edit", () => {
  test("Escape in the field cancels and returns focus to the title", () => {
    const event = createEvent.keyDown(input(), { key: "Escape" });

    fireEvent(input(), event);
    // The docked assistant skips a handled Escape.
    expect(event.defaultPrevented).toBe(true);
    expectCancelled();
  });

  for (const name of ["Save title", "Cancel rename"]) {
    test(`Escape cancels while "${name}" has focus`, () => {
      const button = screen.getByRole("button", { name });

      button.focus();
      fireEvent.keyDown(button, { key: "Escape" });
      expectCancelled();
    });
  }

  test("Escape cancels after a click on the page moved focus to the body", () => {
    input().blur();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expectCancelled();
  });

  test("Escape in another control leaves the edit open", () => {
    const save = screen.getByRole("button", { name: "Save now" });

    save.focus();
    fireEvent.keyDown(save, { key: "Escape" });
    expect(input().value).toBe("Changed");
  });

  test("the X button cancels", () => {
    fireEvent.click(screen.getByRole("button", { name: "Cancel rename" }));
    expectCancelled();
  });

  test("submitting saves once and returns focus to the title", () => {
    fireEvent.submit(input().form!);
    expect(renamed).toEqual(["Changed"]);
    expect(input()).toBeNull();
    expect(document.activeElement).toBe(titleButton());
  });

  test("Escape and Enter that belong to an IME neither cancel nor save", () => {
    for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
      fireEvent.keyDown(input(), { key: "Escape", ...composing });
      expect(input().value).toBe("Changed");

      const enter = createEvent.keyDown(input(), { key: "Enter", ...composing });

      fireEvent(input(), enter);
      expect(enter.defaultPrevented).toBe(true);
    }
    const enter = createEvent.keyDown(input(), { key: "Enter" });

    fireEvent(input(), enter);
    expect(enter.defaultPrevented).toBe(false);
    expect(renamed).toEqual([]);
  });
});
