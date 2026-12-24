import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, screen } from "@testing-library/react";

import { render } from "../helpers/render";

import { StrataShellStatusFooter } from "@/app/sandbox/prototypes/strata/_components/strata-shell/StrataShellStatusFooter";

afterEach(cleanup);

const footer = (state: "idle" | "loading" | "completed" | "error", text = "") => (
  <StrataShellStatusFooter actionStatus={{ state, text }} onDismissStatus={() => {}} />
);

describe("Strata generation status", () => {
  test("announces through one live region that exists before the first status", () => {
    const { rerender } = render(footer("idle"));
    const live = screen.getByRole("status");

    expect(live.textContent).toBe("");

    for (const text of ["Refining draft…", "Composing synthesis…"]) {
      rerender(footer("loading", text));
      expect(screen.getByRole("status")).toBe(live);
      expect(live.textContent).toBe(text);
    }
    // ProcessingTextBurn carries its own live region; the visible label must not repeat it.
    expect(document.querySelector('[aria-live="polite"]')?.closest("[aria-hidden]")).toBeTruthy();

    rerender(footer("completed", "Draft updated. Synthesis kept."));
    expect(live.textContent).toBe("Draft updated. Synthesis kept.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("an error is announced once, as an alert", () => {
    render(footer("error", "Couldn’t reach Strata."));

    expect(screen.getByRole("alert").textContent).toBe("Couldn’t reach Strata.");
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("button", { name: "Dismiss status" })).toBeTruthy();
  });

  test("the shimmer uses readable text colors on an opaque surface", () => {
    render(footer("loading", "Refining draft…"));
    const label = document.querySelector(".processing-text-burn")!;

    expect(label.classList.contains("processing-text-burn--readable")).toBe(true);
    expect(label.closest(".bg-background")).toBeTruthy();

    const css = readFileSync("styles/ProcessingTextBurn.css", "utf8");

    expect(css).toContain("--ptb-shine-dim: var(--muted-foreground);");
    expect(css).toContain("--ptb-shine-bright: var(--foreground);");
  });
});
