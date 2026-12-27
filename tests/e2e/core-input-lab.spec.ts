import type { Page } from "@playwright/test";

import { expect, test } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";

/** The CoreInput lab's shell in a real engine: what scrolls, what stays put, and what fits. */
let openPage: ReturnType<typeof buildComponentPage>;

test.beforeAll(() => {
  openPage = buildComponentPage("tests/fixtures/core-input-lab.tsx");
});

test.use({ viewport: { width: 1024, height: 664 }, reducedMotion: "reduce" });

const messages = (page: Page) => page.getByRole("region", { name: "Sample thread" });
const shell = (page: Page) => page.locator("[data-prompt-input-shell]");
const editor = (page: Page) => page.getByRole("textbox", { name: "Prototype message" });
const controlsButton = (page: Page) => page.getByRole("button", { name: "Lab controls" });
const controls = (page: Page) => page.getByRole("complementary", { name: "Lab controls" });
const scrollTop = (page: Page) => messages(page).evaluate((node) => node.scrollTop);
const box = async (locator: ReturnType<typeof shell>) => (await locator.boundingBox())!;

/** The messages end above the composer, and the composer is wholly on screen. */
async function expectComposerClear(page: Page) {
  await expect
    .poll(async () => {
      const thread = await box(messages(page));
      const composer = await box(shell(page));

      return Math.max(
        thread.y + thread.height - composer.y,
        composer.y + composer.height - page.viewportSize()!.height
      );
    })
    .toBeLessThanOrEqual(0);
}

test("wheel and page keys scroll the messages, never the page or the composer", async ({
  page,
}) => {
  await openPage(page, false, "view=editor");
  await expect(editor(page)).toBeVisible();
  // Opens at the latest message, as a chat does.
  const end = await messages(page).evaluate((node) => node.scrollHeight - node.clientHeight);
  const composer = await box(shell(page));

  expect(end).toBeGreaterThan(0);
  await expect.poll(() => scrollTop(page)).toBeGreaterThanOrEqual(end - 1);
  // Nothing has focus yet: page keys still reach the messages.
  await page.keyboard.press("PageUp");
  await expect.poll(() => scrollTop(page)).toBeLessThan(end - 1);
  await messages(page).evaluate((node) => node.scrollTo(0, 0));
  const thread = await box(messages(page));

  await page.mouse.move(thread.x + thread.width / 2, thread.y + thread.height / 2);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(0);
  await messages(page).evaluate((node) => node.scrollTo(0, 0));
  await messages(page).focus();
  await page.keyboard.press("PageDown");
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(0);
  expect(await box(shell(page))).toEqual(composer);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expectComposerClear(page);
});

test("a growing draft and the slash menu leave the composer in place", async ({ page }) => {
  await openPage(page, true, "view=editor");
  await editor(page).click();
  const bottom = async () => {
    const { y, height } = await box(shell(page));

    return Math.round(y + height);
  };
  const before = await bottom();

  await page.keyboard.type("/");
  const menu = page.getByRole("listbox", { name: "Slash commands" });

  await expect(menu).toBeVisible();
  expect((await box(menu)).y).toBeGreaterThanOrEqual(0);
  expect(await bottom()).toBe(before);
  for (let i = 0; i < 6; i += 1) await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("option", { selected: true })).toBeInViewport({ ratio: 0.95 });
  await page.keyboard.press("Home");
  await page.keyboard.press("Escape");
  await controls(page).getByRole("button", { name: "long" }).click();
  await expect(editor(page)).toContainText("Paragraph 24");
  await expectComposerClear(page);
  expect(await bottom()).toBe(before);
  // The thread was at its end, so it stays there while the composer takes its room.
  await expect
    .poll(() =>
      messages(page).evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop)
    )
    .toBeLessThanOrEqual(1);
});

test("a resize seen first by a scroll event is not taken for the reader scrolling away", async ({
  page,
}) => {
  await openPage(page, true, "view=editor");
  await expect(editor(page)).toBeVisible();
  const toEnd = () =>
    messages(page).evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop);

  await expect.poll(toEnd).toBeLessThanOrEqual(1);
  // WebKit can deliver a queued scroll event after the region shrinks and before its observer runs.
  const gap = await messages(page).evaluate((node) => {
    node.style.maxHeight = `${node.clientHeight / 2}px`;
    const left = node.scrollHeight - node.clientHeight - node.scrollTop;

    node.dispatchEvent(new Event("scroll"));

    return left;
  });

  expect(gap).toBeGreaterThan(4);
  await expect.poll(toEnd).toBeLessThanOrEqual(1);
});

