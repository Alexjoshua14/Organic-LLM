import type { Page } from "@playwright/test";

import { join } from "node:path";
import { expect, test } from "@playwright/test";

import { PANEL_OVERLAP_PX } from "../../components/chat/core-input/panel-placement";
import { buildComponentPage } from "../fixtures/component-browser";

/**
 * Geometry and focus in both Next composers (synthetic content, no server).
 * Screenshots are opt-in: CAPTURE_DIR=<dir> CAPTURE_PREFIX=<name> bun run test:composer --grep capture
 */
const out = process.env.CAPTURE_DIR;
const prefix = process.env.CAPTURE_PREFIX ?? "core-input";
const query = process.env.CAPTURE_QUERY ?? "";
const SYNTHETIC_THREAD_ID = "00000000-0000-4000-8000-000000000001";
let openPage: ReturnType<typeof buildComponentPage>;

test.beforeAll(() => {
  openPage = buildComponentPage("tests/fixtures/core-input-selector-harness.tsx");
});

function openComposer(page: Page, dark: boolean, params: string) {
  return openPage(page, dark, `rows=4&${params}`);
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

/**
 * The draft has stacked above its actions and the glide is over. Clicking a button that is still
 * moving makes Playwright retry and scroll the page, which can leave no room above the composer.
 */
async function stacked(page: Page) {
  await expect(page.locator('[data-expanded="true"] [data-reflow="area"]')).toBeVisible();
  // Only the reflow animations need to finish. The shell's Lumen can breathe indefinitely.
  await page.locator("[data-reflow]").evaluateAll(async (parts) => {
    await Promise.allSettled(parts.flatMap((part) => part.getAnimations().map((a) => a.finished)));
  });
}

async function checkPanelPlacement(page: Page) {
  const panel = page.getByRole("dialog", { name: "Composer settings" });
  const viewport = page.viewportSize()!;

  await expect(panel).toHaveAttribute("data-side", "top");
  await expect(panel).toHaveAttribute("data-align", viewport.width < 640 ? "center" : "start");
  await expect
    .poll(async () => {
      const bounds = (await panel.boundingBox())!;
      const shell = (await page.locator("[data-prompt-input-shell]").boundingBox())!;
      const left = viewport.width < 640 ? shell.x + (shell.width - bounds.width) / 2 : shell.x;

      return Math.max(
        Math.abs(bounds.x - left),
        Math.abs(bounds.y + bounds.height - shell.y - PANEL_OVERLAP_PX)
      );
    })
    .toBeLessThanOrEqual(1);
  const bounds = (await panel.boundingBox())!;
  const composer = (await page.locator("[data-prompt-input-shell]").boundingBox())!;

  expect(bounds.x).toBeGreaterThanOrEqual(composer.x - 1);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(composer.x + composer.width + 1);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}

async function checkNextOptions(page: Page, surface: string, phone: boolean, dark: boolean) {
  await page.addInitScript(() => {
    localStorage.setItem(
      "organic-llm-user-settings",
      JSON.stringify({ experimentalContextEffort: true })
    );
  });
  await openComposer(page, dark, `presentation=next&surface=${surface}&view=editor`);
  const editor = page.locator('[data-reflow="area"] [role="textbox"]');
  const trigger = page.getByRole("button", { name: "Composer options" });
  const panel = page.getByRole("dialog", { name: "Composer settings" });
  const toggle = () => (phone ? trigger.tap() : trigger.click());

  await editor.click();
  await page.keyboard.insertText("Keep this draft in place.");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("Save this word");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowLeft");
  await stacked(page);
  // Playwright scrolls a clipped button into view before it taps, which would read as movement.
  await trigger.scrollIntoViewIfNeeded();
  const before = await geometry(page);
  const draft = await editor.innerText();
  const checkDraft = async () => {
    await expect(editor).toBeFocused();
    expect(await editor.innerText()).toBe(draft);
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("word");
    expect(await geometry(page)).toEqual(before);
  };

  await checkDraft();
  // At rest, Options reads as one of the row's actions; open, it turns full strength.
  const color = (name: string) =>
    page
      .locator(`[data-reflow] button[aria-label="${name}"]`)
      .evaluate((node) => getComputedStyle(node).color);

  await page.mouse.move(0, 0);
  // Read both each time: either one may still be fading when the pointer leaves.
  await expect
    .poll(async () => (await color("Composer options")) === (await color("Add files")))
    .toBe(true);
  await toggle();
  await expect(panel).toBeVisible();
  await page.mouse.move(0, 0);
  await expect
    .poll(async () => color("Composer options"))
    .toBe(await page.evaluate(() => getComputedStyle(document.body).color));
  await checkDraft();
  await checkPanelPlacement(page);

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
  // The portal can be visible before the picker moves focus on the next frame.
  await expect(page.getByRole("menuitemradio", { checked: true })).toBeFocused();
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

test("reopening settings before the last close settles keeps focus in the panel", async ({
  page,
}) => {
  await openComposer(page, false, "presentation=next&surface=lab&view=editor");
  const trigger = page.getByRole("button", { name: "Composer options" });
  const panel = page.getByRole("dialog", { name: "Composer settings" });

  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(panel).toBeFocused();
  // One task, so the first close hands focus back only after the panel is open again.
  await trigger.evaluate((node: HTMLElement) => {
    node.click();

    return new Promise<void>((resolve) => {
      queueMicrotask(() => {
        node.focus();
        node.click();
        setTimeout(resolve, 50);
      });
    });
  });
  await expect(panel).toBeFocused();
});

test("typing a slash command swaps settings for the command menu", async ({ page }) => {
  await openComposer(page, true, "surface=arcadia&presentation=next");
  const editor = page.locator('[data-reflow="area"] [role="textbox"]');
  const settings = page.getByRole("dialog", { name: "Composer settings" });
  const commands = page.getByRole("listbox", { name: "Slash commands" });

  await editor.click();
  await page.getByRole("button", { name: "Composer options" }).click();
  await expect(settings).toBeVisible();
  await expect(editor).toBeFocused();
  await page.keyboard.type("/");
  await expect(commands).toBeVisible();
  await expect(settings).toBeHidden();
  await expect(editor).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(commands).toBeHidden();
  await expect(settings).toBeHidden();
});

test.describe("Next options across breakpoints", () => {
  test.use({ reducedMotion: "reduce", hasTouch: true });

  test("keeps the joint when a window crosses sm with settings open", async ({ page }) => {
    await openComposer(page, true, "surface=arcadia&presentation=next");
    const trigger = page.getByRole("button", { name: "Composer options" });

    await trigger.click();
    for (const width of [1440, 1024, 768, 640, 639, 390, 320, 768]) {
      await test.step(`viewport ${width}`, async () => {
        await page.setViewportSize({ width, height: 720 });
        await checkPanelPlacement(page);
      });
    }
    await page.locator("[data-thread-row]").first().click();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  test("short landscape viewport keeps every control reachable above a tall draft", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 568, height: 240 });
    await openComposer(page, false, "surface=arcadia&presentation=next");
    const field = page.locator('[data-reflow="area"] [role="textbox"]');

    await field.click();
    await page.keyboard.insertText("A long draft ".repeat(50));
    await expect(page.locator('[data-expanded="true"]')).toBeVisible();
    const trigger = page.getByRole("button", { name: "Composer options" });

    await trigger.focus();
    await page.keyboard.press("Enter");
    await checkPanelPlacement(page);
    const panel = page.getByRole("dialog", { name: "Composer settings" });
    const first = panel.getByRole("button").first();
    const last = panel.getByRole("button").last();

    await expect(first).toBeInViewport({ ratio: 0.95 });
    await last.focus();
    await expect(last).toBeInViewport({ ratio: 0.95 });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  });
});

test("Product story keeps preference changes and the simulated draft local", async ({ page }) => {
  const requests: string[] = [];

  page.on("request", (request) => {
    const { pathname } = new URL(request.url());

    if (request.method() !== "GET" || pathname.startsWith("/api/")) requests.push(pathname);
  });
  await page.addInitScript(() => {
    localStorage.setItem("organic-llm-prefs-timestamp", "1");
    localStorage.setItem("organic-llm-lab-core-input-v1", "{}");
    localStorage.setItem("organic-llm-web-search", "true");
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await openComposer(page, false, "surface=product&story=next-phone");
  const stage = page.locator("[data-core-input-lab-example]");
  const input = stage.getByRole("textbox").first();

  await expect(page.getByRole("combobox", { name: "Product story" })).toHaveValue("next-phone");
  await expect(stage.locator('[data-core-input-presentation="next"]')).toBeVisible();
  await input.click();
  await page.keyboard.insertText("Compare the coastal routes in a table.");
  // A pasted thread link stays text: a story has no threads to look up.
  await input.evaluate((node, text) => {
    const clipboardData = new DataTransfer();

    clipboardData.setData("text/plain", text);
    node.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData })
    );
  }, SYNTHETIC_THREAD_ID);
  await expect(input).toContainText(SYNTHETIC_THREAD_ID);
  await stacked(page);
  await stage.getByRole("button", { name: "Add files" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.getByRole("menuitem")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await stage.getByRole("button", { name: "Composer options" }).click();
  await checkPanelPlacement(page);
  const settings = page.getByRole("dialog", { name: "Composer settings" });

  await expect(settings.getByRole("slider", { name: /context effort/i })).toBeVisible();
  await settings.getByRole("button", { name: /web search/i }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Reset story" }).click();
  await expect(input).toHaveText("");
  expect(
    await page.evaluate(() => [
      localStorage.getItem("organic-llm-prefs-timestamp"),
      localStorage.getItem("organic-llm-lab-core-input-v1"),
      localStorage.getItem("organic-llm-web-search"),
    ])
  ).toEqual(["1", "{}", "true"]);
  expect(requests).toEqual([]);
});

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

      await composer.screenshot({
        path: join(out!, `${prefix}-${label}-${dark ? "dark" : "light"}.png`),
      });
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
