import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";

import { render } from "../helpers/render";

import { CoreInputOptions } from "@/components/chat/core-input/core-input-options";
import type { FooterPlacementMap } from "@/components/chat/core-input/footer/footer-placement";

// Every control hidden: the panel renders empty, so the test needs no composer providers.
const placement = new Proxy({} as FooterPlacementMap, { get: () => "hidden" });

function Harness({
  inline,
  onOpenChange,
}: {
  inline: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <div data-core-input-root="">
      <div data-prompt-input-shell="">
        <CoreInputOptions inline={inline} placement={placement} onOpenChange={onOpenChange} />
      </div>
      <div data-core-input-panel-slot="" />
    </div>
  );
}

describe("CoreInputOptions onOpenChange", () => {
  afterEach(() => {
    cleanup();
  });

  test("inline Options reports opening and closing, and marks its panel", async () => {
    const onOpenChange = mock((_open: boolean) => {});
    const view = render(<Harness inline onOpenChange={onOpenChange} />);
    const trigger = view.getByRole("button", { name: "Composer options" });

    fireEvent.click(trigger);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);

    const panel = await waitFor(() => {
      const el = document.querySelector("[data-core-input-options-panel]");

      expect(el).not.toBeNull();

      return el as HTMLElement;
    });

    // The popover's positioning class belongs to the popover layout only.
    expect(panel.classList.contains("core-input-options-panel")).toBe(false);

    fireEvent.click(trigger);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(onOpenChange).toHaveBeenCalledTimes(2);
  });

  test("inline Options reports closing on Escape", async () => {
    const onOpenChange = mock((_open: boolean) => {});
    const view = render(<Harness inline onOpenChange={onOpenChange} />);

    fireEvent.click(view.getByRole("button", { name: "Composer options" }));
    const panel = await waitFor(() => {
      const el = document.querySelector("[data-core-input-options-panel]");

      expect(el).not.toBeNull();

      return el as HTMLElement;
    });

    fireEvent.keyDown(panel, { key: "Escape" });
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  test("popover Options still reports opening", () => {
    window.matchMedia ??= ((query: string) =>
      ({ media: query, matches: false }) as MediaQueryList) as typeof window.matchMedia;
    const onOpenChange = mock((_open: boolean) => {});
    const view = render(<Harness inline={false} onOpenChange={onOpenChange} />);

    fireEvent.click(view.getByRole("button", { name: "Composer options" }));
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
  });
});
