import type { Page } from "@playwright/test";

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

/**
 * How long CoreInput's model and effort pickers take to open, in a real engine, with the whole
 * shipped composer under a synthetic thread (tests/fixtures/core-input-selector-harness.tsx).
 * No app server or account. Timing runs from the pointer press to the second animation frame
 * after the menu has a size, so it includes the work done in between and the first paint.
 *
 * COA-934 baseline on a Raspberry Pi 5, Chromium, median of five opens: Radix Select took
 * 110 ms (Model) and 62 ms (Effort), with 250-290 ms on the first open. The non-modal menu
 * that replaced it takes about 50 ms and 30 ms. The budget below catches a return to modal
 * pickers; raise SELECTOR_BUDGET_MS on slower machines.
 *
 * Run: bun run test:composer --project chromium --grep "picker"
 */

const BUDGET_MS = Number(process.env.SELECTOR_BUDGET_MS ?? "90");
let directory: string;
let javascript: string;
let css: string;

const html = () => `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>${css}</style>
<style>body{margin:0;font-family:system-ui,sans-serif}</style>
</head><body class="bg-background text-foreground"><div id="root"></div>
<script type="module" src="/fixture.js"></script></body></html>`;

test.beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "organic-core-input-selector-"));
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

async function open(page: Page, query: string) {
  const errors: string[] = [];

  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();

    if (url.endsWith("fixture.js"))
      return route.fulfill({ contentType: "text/javascript", body: javascript });
    if (url.startsWith("http://core-input-selector.test/"))
      return route.fulfill({ contentType: "text/html", body: html() });

    // The composer's own fetches (usage, settings sync) have no server here.
    return route.fulfill({ status: 204, body: "" });
  });
  await page.goto(`http://core-input-selector.test/?${query}`);
  await expect(page.locator('[data-harness-composer] [role="textbox"]')).toBeVisible();
  expect(errors).toEqual([]);
  // Let saved-settings hydration and idle effects settle before timing anything.
  await page.waitForTimeout(1500);
}

/** Press → second frame after the picker's menu has a size. */
async function timePicker(page: Page, name: string) {
  const trigger = page.getByRole("button", { name: new RegExp(`^${name}(: |$)`) });

  await expect(trigger).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;

    w.__opened = new Promise<number>((resolve) => {
      let start = 0;

      document.addEventListener("pointerdown", () => (start = performance.now()), {
        capture: true,
        once: true,
      });
      new MutationObserver((_, observer) => {
        const menu = document.querySelector('[role="menu"]');

        if (!menu || menu.getBoundingClientRect().height === 0) return;
        observer.disconnect();
        requestAnimationFrame(() =>
          requestAnimationFrame(() => resolve(performance.now() - start))
        );
      }).observe(document.body, { childList: true, subtree: true, attributes: true });
    });
  });
  const box = await trigger.boundingBox();

  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  const ms = await page.evaluate(() => (window as unknown as { __opened: Promise<number> }).__opened);

  await page.keyboard.press("Escape");
  await expect(page.locator('[role="menu"]')).toHaveCount(0);

  return Math.round(ms);
}

const CASES = [
  { label: "classic desktop footer", query: "variant=default", viaOptions: false },
  { label: "classic compact (settings popover)", query: "variant=compact", viaOptions: true },
  { label: "next (in-flow settings)", query: "variant=default&presentation=next", viaOptions: true },
];

for (const entry of CASES) {
  test(`picker open latency: ${entry.label}`, async ({ page }, info) => {
    test.skip(info.project.name !== "chromium", "timed in Chromium only");
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, `${entry.query}&rows=200`);
    if (entry.viaOptions) {
      await page.getByRole("button", { name: "Composer options" }).click();
      await page.waitForTimeout(400);
    }
    const runs: Record<string, number[]> = { Model: [], "Reasoning effort": [] };

    for (let round = 0; round < 5; round += 1) {
      for (const name of Object.keys(runs)) {
        runs[name].push(await timePicker(page, name));
        await page.waitForTimeout(250);
      }
    }
    const median = (values: number[]) =>
      [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

    await info.attach("picker-latency.json", {
      body: JSON.stringify(runs),
      contentType: "application/json",
    });
    for (const [name, values] of Object.entries(runs)) {
      expect(median(values), `${name} median of ${values.join(", ")} ms`).toBeLessThan(BUDGET_MS);
    }
  });
}
