import type { Locator, Page } from "@playwright/test";

import { expect, test } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";

let openPage: ReturnType<typeof buildComponentPage>;
test.use({ viewport: { width: 740, height: 760 }, reducedMotion: "reduce" });
test.describe.configure({ timeout: 60_000 });
test.beforeAll(() => {
  openPage = buildComponentPage("tests/fixtures/aion-chat-harness.tsx");
});

const composer = (page: Page) => page.locator("[data-core-input-root] [data-prompt-input-shell]");
const trace = (page: Page) =>
  page.getByRole("button", { name: /10 sources .*Activity trace for Mira/ });
const jump = (page: Page) => page.getByRole("button", { name: "Scroll to latest message" });

async function waitForThread(page: Page) {
  await expect(composer(page)).toBeVisible();
  const scroller = page.locator(".conversation-scroll");
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  // Let WebKit deliver the follower's initial scroll before going the other way.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      })
  );
  // Playwright's animation switch does not pause the ambient SVG's SMIL timeline.
  await page.locator("svg:has(animate)").evaluateAll((icons) => {
    for (const icon of icons) (icon as SVGSVGElement).pauseAnimations();
  });
}

async function placeBehindInput(target: Locator) {
  await target.evaluate((node) => {
    const scroller = node.closest<HTMLElement>(".conversation-scroll")!;
    const input = document.querySelector("[data-core-input-root] [data-prompt-input-shell]")!;
    const scale = scroller.getBoundingClientRect().width / scroller.offsetWidth;
    scroller.scrollTop +=
      (node.getBoundingClientRect().top - input.getBoundingClientRect().top - 4) / scale;
  });
  await expect(jump(target.page())).toBeVisible();
  // Fractional zoom rounds scrollTop differently across engines. Require the
  // row's centre to be inside both surfaces, so clipping alone cannot pass.
  const overlaps = await target.evaluate((node) => {
    const row = node.getBoundingClientRect();
    const input = document
      .querySelector("[data-core-input-root] [data-prompt-input-shell]")!
      .getBoundingClientRect();
    const scroller = node.closest(".conversation-scroll")!.getBoundingClientRect();
    const center = row.top + row.height / 2;
    return center > input.top && center < Math.min(input.bottom, scroller.bottom);
  });
  expect(overlaps).toBe(true);
}

// Hit testing alone misses translucent text. Hiding only the scrolled content
// must not change a single pixel across the input or its outer gutters.
async function checkOcclusion(page: Page) {
  const input = (await composer(page).boundingBox())!;
  const clip = {
    x: 0,
    y: Math.ceil(input.y + 2),
    width: page.viewportSize()!.width,
    height: Math.floor(input.height - 4),
  };
  const capture = (style?: string) => page.screenshot({ clip, animations: "disabled", style });
  const actual = await capture();
  const empty = await capture(".conversation-scroll > * { visibility: hidden !important }");
  expect(actual).toEqual(empty);
}

for (const surface of ["aion", "arcadia"]) {
  test(`${surface} keeps activity and bubble edges behind the input during scrolling`, async ({
    page,
  }) => {
    await openPage(page, false, `surface=${surface}`);
    await expect(trace(page)).toBeAttached();
    await waitForThread(page);
    await placeBehindInput(trace(page));
    for (const target of [trace(page), page.getByText("Reported", { exact: true })]) {
      const overInput = await target.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return !!document
          .elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
          ?.closest("[data-core-input-root]");
      });
      expect(overInput).toBe(true);
    }
    await checkOcclusion(page);

    const bubble = page
      .locator(".user-message-surface")
      .filter({ hasText: "How does a rainbow form? Part 4" });
    await placeBehindInput(bubble);
    await checkOcclusion(page);
    await jump(page).click();
    await expect(jump(page)).toHaveCount(0);
    await expect(trace(page)).not.toBeInViewport();
  });

  test(`${surface} protects a growing dark composer at 85% zoom`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await openPage(page, true, `surface=${surface}`);
    await page.evaluate(() => {
      document.documentElement.style.zoom = "0.85";
    });
    await waitForThread(page);
    const input = composer(page);
    const editor = input.getByRole("textbox");
    const initial = (await input.boundingBox())!.height;
    await editor.focus();
    await expect(editor).toBeFocused();
    await page.keyboard.insertText("An unsent message with enough text to wrap. ".repeat(8));
    await expect.poll(async () => (await input.boundingBox())!.height).toBeGreaterThan(initial);
    await page.keyboard.press("Tab");
    await expect(editor).not.toBeFocused();
    await placeBehindInput(trace(page));
    await checkOcclusion(page);
    await expect(editor).toContainText("An unsent message");
  });
}

