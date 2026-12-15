import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Screenshots of the shipped CoreInput from the selector harness (synthetic content, no server),
 * for PR evidence. Opt-in: CAPTURE_DIR=<dir> CAPTURE_PREFIX=<name> bun run test:composer --grep capture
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

test.skip(!out, "set CAPTURE_DIR to capture");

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

for (const [label, width] of [
  ["phone", 390],
  ["desktop", 1280],
] as const) {
  for (const dark of [false, true]) {
    test(`capture ${label} ${dark ? "dark" : "light"}`, async ({ page }) => {
      await page.setViewportSize({ width, height: label === "phone" ? 760 : 720 });
      await page.route("**/*", (route) => {
        const url = route.request().url();

        if (url.endsWith("fixture.js"))
          return route.fulfill({ contentType: "text/javascript", body: javascript });
        if (url.startsWith("http://core-input-capture.test/"))
          return route.fulfill({ contentType: "text/html", body: html(dark) });

        return route.fulfill({ status: 204, body: "" });
      });
      await page.goto(`http://core-input-capture.test/?rows=4&${query}`);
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
