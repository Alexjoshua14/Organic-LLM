import type { Page } from "@playwright/test";

import { join } from "node:path";
import { expect, test } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";

test.setTimeout(60_000);

const out = process.env.CAPTURE_DIR;
let render: ReturnType<typeof buildComponentPage>;

test.beforeAll(() => {
  test.setTimeout(120_000);
  render = buildComponentPage("tests/fixtures/dissection-harness.tsx");
});

const toggle = (page: Page) => page.getByRole("button", { name: "Toggle Sidebar" });

async function open(page: Page, dark = true) {
  await render(page, dark, "surface=arcadia&sidebar=interactive");
  await expect(toggle(page)).toBeVisible();
  await expect(page.locator('[data-slot="sidebar-container"]')).toBeVisible();
  await expect
    .poll(() => page.locator(".conversation-scroll").evaluate((el) => el.scrollTop))
    .toBeGreaterThan(0);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      })
  );
}

/** Freeze the native CSS transitions on the same frame across both engines. */
async function sample(page: Page, time: number) {
  return page.evaluate((time) => {
    const panel = document.querySelector('[data-slot="sidebar-container"]')!;
    const gap = document.querySelector('[data-slot="sidebar-gap"]')!;
    const card = document.querySelector("[data-page-chrome]")!;
    const cluster = document.querySelector(".control-cluster")!;
    const title = panel.querySelector(".sidebar-wordmark")!;
    const transitions = [panel, gap, card, cluster, title]
      .flatMap((el) => el.getAnimations())
      .filter((animation): animation is CSSTransition => "transitionProperty" in animation);

    for (const transition of transitions) {
      transition.pause();
      transition.currentTime = time;
    }

    return {
      panel: panel.getBoundingClientRect().right,
      width: panel.getBoundingClientRect().width,
      viewport: window.innerHeight,
      gap: gap.getBoundingClientRect().width,
      left: card.getBoundingClientRect().left,
      inset: card.getBoundingClientRect().top,
      controls: cluster.getBoundingClientRect().top,
      bottom: card.getBoundingClientRect().bottom,
      opacity: Number(getComputedStyle(title).opacity),
      durations: transitions
        .filter((a) => a.transitionProperty !== "opacity")
        .map((a) => a.effect!.getTiming().duration),
      properties: transitions.map((a) => a.transitionProperty),
    };
  }, time);
}

test("the sidebar, page and corner controls stay together throughout a toggle", async ({
  page,
}) => {
  await open(page);
  const initial = await sample(page, 0);

  expect(initial.panel).toBe(initial.gap);
  expect(initial.inset).toBeGreaterThan(0);

  for (const closing of [true, false]) {
    await page.keyboard.press("Control+b");
    await expect(toggle(page)).toHaveAttribute("aria-expanded", String(!closing));

    for (const time of [40, 90, 150]) {
      const frame = await sample(page, time);

      expect(frame.properties).toContain("translate");
      expect(frame.properties).toContain("width");
      expect(new Set(frame.durations)).toEqual(new Set([closing ? 200 : 250]));
      if (time === 90) expect(frame.opacity).toBe(0);
      expect(frame.panel).toBeGreaterThan(0);
      expect(frame.panel).toBeLessThan(initial.width);
      expect(Math.abs(frame.panel - frame.gap)).toBeLessThanOrEqual(1);
      expect(Math.abs(frame.left - frame.gap)).toBeLessThanOrEqual(1);
      expect(Math.abs(frame.inset - frame.controls)).toBeLessThanOrEqual(1);
      expect(
        Math.abs(frame.inset - (initial.inset * frame.panel) / initial.width)
      ).toBeLessThanOrEqual(1);
      expect(Math.abs(frame.bottom - frame.viewport)).toBeLessThanOrEqual(1);
    }

    await page.evaluate(() => {
      for (const a of document.getAnimations()) if ("transitionProperty" in a) a.finish();
    });
    await expect(page.locator('[data-slot="sidebar-container"]')).toHaveJSProperty(
      "inert",
      closing
    );
    const end = await sample(page, 500);

    expect(end.gap).toBe(closing ? 0 : initial.width);
    expect(end.left).toBe(end.gap);
    expect(end.opacity).toBe(closing ? 0 : 1);
  }
});

test("rapid keyboard reversals preserve the draft, its focus and the final layout", async ({
  page,
}) => {
  await open(page);
  const draft = page.getByRole("textbox").first();

  await draft.fill("A thought in progress");
  await page.keyboard.press("Meta+b");
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Meta+b");
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
  await expect(draft).toBeFocused();
  await expect(draft).toHaveText("A thought in progress");
  const panel = page.locator('[data-slot="sidebar-container"]');

  await expect.poll(() => panel.evaluate((el) => el.getBoundingClientRect().left)).toBe(0);
  await expect
    .poll(() =>
      page
        .locator('[data-slot="sidebar-gap"]')
        .evaluate(
          (el) =>
            el.getBoundingClientRect().width ===
            document.querySelector('[data-slot="sidebar-container"]')!.getBoundingClientRect().width
        )
    )
    .toBe(true);
});

test("reduced motion settles a tall desktop sidebar immediately", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 1150 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, false);
  await expect(page.locator('[data-slot="sidebar"]')).toHaveAttribute("data-variant", "floating");
  await toggle(page).click();
  const closed = await sample(page, 0);

  expect(closed.properties).toEqual([]);
  expect(closed.panel).toBe(0);
  expect(closed.gap).toBe(0);
  expect(closed.inset).toBe(0);
  await toggle(page).click();
  const opened = await sample(page, 0);

  expect(opened.properties).toEqual([]);
  expect(opened.gap).toBe(opened.width);
  expect(opened.controls).toBe(opened.inset);
});

test("phones keep the independent sidebar sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await render(page, false, "surface=arcadia&sidebar=interactive");
  await expect(page.locator('[data-slot="sidebar-gap"]')).toHaveCount(0);
  await toggle(page).click();
  await expect(page.getByRole("dialog", { name: "Sidebar" })).toBeVisible();
  expect(await page.locator("main").evaluate((el) => el.clientWidth === window.innerWidth)).toBe(
    true
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Sidebar" })).toHaveCount(0);
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
});

for (const dark of [true, false]) {
  test(`capture sidebar motion ${dark ? "dark" : "light"}`, async ({ page }) => {
    test.skip(!out, "set CAPTURE_DIR to capture");
    await open(page, dark);
    const prefix = join(out!, `${process.env.CAPTURE_PREFIX}-${dark ? "dark" : "light"}`);

    await page.screenshot({ path: `${prefix}-open.png` });
    await page.keyboard.press("Control+b");
    await sample(page, 70);
    await page.screenshot({ path: `${prefix}-closing.png` });
    await sample(page, 500);
    await page.screenshot({ path: `${prefix}-closed.png` });
  });
}
