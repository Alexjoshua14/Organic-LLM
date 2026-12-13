import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup } from "@testing-library/react";

import { render } from "../helpers/render";

mock.module(
  "@/app/sandbox/prototypes/core-input/_components/editor-prototype/rich-composer",
  () => ({
    RichComposer: () => <div data-testid="rich-composer-stub" />,
  })
);

describe("CoreInput Next editor stage layout (COA-906)", () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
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
    expect(view.getByTestId("rich-composer-stub")).toBeTruthy();
  });
});
