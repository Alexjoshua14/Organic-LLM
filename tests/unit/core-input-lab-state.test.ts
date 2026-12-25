import { afterEach, describe, expect, test } from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";

import { ensureDom } from "../helpers/render";

import {
  DEFAULT_PRODUCT_STATE,
  LAB_STORAGE_KEY,
  parseProductStory,
  productLayout,
  useCoreInputLabState,
} from "@/app/sandbox/prototypes/core-input/_lib/lab-state";
import { useSimulatedChat } from "@/app/sandbox/prototypes/core-input/_lib/use-simulated-chat";
import { CORE_INPUT_LAYOUT } from "@/components/chat/core-input/layout-breakpoints";

ensureDom();

describe("CoreInput Product stories", () => {
  afterEach(() => {
    cleanup();
    localStorage.removeItem(LAB_STORAGE_KEY);
  });

  test.each([
    ["next-phone", 375, "next", "default"],
    ["next-tablet", 768, "next", "default"],
    ["next-desktop", 960, "next", "default"],
    ["classic-compact", 375, "classic", "compact"],
    ["classic-desktop", 960, "classic", "default"],
  ] as const)(
    "%s loads the shipped presentation without creating saved knobs",
    (id, width, presentation, variant) => {
      const { result } = renderHook(() => useCoreInputLabState(parseProductStory(id)));

      expect(result.current.hydrated).toBe(true);
      expect(result.current.state.product).toMatchObject({
        experience: "arcadia",
        presentation,
        stageWidthPx: width,
        variant,
      });
      expect(localStorage.getItem(LAB_STORAGE_KEY)).toBeNull();
    }
  );

  test("story controls are temporary across reset, switching, and returning to saved setups", () => {
    const saved = JSON.stringify({
      product: { stageWidthPx: 512, disabled: true },
      focus: { draftText: "Saved focus fixture" },
    });

    localStorage.setItem(LAB_STORAGE_KEY, saved);
    const { result, rerender } = renderHook(
      (id: string) => useCoreInputLabState(parseProductStory(id)),
      { initialProps: "next-phone" }
    );

    const original = result.current.state.product;

    expect(original.disabled).toBe(false);
    act(() => result.current.patchProduct({ stageWidthPx: 700, presentation: "classic" }));
    expect(result.current.state.product.stageWidthPx).toBe(700);
    act(() => result.current.reset());
    expect(result.current.state.product).toEqual(original);
    act(() => result.current.patchProduct({ voiceBar: "live" }));
    rerender("classic-desktop");
    expect(result.current.state.product.voiceBar).toBe("off");
    rerender("next-phone");
    expect(result.current.state.product).toEqual(original);
    expect(localStorage.getItem(LAB_STORAGE_KEY)).toBe(saved);

    rerender("");
    expect(result.current.state.product.stageWidthPx).toBe(512);
    expect(result.current.state.product.disabled).toBe(true);
    expect(result.current.state.focus.draftText).toBe("Saved focus fixture");
    act(() => result.current.patchProduct({ stageWidthPx: 800 }));
    rerender("next-desktop");
    rerender("unknown-story");
    expect(result.current.state.product.stageWidthPx).toBe(800);
  });

  test("Next and compact stay condensed across the Classic breakpoints", () => {
    const { hideLabelsAtPx, showLabelsAtPx } = CORE_INPUT_LAYOUT;
    const condensed = { mode: "condensed", inBand: false };

    for (const width of [hideLabelsAtPx - 1, hideLabelsAtPx, showLabelsAtPx]) {
      expect(productLayout({ ...DEFAULT_PRODUCT_STATE, presentation: "next" }, width)).toEqual(
        condensed
      );
      expect(productLayout({ ...DEFAULT_PRODUCT_STATE, variant: "compact" }, width)).toEqual(
        condensed
      );
    }
    expect(productLayout(DEFAULT_PRODUCT_STATE, hideLabelsAtPx)).toEqual({
      mode: "icons",
      inBand: true,
    });
    expect(productLayout(DEFAULT_PRODUCT_STATE, showLabelsAtPx)).toEqual({
      mode: "labels",
      inBand: false,
    });
  });

  test("reset clears an in-flight send and its readout", async () => {
    const { result } = renderHook(() => useSimulatedChat({ outcome: "error" }));

    await act(() => result.current.sendMessage({ text: "Sample draft" }));
    expect(result.current.status).toBe("submitted");
    expect(result.current.lastSend?.text).toBe("Sample draft");
    act(() => result.current.reset());
    expect(result.current.status).toBe("ready");
    expect(result.current.lastSend).toBeNull();
    expect(result.current.error).toBeUndefined();
  });
});
