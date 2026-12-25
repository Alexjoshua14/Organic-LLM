import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";

import { installBrowserMedia } from "../helpers/browser-media";
import { render } from "../helpers/render";

describe("CoreInput Next editor stage layout (COA-906)", () => {
  let restoreMedia: () => void;
  beforeEach(() => {
    restoreMedia = installBrowserMedia();
  });
  afterEach(() => {
    cleanup();
    restoreMedia();
  });

  test("settings float in the lab slot and Escape returns focus to the trigger", async () => {
    const { default: EditorStage } = await import(
      "@/app/sandbox/prototypes/core-input/_components/editor-prototype/editor-stage"
    );
    const view = render(<EditorStage />);

    const root = document.querySelector("[data-core-input-root]");
    const slot = document.querySelector("[data-core-input-panel-slot]");
    const next = view.getByText("Next");

    expect(root).toBeTruthy();
    expect(slot).toBeTruthy();
    expect(root?.contains(slot)).toBe(true);
    expect(next.getAttribute("data-core-input-lab-next")).toBe("");
    expect(view.queryByText(/Local only · no model calls/i)).toBeNull();
    const input = await view.findByRole("textbox", { name: "Prototype message" });
    expect(root?.contains(input)).toBe(true);
    const button = view.getByRole("button", { name: "Composer options" });
    fireEvent.click(button);
    const panel = await view.findByRole("dialog", { name: "Composer settings" });
    expect(slot?.contains(panel)).toBe(true);
    expect(input.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.closest("[data-radix-popper-content-wrapper]")).toBeTruthy();
    fireEvent.keyDown(panel, { key: "Escape" });
    // Radix restores focus on a timer. Compare identity before asserting so Bun doesn't
    // block that timer formatting the entire DOM on each intermediate miss.
    await waitFor(() => expect(document.activeElement === button).toBe(true));
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });
});
