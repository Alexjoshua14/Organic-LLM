import { expect, test } from "bun:test";

const css = (await Bun.file("styles/FocusFeedback.css").text()).replace(/\/\*[\s\S]*?\*\//g, "");
const [normal, forcedColors] = css.split("@media (forced-colors: active)");

test("shared keyboard focus is a glow, never a hard line or ring", () => {
  expect(normal).toContain("box-shadow: var(--organic-focus-glow)");
  // An inset shadow, border, underline or outline is how the retired amber line would return.
  expect(normal).not.toMatch(/\binset\s+-?\d|border(?!-radius)(-\w+)*:|text-decoration|outline:(?!\s*none)/);
});

test("forced-colors mode keeps a system outline", () => {
  expect(forcedColors).toContain("outline: 2px solid Highlight");
});
