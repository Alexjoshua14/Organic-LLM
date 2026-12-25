import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";

import { installBrowserMedia } from "../helpers/browser-media";
import { render } from "../helpers/render";

import { CoreInputOptions } from "@/components/chat/core-input/core-input-options";
import type { FooterPlacementMap } from "@/components/chat/core-input/footer/footer-placement";

// Every control hidden: the panel renders empty, so the test needs no composer providers.
const placement = new Proxy({} as FooterPlacementMap, { get: () => "hidden" });

function Harness({
  presentation,
  onOpenChange,
}: {
  presentation?: "classic" | "next";
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <div data-core-input-root="">
      <div data-prompt-input-shell="">
        <textarea aria-label="Draft" defaultValue="Keep my selection" />
        <CoreInputOptions
          presentation={presentation}
          placement={placement}
          onOpenChange={onOpenChange}
        />
      </div>
      <div data-core-input-panel-slot="" />
    </div>
  );
}

describe("CoreInputOptions onOpenChange", () => {
  let restoreMedia: () => void;
  beforeEach(() => {
    restoreMedia = installBrowserMedia();
  });
  afterEach(() => {
    cleanup();
    restoreMedia();
  });

  test("Next reports opening and closing and marks its floating panel for lessons", async () => {
    const onOpenChange = mock((_open: boolean) => {});
    const view = render(<Harness presentation="next" onOpenChange={onOpenChange} />);
    const trigger = view.getByRole("button", { name: "Composer options" });

    fireEvent.click(trigger);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);

    const panel = await view.findByRole("dialog", { name: "Composer settings" });

    expect(panel.hasAttribute("data-core-input-options-panel")).toBe(true);
    expect(panel.closest("[data-core-input-panel-slot]")).toBeTruthy();
    expect(panel.classList.contains("core-input-options-panel")).toBe(true);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(trigger);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(onOpenChange).toHaveBeenCalledTimes(2);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(view.queryByRole("dialog")).toBeNull();
  });

  test("Escape in Next settings reports closing once and returns keyboard focus", async () => {
    const onOpenChange = mock((_open: boolean) => {});
    const view = render(<Harness presentation="next" onOpenChange={onOpenChange} />);
    const trigger = view.getByRole("button", { name: "Composer options" });

    trigger.focus();
    fireEvent.click(trigger);
    const panel = await view.findByRole("dialog", { name: "Composer settings" });

    expect(document.activeElement === panel).toBe(true);
    fireEvent.keyDown(panel, { key: "Escape" });
    await waitFor(() => expect(document.activeElement === trigger).toBe(true));
    expect(onOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  test("a pointer toggle and Escape leave a selected draft focused", async () => {
    const onOpenChange = mock((_open: boolean) => {});
    const view = render(<Harness presentation="next" onOpenChange={onOpenChange} />);
    const trigger = view.getByRole("button", { name: "Composer options" });
    const draft = view.getByRole("textbox") as HTMLTextAreaElement;

    draft.focus();
    draft.setSelectionRange(5, 7);
    expect(fireEvent.mouseDown(trigger)).toBe(false);
    fireEvent.click(trigger);
    await view.findByRole("dialog", { name: "Composer settings" });
    expect(document.activeElement).toBe(draft);
    fireEvent.keyDown(draft, { key: "Escape" });
    await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(document.activeElement).toBe(draft);
    expect([draft.selectionStart, draft.selectionEnd]).toEqual([5, 7]);
  });

  test("classic Options still reports opening", async () => {
    const onOpenChange = mock((_open: boolean) => {});
    const view = render(<Harness onOpenChange={onOpenChange} />);

    fireEvent.click(view.getByRole("button", { name: "Composer options" }));
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    await view.findByRole("dialog", { name: "Composer settings" });
  });
});
