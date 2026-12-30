import type { Page } from "@playwright/test";

import { expect, test } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";

let render: ReturnType<typeof buildComponentPage>;

test.beforeAll(() => {
  render = buildComponentPage("tests/fixtures/submit-key-harness.tsx");
});

/** Safari on a Mac never focuses a button on click. Playwright's WebKit does, so take it away. */
async function clickLikeSafari(page: Page) {
  await page.addInitScript(() => {
    addEventListener("mousedown", (event) => {
      if (!(event.target as Element).closest("button")) return;
      event.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur();
    });
  });
}

async function openRecorder(page: Page) {
  await clickLikeSafari(page);
  await render(page, false, "");
  await page.getByRole("button", { name: /Send key/ }).click();
  await page.getByText("Record a shortcut or a two-step sequence.").click();
  await page.getByRole("button", { name: "Record send keys" }).click();
  await expect(page.getByText("Listening. Press your key combination.")).toBeVisible();
}

test("the recorder holds a Lumen glow only while it listens", async ({ page }) => {
  await openRecorder(page);
  const shadow = () =>
    page.locator("button[aria-pressed]").evaluate((button) => getComputedStyle(button).boxShadow);

  // The light theme's Lumen: the soft shadow of the dark surface, blurred, never a line.
  expect(await shadow()).toContain("0px 2px 8px -2px");
  await page.keyboard.press("Tab");
  await page.mouse.move(0, 0);
  await expect.poll(shadow).not.toContain("0px 2px 8px -2px");
});

test("records Ctrl+X then Ctrl+S after a click that leaves the button unfocused", async ({
  page,
}) => {
  await openRecorder(page);
  await page.keyboard.press("Control+x");
  await page.keyboard.press("Control+s");
  await page.getByRole("button", { name: "Save" }).click();

  // The Guide shows the key that was just saved.
  await expect(page.getByRole("img", { name: "Control X then Control S" })).toBeVisible();
});

test("a recorded app shortcut is explained, not run, and the next press is a fresh try", async ({
  page,
}) => {
  await openRecorder(page);
  await page.keyboard.press("Control+k");
  await expect(page.getByText(/Organic already uses .* for “Jump to an idea”/)).toBeVisible();
  await expect(page.locator("[data-launcher]")).toHaveText("closed");
  await page.keyboard.press("Control+j");
  await expect(page.getByRole("button", { name: "Save" })).toBeEnabled();
});

test("Esc stops listening without closing what's behind; Tab moves on from the recorder", async ({
  page,
}) => {
  await openRecorder(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Record send keys" })).toBeFocused();
  await expect(page.locator("[data-escapes]")).toHaveText("0");

  // Once it has stopped, the app's shortcuts work again.
  await page.keyboard.press("Control+k");
  await expect(page.locator("[data-launcher]")).toHaveText("open");

  await page.getByRole("button", { name: "Record send keys" }).click();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Record send keys" })).toBeVisible();
  await expect(page.getByText("Listening. Press your key combination.")).toHaveCount(0);
});

for (const [width, height] of [
  [1440, 900],
  [1024, 664],
  [768, 900],
  [390, 844],
]) {
  test(`lab controls stay clear of the app's own controls at ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await render(page, false, "view=lab");
    const cluster = (await page.locator(".control-cluster").boundingBox())!;
    const buttons = page.getByRole("group", { name: "Lab controls" }).getByRole("button");

    for (const button of await buttons.all()) {
      const box = (await button.boundingBox())!;
      const apart = box.x + box.width <= cluster.x || box.y >= cluster.y + cluster.height;

      expect(apart, await button.innerText()).toBe(true);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
  });
}
