import { readFileSync } from "node:fs";
import { afterEach, expect, test } from "bun:test";
import { cleanup, screen } from "@testing-library/react";

import { AppRouterProvider } from "../helpers/app-router";
import { render } from "../helpers/render";

import { StrataCreatePageForm } from "@/app/sandbox/prototypes/strata/_components/StrataCreatePageForm";

afterEach(cleanup);

// docs/design/focus-feedback.md: Lumen is a glow. The lower-edge line belongs to buttons and links.
test("the new-page field glows as one surface and never takes the control focus line", () => {
  render(<StrataCreatePageForm dbAvailable ownerId="owner" />, { wrapper: AppRouterProvider });

  const input = screen.getByRole("textbox", { name: "Page title" });
  const field = input.parentElement!;

  expect(input.classList.contains("organic-focus")).toBe(false);
  expect(field.classList.contains("organic-lumen-field")).toBe(true);
  // Interactive hover uses the same light shadow, which would hide the change on focus.
  expect(field.classList.contains("organic-lumen-interactive")).toBe(false);
  // outline-none would also drop the forced-colors outline.
  expect(input.classList.contains("focus-visible:outline-hidden")).toBe(true);
  expect(field.contains(screen.getByRole("button", { name: "New page" }))).toBe(true);
});

test("a Lumen field wrapper glows while its text entry has keyboard focus, in both themes", () => {
  const css = readFileSync("styles/FocusFeedback.css", "utf8");
  const glow = ".organic-lumen-field:has(:is(input, textarea):focus-visible)";

  expect(css).toContain(`  ${glow} {\n    box-shadow: var(--cl-lumen-shadow-hover);`);
  expect(css).toContain(`  .dark ${glow} {\n    box-shadow: 0 0 var(--spacing-inset-lg)`);
});