test("each stage preset lines the composer up with the messages", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPage(page, false, "view=editor");
  for (const [preset, width] of [
    ["Phone", 375],
    ["Tablet", 768],
    ["Desktop", 1024],
  ] as const) {
    await controls(page).getByRole("radio", { name: preset }).click();
    await expect.poll(async () => Math.round((await box(shell(page))).width)).toBe(width);
    const thread = await box(messages(page));
    const composer = await box(shell(page));

    expect(Math.abs(thread.x - composer.x), preset).toBeLessThanOrEqual(1);
    expect(Math.abs(thread.width - composer.width), preset).toBeLessThanOrEqual(1);
    await expectComposerClear(page);
  }
});

test("every view fits from 320 to 1440 and clears the control cluster", async ({ page }) => {
  await openPage(page, false, "view=editor");
  const overflow = () =>
    page.evaluate(() => {
      const root = document.querySelector("[data-page-chrome] > div")!;

      return Math.max(
        document.documentElement.scrollWidth - window.innerWidth,
        root.scrollWidth - root.clientWidth
      );
    });
  const clusterGap = async () => {
    const cluster = await box(page.locator(".control-cluster"));

    // Everything in the page's own header rows, against the fixed cluster.
    return page
      .locator('a[aria-label="Back to prototypes"], h1, [role="tab"], [aria-label="About this prototype"]')
      .evaluateAll(
        (nodes, { x, y, height }) =>
          nodes.every((node) => {
            const rect = node.getBoundingClientRect();

            return rect.right <= x || rect.top >= y + height;
          }),
        cluster
      );
  };

  for (const view of ["Product", "Focus", "Next"]) {
    await page.getByRole("tab", { name: view }).click();
    await expect(page.getByRole("tab", { name: view })).toHaveAttribute("aria-selected", "true");
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [768, 1024],
      [1024, 664],
      [1440, 900],
    ]) {
      await test.step(`${view} at ${width}`, async () => {
        await page.setViewportSize({ width, height });
        await expect.poll(overflow).toBeLessThanOrEqual(0);
        expect(await clusterGap()).toBe(true);
        if (view !== "Focus") await expectComposerClear(page);
      });
    }
  }
});

test("the controls work by keyboard on a narrow stage and keep the draft in view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPage(page, false, "view=editor");
  await editor(page).click();
  await page.keyboard.insertText("Keep this word");
  await page.keyboard.press("ControlOrMeta+a");
  await expect(controls(page)).toBeHidden();
  await controlsButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(controlsButton(page)).toHaveAttribute("aria-expanded", "true");
  await expect(controls(page)).toBeVisible();
  await expectComposerClear(page);

  // Formatting acts on the selection held in the draft.
  await controls(page).getByRole("button", { name: "Bold" }).focus();
  await page.keyboard.press("Enter");
  await expect(editor(page).locator("strong")).toHaveText("Keep this word");
  await controls(page).getByRole("button", { name: "Edit Markdown source" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Markdown source" })).toHaveValue(
    "**Keep this word**"
  );
  await controls(page).getByRole("button", { name: "Return to formatted editing" }).click();
  await expectComposerClear(page);

  // Focus brings a control that is scrolled out of the panel into it.
  const long = controls(page).getByRole("button", { name: "long" });

  await long.focus();
  await expect(long).toBeInViewport({ ratio: 0.95 });
  await page.keyboard.press("Enter");
  await expect(editor(page)).toContainText("Paragraph 24");
  await expectComposerClear(page);
  await page.keyboard.press("Escape");
  await expect(controls(page)).toBeHidden();
  await expect(controlsButton(page)).toBeFocused();
});

test("a local send lands in the thread and the notice says it is simulated", async ({ page }) => {
  await page.clock.install();
  await openPage(page, false, "view=editor");
  await expect(page.getByText("Local prototype. Nothing is sent to an AI.")).toBeVisible();
  await messages(page).evaluate((node) => node.scrollTo(0, 0));
  await editor(page).click();
  await page.keyboard.insertText("A thought to compare");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Simulating a response…")).toBeVisible();
  const sent = messages(page).getByRole("region", { name: "Last submitted Markdown" });

  await expect(sent.getByText("A thought to compare")).toBeInViewport();
  await page.clock.fastForward(2_000);
  await expect(page.getByText("Simulation complete.", { exact: false })).toBeVisible();
  await expect(editor(page)).toHaveText("A thought to compare");
  await expectComposerClear(page);
});
