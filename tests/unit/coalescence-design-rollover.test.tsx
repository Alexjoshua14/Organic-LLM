import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { RolloverLabel } from "@coalescence-labs/design/rollover";
import { cleanup, render } from "@testing-library/react";

const root = resolve(import.meta.dir, "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const css = read("llm/design/css/rollover.css");
const source = read("llm/design/src/rollover/rollover-label.tsx");

afterEach(cleanup);

function mount(open: boolean) {
  const view = render(
    <button type="button">
      <RolloverLabel closed="Show more" open={open} opened="Show less" />
    </button>
  );

  return { button: view.getByRole("button"), view };
}

const words = (button: HTMLElement) =>
  [...button.querySelectorAll<HTMLElement>(".rollover-word")].map((word) => ({
    side: word.dataset.side,
    text: word.textContent,
  }));

describe("@coalescence-labs/design rollover — label", () => {
  test("screen readers get the current wording, and never the letters", () => {
    const { button, view } = mount(false);

    expect(view.getByRole("button", { name: "Show more" })).toBe(button);
    expect(button.querySelector(".rollover-label")?.getAttribute("aria-hidden")).toBe("true");
    view.rerender(
      <button type="button">
        <RolloverLabel open closed="Show more" opened="Show less" />
      </button>
    );
    expect(view.getByRole("button", { name: "Show less" })).toBe(button);
  });

  test("only the endings roll; what both wordings share stays put", () => {
    const { button } = mount(false);

    expect(words(button)).toEqual([
      { side: undefined, text: "Show " },
      { side: "closed", text: "more" },
      { side: "open", text: "less" },
    ]);
    expect(button.querySelectorAll(".rollover-swap .rollover-word")).toHaveLength(2);
  });

  test("the state is on the label, which is the button's direct child", () => {
    for (const open of [false, true]) {
      const { button, view } = mount(open);
      const label = button.querySelector<HTMLElement>(".rollover-label");

      expect(label?.parentElement).toBe(button);
      expect(label?.dataset.open).toBe(String(open));
      view.unmount();
    }
  });

  test("a roll starts with the ending, and a ripple runs on across the whole label", () => {
    const { button } = mount(false);
    const order = (side: string, name: string) =>
      [...button.querySelectorAll<HTMLElement>(`[data-side="${side}"] .rollover-letter`)].map(
        (letter) => letter.style.getPropertyValue(name)
      );

    for (const side of ["closed", "open"]) {
      expect(order(side, "--cl-rollover-letter")).toEqual(["0", "1", "2", "3"]);
      expect(order(side, "--cl-rollover-place")).toEqual(["5", "6", "7", "8"]);
    }
  });
});

describe("@coalescence-labs/design rollover.css", () => {
  test("keeps the approved timings", () => {
    for (const token of [
      "--cl-rollover-duration: 280ms;",
      "--cl-rollover-ripple: 320ms;",
      "--cl-rollover-stagger: 14ms;",
      "--cl-rollover-ease: cubic-bezier(0.22, 1, 0.36, 1);",
    ]) {
      expect(css).toContain(`  ${token}`);
    }
    expect(css).toMatch(/@keyframes rollover-ripple \{\s*40% \{\s*transform: translateY\(-18%\);/);
  });

  test("every CSS variable it defines or reads carries its own prefix", () => {
    const names = [...`${css}${source}`.matchAll(/(?<![\w-])--[a-z][\w-]*/g)].map((m) => m[0]);

    expect(names.length).toBeGreaterThan(10);
    expect(names.filter((name) => !name.startsWith("--cl-rollover-"))).toEqual([]);
  });

  test("moves only when motion is welcome, and ripples only where there is hover", () => {
    const [still, moving] = css.split("@media (prefers-reduced-motion: no-preference)");

    expect(still).not.toMatch(/^\s*(?:transition|animation)\s*:/m);
    expect(moving).toMatch(/\.rollover-letter \{\s*transition:/);
    expect(moving).toMatch(
      /@media \(hover: hover\) \{\s*button:hover > \.rollover-label \.rollover-letter \{\s*animation:/
    );
  });

  test("stands on its own: no app imports, tokens or utility classes", () => {
    expect([...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1])).toEqual(["react"]);
    for (const [, className] of source.matchAll(/className="([^"]+)"/g)) {
      expect(css).toContain(`.${className}`);
    }
  });
});

describe("@coalescence-labs/design parts", () => {
  const pkg = JSON.parse(read("llm/design/package.json")) as {
    exports: Record<string, string | { import: string }>;
  };
  const parts = Object.entries(pkg.exports).flatMap(([name, target]) =>
    typeof target === "string" ? [] : [{ name: name.slice(2), bundle: target.import }]
  );

  // The survey skill finds a part by its name, so every place has to use the same one.
  test("each part has one name for its entry, CSS, source and spec", () => {
    expect(parts.map((part) => part.name)).toEqual(["lumen", "rollover"]);

    for (const { name, bundle } of parts) {
      expect(bundle).toBe(`./dist/${name}.js`);
      expect(read("llm/design/tsup.config.ts")).toContain(`${name}: "src/${name}/index.ts"`);
      expect(pkg.exports[`./${name}.css`]).toBe(`./css/${name}.css`);
      expect(existsSync(resolve(root, `llm/design/css/${name}.css`))).toBe(true);
      expect(existsSync(resolve(root, `docs/design/${name}.md`))).toBe(true);
      expect(read("llm/design/skills/survey/SKILL.md")).toContain(`\`${name}\``);
    }
  });

  // The component does not bring its CSS along, so a missing import would show both wordings.
  test("Organic loads the CSS of every part from the package source", () => {
    for (const { name } of parts) {
      expect(read("styles/globals.css")).toContain(`@import "../llm/design/css/${name}.css";`);
    }
  });
});
