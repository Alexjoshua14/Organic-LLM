import type { Page } from "@playwright/test";

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

/**
 * The Strata note's Markdown field in a real engine (tests/fixtures/strata-markdown-note-harness.tsx)
 * with the compiled app CSS. Unit tests cover what is saved; this covers what only a browser has:
 * native typing and input rules, focus, the menu at the caret, and layout.
 *
 * Set STRATA_NOTE_SHOTS to a directory to also write screenshots of synthetic notes.
 */

let directory: string;
let javascript: string;
let css: string;

const FORMATTED =
  "# Tide pool survey\n\nThe **sheltered** pool measured *14 degrees*. See [the method](https://example.com).\n\n- Repeat at noon\n- Bring `probe-2`\n\n> Colder than last week.\n\n```ts\nconst degrees = 14;\n```";
const TABLE = "| Pool | Degrees |\n|---|---|\n| Sheltered | 14 |";

test.beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "organic-strata-note-"));
  const script = join(directory, "fixture.js");
  const sheet = join(directory, "app.css");

  execFileSync("bun", [
    "tests/fixtures/build-browser-fixture.ts",
    "tests/fixtures/strata-markdown-note-harness.tsx",
    script,
  ]);
  execFileSync("bun", [
    "tests/fixtures/build-app-css.ts",
    sheet,
    "components/chat/core-input/editor/composer-editor.css",
    "components/shared/markdown-editor/markdown-field.css",
  ]);
  javascript = readFileSync(script, "utf8");
  css = readFileSync(sheet, "utf8");
});

test.afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function open(page: Page, initial = "", dark = false) {
  await page.addInitScript((text) => {
    (window as unknown as { __initial: string }).__initial = text;
  }, initial);
  await page.route("http://note.test/**", (route) =>
    route.request().url().endsWith("fixture.js")
      ? route.fulfill({ contentType: "text/javascript", body: javascript })
      : route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><html class="${dark ? "dark" : ""}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head>
<body class="bg-background text-foreground"><div id="root"></div><script src="/fixture.js"></script></body></html>`,
        })
  );
  await page.goto("http://note.test/");
  const note = page.getByRole("textbox", { name: "Note text" });

  await expect(note).toBeVisible();

  return note;
}

const saved = (page: Page) =>
  page.evaluate(() => (window as unknown as { __saved: () => string }).__saved());
const writes = (page: Page) =>
  page.evaluate(() => (window as unknown as { __writes: number }).__writes);
const shot = async (page: Page, name: string) => {
  const target = process.env.STRATA_NOTE_SHOTS;

  if (target) await page.screenshot({ path: join(target, `${name}.png`) });
};

test("Markdown typed by hand is formatted and saved as Markdown", async ({ page }) => {
  const note = await open(page);

  await note.click();
  await page.keyboard.type("## Plan\n- first\nsecond\n\nR&D has **bold** and `code` and ");
  await page.keyboard.type("[docs](https://example.com) here");
  await expect(note.locator("h2")).toHaveText("Plan");
  await expect(note.locator("li")).toHaveCount(2);
  await expect(note.locator("strong")).toHaveText("bold");
  await expect(note.locator("a")).toHaveAttribute("href", "https://example.com");
  expect(await saved(page)).toBe(
    "## Plan\n\n- first\n- second\n\nR&D has **bold** and `code` and [docs](https://example.com) here"
  );
});

test("the slash menu opens at the caret and works from the keyboard", async ({ page }) => {
  const note = await open(page, "One\n\nTwo");

  await note.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("\n/qu");
  const menu = page.getByRole("listbox", { name: "Formatting commands" });

  await expect(menu).toBeVisible();
  const [menuBox, noteBox] = [await menu.boundingBox(), await note.boundingBox()];

  expect(menuBox!.y).toBeGreaterThan(noteBox!.y);
  expect(menuBox!.x).toBeLessThan(noteBox!.x + 60);
  await shot(page, "slash-menu");
  await page.keyboard.press("Enter");
  await page.keyboard.type("said");
  expect(await saved(page)).toBe("One\n\nTwo\n\n> said");
});

test("opening, clicking and tabbing through a note writes nothing", async ({ page }) => {
  const note = await open(page, FORMATTED);

  await note.click();
  await page.keyboard.press("ArrowUp");
  await page.getByRole("button", { name: "Before" }).focus();
  await page.keyboard.press("Tab");
  expect(await writes(page)).toBe(0);
  expect(await saved(page)).toBe(FORMATTED);
});

test("a keyboard can leave a code block", async ({ page }) => {
  const note = await open(page, "```ts\nx\n```");

  await note.locator("pre").click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+Tab");
  await expect(note).not.toBeFocused();
  expect(await saved(page)).toBe("```ts\nx\n```");
});

test("focus is visible without an outline ring", async ({ page }) => {
  const note = await open(page, "Note");
  const shadow = () => note.evaluate((element) => getComputedStyle(element).boxShadow);
  const rest = await shadow();

  await note.click();
  expect(await shadow()).not.toBe(rest);
});

for (const [name, width] of [
  ["phone", 360],
  ["desktop", 1024],
] as const) {
  test(`the toolbar and text fit a ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page, FORMATTED);
    const sizes = await page
      .getByRole("group", { name: "Text formatting" })
      .getByRole("button")
      .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().width));

    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    ).toBeLessThanOrEqual(0);
    await shot(page, `${name}-light`);
  });
}

test("unsupported syntax shows its source and the reason", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const note = await open(page, TABLE, true);

  await expect(note).toHaveValue(TABLE);
  await expect(page.getByRole("status")).toContainText("can’t keep tables");
  await shot(page, "phone-dark-source");
});

test("dark formatted note", async ({ page }) => {
  const note = await open(page, FORMATTED, true);

  await note.click();
  await expect(note).toBeFocused();
  await shot(page, "desktop-dark-focused");
});
