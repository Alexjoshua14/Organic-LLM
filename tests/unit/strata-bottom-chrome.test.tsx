import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, screen } from "@testing-library/react";

import { render } from "../helpers/render";

import { StrataShellBottomChrome } from "@/app/sandbox/prototypes/strata/_components/strata-shell/StrataShellBottomChrome";

type Props = Parameters<typeof StrataShellBottomChrome>[0];

const props: Props = {
  activeTab: "source",
  setActiveTab: () => {},
  layout: "raw",
  setLayout: () => {},
  state: "changed",
  hasSynthesis: true,
  isGenerating: false,
  reduceMotion: true,
  onGenerate: () => {},
  onStop: () => {},
};
const nav = () => screen.getByRole("navigation", { name: "Page views" });
const lenses = () => nav().querySelectorAll("[data-strata-selected-view]");

const matchMedia = window.matchMedia;
let solidQuery = "";

beforeEach(() => {
  solidQuery = "";
  window.matchMedia = ((media: string) => ({
    media,
    matches: solidQuery !== "" && media.includes(solidQuery),
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  window.matchMedia = matchMedia;
});

describe("Strata bottom navigation", () => {
  test("every action state leaves the views in their own column", () => {
    const { rerender } = render(<StrataShellBottomChrome {...props} />);
    const classes = nav().className;
    const states: [Partial<Props>, string | null][] = [
      [{ activeTab: "settings" }, null],
      [{ state: "empty" }, null],
      [{ state: "changed" }, "Update"],
      [{ state: "new", hasSynthesis: false }, "Generate"],
      [{ isGenerating: true }, "Stop"],
      [{ isGenerating: true, activeTab: "settings" }, "Stop"],
    ];

    for (const [state, action] of states) {
      rerender(<StrataShellBottomChrome {...props} {...state} />);
      expect(nav().className).toBe(classes);
      // Outside the nav, so the action's width can't reach it.
      const buttons = screen.getAllByRole("button").filter((button) => !nav().contains(button));

      expect(buttons.map((button) => button.textContent)).toEqual(action ? [action] : []);
    }
    expect(classes).toContain("@3xl:col-start-2");
    expect(classes).toContain("order-last");
    // Without a bounded column the tabs overflow a 320px page.
    expect(nav().parentElement!.className).toContain("grid-cols-1");
  });

  test("one lens is kept across views, hidden from assistive technology", () => {
    const { rerender } = render(<StrataShellBottomChrome {...props} />);
    const [lens] = lenses();

    for (const activeTab of ["synthesis", "settings"] as const) {
      rerender(<StrataShellBottomChrome {...props} activeTab={activeTab} />);
      expect(lenses()).toHaveLength(1);
      expect(lenses()[0]).toBe(lens);
      const pressed = screen.getAllByRole("button", { pressed: true });

      expect(pressed.map((button) => button.getAttribute("aria-label")?.toLowerCase())).toEqual([
        activeTab,
      ]);
    }
    expect(lens!.getAttribute("aria-hidden")).toBe("true");
  });

  test("the lens follows the selected button without animating when motion is reduced", () => {
    const { rerender } = render(<StrataShellBottomChrome {...props} />);
    const settings = screen.getByRole("button", { name: "Settings" });

    Object.defineProperties(settings, { offsetLeft: { value: 300 }, offsetWidth: { value: 44 } });
    rerender(<StrataShellBottomChrome {...props} activeTab="settings" />);
    const lens = lenses()[0] as HTMLElement;

    expect(lens.style.transform).toBe("translateX(300px)");
    expect(lens.style.width).toBe("44px");
    expect(lens.className).not.toContain("transition");
    expect(lens.querySelector("[data-voice-fluid-glass]")).toBeNull();
    expect(lens.querySelector("[data-voice-bar-fallback]")).not.toBeNull();
  });

  for (const query of ["prefers-reduced-transparency", "prefers-contrast", "forced-colors"]) {
    test(`${query} keeps the CSS surface instead of FluidGlass`, () => {
      solidQuery = query;
      render(<StrataShellBottomChrome {...props} reduceMotion={false} />);
      expect(lenses()[0]!.querySelector("[data-voice-fluid-glass]")).toBeNull();
      expect(lenses()[0]!.querySelector("[data-voice-bar-fallback]")).not.toBeNull();
    });
  }

  test("icon-only views keep their names, and views stay native buttons", () => {
    const setActiveTab = mock(() => {});
    const setLayout = mock(() => {});

    render(
      <StrataShellBottomChrome {...props} setActiveTab={setActiveTab} setLayout={setLayout} />
    );
    for (const name of ["Compare", "Settings"]) {
      expect(screen.getByRole("button", { name }).textContent).toBe("");
    }
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(setLayout).toHaveBeenCalledWith("split");
    expect(setActiveTab).toHaveBeenCalledWith("source");
  });
});