test("Mira returns with the page that dispatched her, before the unrelated reply", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openPage(page, true, "latest");
  await waitForThread(page);
  await expect(page.getByRole("button", { name: "Load earlier messages" })).toBeAttached();
  const summary = page.locator(".conversation-scroll summary").filter({ hasText: "Mira" });
  await expect(summary).toHaveCount(0);
  await expect(trace(page)).toHaveCount(0);
  await page.locator(".conversation-scroll").evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(trace(page)).toHaveCount(1);
  await expect(summary).toHaveCount(1);
  await expect(summary).toContainText("Three workshops have space");
  const reply = page.getByText("Mira will check which workshops have space.");
  const unrelated = page.getByText("How does a rainbow form? Part 4", { exact: true });
  expect((await reply.boundingBox())!.y).toBeLessThan((await summary.boundingBox())!.y);
  expect((await trace(page).boundingBox())!.y).toBeLessThan((await unrelated.boundingBox())!.y);
  await trace(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
  await trace(page).click();
  await expect(trace(page)).toHaveAttribute("aria-expanded", "true");
});

test("one corner toggle opens Theme, Help and Usage and restores keyboard focus", async ({
  page,
}) => {
  await openPage(page, false, "latest");
  const trigger = page.getByRole("button", { name: "Open quick settings" });
  const settings = page.getByRole("dialog", { name: "Quick settings" });
  await expect(page.locator(".control-cluster button")).toHaveCount(1);
  await trigger.press("Enter");
  await expect(settings.getByRole("group", { name: "Theme" })).toBeVisible();
  await settings.getByRole("button", { name: "Dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  const usage = settings.getByRole("button", { name: "Usage and cost" });
  await usage.press("Enter");
  const report = page.getByRole("dialog", { name: /Organic .*Usage/ });
  await report.getByRole("button", { name: "Previous" }).click();
  await page.keyboard.press("Escape");
  await expect(usage).toBeFocused();
  await settings.getByRole("button", { name: /Help/ }).press("Enter");
  await expect(page.getByRole("dialog", { name: "Guide" })).toBeVisible();
  await expect(settings).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(settings).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("Aion toolbar and global controls remain reachable in narrow and wide windows", async ({
  page,
}) => {
  // Simulate the top safe area of a standalone phone. Desktop CSS clears the inset.
  await openPage(page, false, "latest", 59);
  const presence = page.getByRole("button", { name: /Aion presence/ });
  await presence.click();
  await expect(page.getByRole("dialog", { name: "Aion presence diagnostics" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(presence).toBeFocused();
  const multiagent = page.locator("header").getByRole("button", { name: "Multiagent" });
  await expect(multiagent).toHaveCount(1);
  const buttons = page.getByRole("button", {
    name: /^(Open quick settings|Aion presence|Multiagent|Awareness on|Event bench|Surface)/,
  });
  await expect(buttons).toHaveCount(6);
  for (const width of [320, 390, 640, 700, 740, 768, 820, 1280]) {
    await page.setViewportSize({ width, height: 760 });
    const layout = await buttons.evaluateAll((buttons) => {
      const rows = new Set<number>();
      const covered = buttons.filter((button) => {
        const box = button.getBoundingClientRect();
        const y = box.top + box.height / 2;
        if (button.closest("header")) rows.add(Math.round(y));
        return !button.contains(document.elementFromPoint(box.left + box.width / 2, y));
      });
      return {
        covered: covered.map((button) => button.getAttribute("aria-label") ?? button.textContent),
        belowCorners:
          document.querySelector("header")!.getBoundingClientRect().top >=
          document.querySelector(".control-cluster")!.getBoundingClientRect().bottom,
        rows: rows.size,
        width: document.documentElement.scrollWidth,
      };
    });
    expect(layout).toEqual({ covered: [], belowCorners: true, rows: width < 700 ? 2 : 1, width });
  }
  await multiagent.click();
  await expect(page.locator('[data-arcadia-multitask-layout="dashboard"]')).toBeVisible();
  await expect(multiagent).toHaveCount(0);
});
