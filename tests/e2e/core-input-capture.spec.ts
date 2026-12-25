import type { Page } from "@playwright/test";

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Geometry and focus in both Next composers (synthetic content, no server).
 * Screenshots are opt-in: CAPTURE_DIR=<dir> CAPTURE_PREFIX=<name> bun run test:composer --grep capture
 */
const out = process.env.CAPTURE_DIR;
const prefix = process.env.CAPTURE_PREFIX ?? "core-input";
const query = process.env.CAPTURE_QUERY ?? "";
let directory: string;
let javascript = "";
let css = "";

const html = (dark: boolean) => `<!doctype html><html class="${dark ? "dark" : ""}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>${css}</style>
<style>body{margin:0;font-family:system-ui,sans-serif}</style>
</head><body class="bg-background text-foreground"><div id="root"></div>
<script type="module" src="/fixture.js"></script></body></html>`;

test.beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "organic-core-input-capture-"));
  const script = join(directory, "fixture.js");
  const sheet = join(directory, "app.css");

  execFileSync("bun", [
    "tests/fixtures/build-browser-fixture.ts",
    "tests/fixtures/core-input-selector-harness.tsx",
    script,
  ]);
  execFileSync("bun", [
    "tests/fixtures/build-app-css.ts",
    sheet,
    "components/chat/core-input/compact.css",
    "components/chat/core-input/editor/composer-editor.css",
    "styles/CoreInputMorph.css",
  ]);
  javascript = readFileSync(script, "utf8");
  css = readFileSync(sheet, "utf8");
});

test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

async function openComposer(page: Page, dark: boolean, params: string) {
  await page.route("**/*", (route) => {
    const url = route.request().url();

    if (url.endsWith("fixture.js"))
      return route.fulfill({ contentType: "text/javascript", body: javascript });
    if (url.startsWith("http://core-input-capture.test/"))
      return route.fulfill({ contentType: "text/html", body: html(dark) });

    return route.fulfill({ status: 204, body: "" });
  });
  await page.goto(`http://core-input-capture.test/?rows=4&${params}`);
}

// Include the shell, editor, each action and the lab's formatting tools. A stationary
// outer box alone misses movement inside it or in the row below it.
function geometry(page: Page) {
  return page
    .locator(
      '[data-core-input-root], [data-prompt-input-shell], [data-reflow], [data-reflow] button, [data-reflow] [role="textbox"], [aria-label="Text formatting"]'
    )
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();

        return { x, y, width, height };
      })
    );
}

async function checkPanelPlacement(page: Page, surface: string, phone: boolean) {
  const panel = page.getByRole("dialog", { name: "Composer settings" });

  await expect(panel).toHaveAttribute("data-side", surface === "lab" ? "bottom" : "top");
  const bounds = (await panel.boundingBox())!;
  const shell = (await page.locator("[data-prompt-input-shell]").boundingBox())!;

  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  if (surface === "lab") {
    expect(bounds.y).toBeGreaterThanOrEqual(shell.y + shell.height - 1);
    if (phone) {
      const tools = (await page.getByLabel("Text formatting").boundingBox())!;

      expect(bounds.y + bounds.height).toBeLessThanOrEqual(tools.y);
    }
  } else {
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(shell.y + 1);
  }
}

async function checkNextOptions(page: Page, surface: string, phone: boolean, dark: boolean) {
  await page.addInitScript(() => {
    localStorage.setItem(
      "organic-llm-user-settings",
      JSON.stringify({ experimentalContextEffort: true })
    );
  });
  await openComposer(page, dark, `presentation=next&surface=${surface}`);
  const editor = page.locator('[data-reflow="area"] [role="textbox"]');
  const trigger = page.getByRole("button", { name: "Composer options" });
  const panel = page.getByRole("dialog", { name: "Composer settings" });
  const toggle = () => (phone ? trigger.tap() : trigger.click());

  await editor.click();
  await page.keyboard.insertText("Keep this draft in place.");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("Save this word");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowLeft");
  await expect(page.locator('[data-expanded="true"] [data-reflow="area"]')).toBeVisible();
  // Only the reflow animations need to finish. The shell's Lumen can breathe indefinitely.
  await page.locator("[data-reflow]").evaluateAll(async (parts) => {
    await Promise.allSettled(parts.flatMap((part) => part.getAnimations().map((a) => a.finished)));
  });
  const before = await geometry(page);
  const draft = await editor.innerText();
  const checkDraft = async () => {
    await expect(editor).toBeFocused();
    expect(await editor.innerText()).toBe(draft);
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("word");
    expect(await geometry(page)).toEqual(before);
  };

  await checkDraft();
  await toggle();
  await expect(panel).toBeVisible();
  await checkDraft();
  await checkPanelPlacement(page, surface, phone);

  await toggle();
  await expect(panel).toBeHidden();
  await checkDraft();
  await toggle();
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await checkDraft();

  // Enter the panel by keyboard, then dismiss the nested menu and panel in order.
  await page.keyboard.press("Shift+Tab");
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel).toBeFocused();
  expect(await geometry(page)).toEqual(before);
  await page.keyboard.press("Tab");
  const model = panel.getByRole("button", { name: /^Model: / });

  await expect(model).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(model).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(await geometry(page)).toEqual(before);
  await page.keyboard.press("Tab");
  await checkDraft();
}

for (const phone of [true, false]) {
  test.describe(`Next options on ${phone ? "phone" : "desktop"}`, () => {
    test.use({
      viewport: phone ? { width: 360, height: 760 } : { width: 1440, height: 900 },
      hasTouch: phone,
      isMobile: phone,
    });

    for (const surface of ["arcadia", "lab"]) {
      for (const dark of [false, true]) {
        const theme = dark ? "dark" : "light";

        test(`${surface} ${theme} keeps the draft and controls still`, async ({ page }) => {
          await checkNextOptions(page, surface, phone, dark);
        });
      }
    }
  });
}

for (const [label, width] of [
  ["phone", 390],
  ["desktop", 1280],
] as const) {
  for (const dark of [false, true]) {
    test(`capture ${label} ${dark ? "dark" : "light"}`, async ({ page }) => {
      test.skip(!out, "set CAPTURE_DIR to capture");
      await page.setViewportSize({ width, height: label === "phone" ? 760 : 720 });
      await openComposer(page, dark, query);
      const field = page.locator('[data-harness-composer] [role="textbox"]');

      await expect(field).toBeVisible();
      await page.waitForTimeout(1200);
      await field.click();
      await page.keyboard.type("Sketch a calm onboarding flow for the synthetic demo workspace");
      await page.waitForTimeout(400);
      const composer = page.locator("[data-harness-composer]");

      await composer.screenshot({ path: join(out!, `${prefix}-${label}-${dark ? "dark" : "light"}.png`) });
      const options = page.getByRole("button", { name: "Composer options" });

      if (await options.isVisible()) {
        await options.click();
        await page.waitForTimeout(500);
        await page.screenshot({
          path: join(out!, `${prefix}-${label}-${dark ? "dark" : "light"}-settings.png`),
        });
      }
    });
  }
}
