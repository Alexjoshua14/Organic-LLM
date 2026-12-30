import type { Page } from "@playwright/test";

import { expect, test } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";

let openPage: ReturnType<typeof buildComponentPage>;

test.use({ reducedMotion: "reduce" });
test.describe.configure({ timeout: 60_000 });
test.beforeAll(() => {
  openPage = buildComponentPage("tests/fixtures/jev-stage-scroll-harness.tsx");
});

function positions(page: Page) {
  return page.evaluate(() => {
    const bounds = (selector: string) => {
      const { top, bottom } = document.querySelector(selector)!.getBoundingClientRect();

      return [Math.round(top), Math.round(bottom)];
    };

    return {
      stage: bounds(".organic-stage"),
      orb: bounds(".stage-agent-mark"),
      composer: bounds(".stage-composer-slot"),
      page: document.querySelector("[data-page-chrome]")!.scrollTop,
      window: window.scrollY,
    };
  });
}

for (const { width, height, sidebar } of [
  { width: 1024, height: 664, sidebar: false },
  { width: 1024, height: 664, sidebar: true },
  { width: 1440, height: 900 },
  { width: 844, height: 390 },
  { width: 390, height: 844 },
]) {
  test(`Jev Stage keeps the orb and composer anchored at ${width}×${height}${sidebar ? " with sidebar" : ""}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openPage(page, true, "");
    const reply = page.getByRole("region", { name: "Organic’s response" });
    const minimize = page.getByRole("button", { name: "Minimize Insight" });

    await expect(reply).toBeVisible();
    if (await minimize.isVisible()) await minimize.click();
    await page.getByRole("button", { name: "Give response more room" }).press("Enter");
    await expect(page.getByRole("button", { name: "Return to the stage" })).toBeVisible();

    if (sidebar) {
      // The narrower workspace switches to the compact composer at the same window size.
      await page.getByRole("button", { name: "Toggle Sidebar" }).click();
    }
    // The empty compact draft can start stacked while fonts load. Wait for its single
    // row before measuring the grid, so normal reflow is not mistaken for scrolling.
    // At 844px the composer rests on its compact breakpoint. Measured with its border, as
    // `useCoreInputLayout` does, it keeps the full layout.
    if (sidebar || width < 844) {
      await expect(page.locator(".stage-core-input .core-input-compact-row")).toHaveAttribute(
        "data-expanded",
        "false"
      );
    }

    await expect(reply.getByText("Bed 1", { exact: true })).toBeInViewport();
    await expect(reply.getByText("Bed 24")).not.toBeInViewport();
    await reply.hover();
    const before = await positions(page);

    expect(before.stage).toEqual([0, height]);
    expect(before.composer[1]).toBeLessThanOrEqual(height);
    expect(before.page).toBe(0);
    expect(before.window).toBe(0);

    await page.mouse.wheel(0, await reply.evaluate((element) => element.scrollHeight));
    await expect(reply.getByText("Bed 24")).toBeInViewport();
    await expect(reply.getByText("Bed 1", { exact: true })).not.toBeInViewport();

    // Keep wheeling over the bottom gutter, then read back up with the keyboard.
    await page.mouse.move(width / 2, height - 2);
    await page.mouse.wheel(0, height);
    await reply.press("Home");
    await expect(reply.getByText("Bed 1", { exact: true })).toBeInViewport();
    expect(await positions(page)).toEqual(before);

    // Even programmatic scrolling (for instance, when a control gains focus) must stay local.
    await page
      .locator("[data-page-chrome]")
      .evaluate((shell) => shell.scrollTo(0, shell.scrollHeight));
    expect(await positions(page)).toEqual(before);
  });
}
