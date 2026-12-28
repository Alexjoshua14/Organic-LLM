import { join } from "node:path";
import { expect, test } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";

/**
 * Pull request evidence for the read-aloud and live voice bars (synthetic content, no server).
 * Opt-in: CAPTURE_DIR=<dir> CAPTURE_PREFIX=<name> bun run test:composer --grep "voice bars capture"
 */
const out = process.env.CAPTURE_DIR;
const prefix = process.env.CAPTURE_PREFIX ?? "voice-bars";
const VIEWPORTS = {
  desktop: { width: 1024, height: 560 },
  phone: { width: 375, height: 667 },
};

test.describe("voice bars capture", () => {
  test.skip(!out, "Set CAPTURE_DIR to write screenshots.");
  let openPage: ReturnType<typeof buildComponentPage>;

  test.beforeAll(() => {
    openPage = buildComponentPage("tests/fixtures/voice-bars-harness.tsx");
  });

  for (const [size, viewport] of Object.entries(VIEWPORTS)) {
    for (const theme of ["light", "dark"] as const) {
      test(`${size} ${theme}`, async ({ browser }) => {
        const context = await browser.newContext({
          viewport,
          colorScheme: theme,
          deviceScaleFactor: 2,
          hasTouch: size === "phone",
        });
        const page = await context.newPage();
        const shoot = (name: string) =>
          page.screenshot({ path: join(out!, `${prefix}-${size}-${theme}-${name}.png`) });

        for (const surface of ["composer", "page"] as const) {
          const suffix = surface === "page" ? "-no-composer" : "";

          await openPage(page, theme === "dark", surface === "page" ? "composer=0" : "steer=1");
          await page.getByRole("button", { name: "Read aloud" }).click();
          await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
          await page.getByRole("slider", { name: "Seek" }).fill("42");
          await page.mouse.move(0, 0);
          await page.waitForTimeout(700);
          await shoot(`read-aloud${suffix}`);

          await page.getByRole("button", { name: "Start voice" }).click();
          await expect(page.locator("[data-voice-live-bar]")).toBeVisible();
          await page.mouse.move(0, 0);
          await page.waitForTimeout(1500);
          await shoot(`live${suffix}`);

          await page.evaluate(() =>
            (window as unknown as { __voice: (mode: string) => void }).__voice("paused")
          );
          await page.waitForTimeout(700);
          await shoot(`paused${suffix}`);
        }
        await context.close();
      });
    }
  }
});
