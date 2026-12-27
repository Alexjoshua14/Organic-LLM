import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { installBrowserMedia } from "../helpers/browser-media";
import { render } from "../helpers/render";

import { CoreInputOptions } from "@/components/chat/core-input/core-input-options";
import type { FooterPlacementMap } from "@/components/chat/core-input/footer/footer-placement";

// Every control hidden: the panel renders empty, so the test needs no composer providers.
const placement = new Proxy({} as FooterPlacementMap, { get: () => "hidden" });

function Harness({
  presentation,
  slashMenuOpen,
  withRow = false,
  onOpenChange,
}: {
  presentation?: "classic" | "next";
  slashMenuOpen?: boolean;
  /** Put one row in the panel. */
  withRow?: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <div data-core-input-root="">
      <div data-core-input-panel-slot="" />
      <div data-prompt-input-shell="">
        <textarea aria-label="Draft" defaultValue="Keep my selection" />
        <CoreInputOptions
          presentation={presentation}
          slashMenuOpen={slashMenuOpen}
          placement={placement}
          contextBudget={withRow ? <span>Context</span> : undefined}
          onOpenChange={onOpenChange}
        />
      </div>
      <button type="button">Outside</button>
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
    expect(fireEvent.mouseDown(trigger)).toBe(false);
    fireEvent.click(trigger);
    expect(view.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(draft);
    expect([draft.selectionStart, draft.selectionEnd]).toEqual([5, 7]);
    fireEvent.click(trigger);
    await view.findByRole("dialog", { name: "Composer settings" });
    fireEvent.keyDown(draft, { key: "Escape" });
    await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
    expect(onOpenChange.mock.calls).toEqual([[true], [false], [true], [false]]);
    expect(document.activeElement).toBe(draft);
    expect([draft.selectionStart, draft.selectionEnd]).toEqual([5, 7]);
  });

  test("realigns the open panel across sm without reopening or moving focus", async () => {
    let narrow = false;
    const matchMedia = window.matchMedia;

    window.matchMedia = (query) => ({
      ...matchMedia(query),
      matches: narrow && query === "(width < 40rem)",
    });
    const onOpenChange = mock((_open: boolean) => {});
    const view = render(<Harness presentation="next" onOpenChange={onOpenChange} />);
    const trigger = view.getByRole("button", { name: "Composer options" });
    const shell = trigger.closest<HTMLElement>("[data-prompt-input-shell]")!;

    shell.getBoundingClientRect = () => new window.DOMRect(16, 200, 340, 60);
    trigger.focus();
    fireEvent.click(trigger);
    const panel = await view.findByRole("dialog", { name: "Composer settings" });

    expect(panel.dataset.side).toBe("top");
    expect(panel.dataset.align).toBe("start");
    narrow = true;
    fireEvent.resize(window);
    await waitFor(() => expect(panel.dataset.align).toBe("center"));
    narrow = false;
    fireEvent.resize(window);
    await waitFor(() => expect(panel.dataset.align).toBe("start"));
    expect(document.activeElement === panel).toBe(true);
    expect(onOpenChange.mock.calls).toEqual([[true]]);
  });

  test("uses the room below only when a whole row no longer fits above and below has more", async () => {
    // jsdom has no layout. Give Radix a viewport and the panel a padded, touch-sized first row.
    const original = Object.getOwnPropertyDescriptor(window, "visualViewport");
    const viewport = Object.assign(new window.EventTarget(), {
      width: 360,
      height: 420,
      offsetLeft: 0,
      offsetTop: 0,
    });

    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    try {
      const onOpenChange = mock((_open: boolean) => {});
      const view = render(<Harness presentation="next" withRow onOpenChange={onOpenChange} />);
      const trigger = view.getByRole("button", { name: "Composer options" });
      const shell = trigger.closest<HTMLElement>("[data-prompt-input-shell]")!;
      let top = 32;

      shell.getBoundingClientRect = () => new window.DOMRect(16, top, 328, 60);
      fireEvent.click(trigger);
      const panel = await view.findByRole("dialog", { name: "Composer settings" });
      const wrapper = panel.closest("[data-radix-popper-content-wrapper]")!;

      // 16px + a 44px row + 20px: the panel needs 80px above, counting the 4px under the shell.
      panel.style.paddingTop = "16px";
      panel.style.paddingBottom = "20px";
      Object.defineProperty(panel.firstElementChild, "offsetHeight", { value: 44 });
      Object.defineProperty(wrapper, "offsetHeight", { value: 136 });
      fireEvent.resize(window);
      await waitFor(() => expect(panel.dataset.side).toBe("bottom"));
      top = 92;
      fireEvent.scroll(view.container);
      await waitFor(() => expect(panel.dataset.side).toBe("top"));
      top = 88;
      fireEvent.scroll(view.container);
      await waitFor(() => expect(panel.dataset.side).toBe("bottom"));
      // The soft keyboard takes the room below: a scrolling panel above beats none below.
      viewport.height = 160;
      viewport.dispatchEvent(new window.Event("resize"));
      await waitFor(() => expect(panel.dataset.side).toBe("top"));
      expect(onOpenChange.mock.calls).toEqual([[true]]);
    } finally {
      if (original) Object.defineProperty(window, "visualViewport", original);
      else Reflect.deleteProperty(window, "visualViewport");
    }
  });

  test("the slash menu takes the panel's place without moving the caret", async () => {
    const onOpenChange = mock((_open: boolean) => {});
    const view = render(<Harness presentation="next" onOpenChange={onOpenChange} />);
    const trigger = view.getByRole("button", { name: "Composer options" });
    const draft = view.getByRole("textbox") as HTMLTextAreaElement;

    draft.focus();
    fireEvent.mouseDown(trigger);
    fireEvent.click(trigger);
    await view.findByRole("dialog", { name: "Composer settings" });
    view.rerender(<Harness presentation="next" slashMenuOpen onOpenChange={onOpenChange} />);
    await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(draft);
    view.rerender(<Harness presentation="next" onOpenChange={onOpenChange} />);
    expect(view.queryByRole("dialog")).toBeNull();
    expect(onOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  test("an outside click closes settings once and leaves focus on the clicked control", async () => {
    const onOpenChange = mock((_open: boolean) => {});
    const view = render(<Harness presentation="next" onOpenChange={onOpenChange} />);
    const user = userEvent.setup();
    const outside = view.getByRole("button", { name: "Outside" });

    await user.click(view.getByRole("button", { name: "Composer options" }));
    await view.findByRole("dialog", { name: "Composer settings" });
    await user.click(outside);
    await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
    expect(document.activeElement === outside).toBe(true);
    expect(onOpenChange.mock.calls).toEqual([[true], [false]]);
  });

  test("classic Options still reports opening", async () => {
    const onOpenChange = mock((_open: boolean) => {});
    const view = render(<Harness onOpenChange={onOpenChange} />);

    fireEvent.click(view.getByRole("button", { name: "Composer options" }));
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    const panel = await view.findByRole("dialog", { name: "Composer settings" });

    expect(panel.hasAttribute("data-core-input-options-panel")).toBe(false);
  });
});
