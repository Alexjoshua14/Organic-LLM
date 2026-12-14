import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cleanup, fireEvent } from "@testing-library/react";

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

  test("settings panel slot lives under data-core-input-root so the palette cannot cover the header", async () => {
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
    const panel = await view.findByRole("region", { name: "Composer settings" });
    expect(slot?.contains(panel)).toBe(true);
    expect(input.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.closest("[data-radix-popper-content-wrapper]")).toBeNull();
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button);
  });
});
