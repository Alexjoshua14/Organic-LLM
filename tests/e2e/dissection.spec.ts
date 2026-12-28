import type { Locator, Page } from "@playwright/test";

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

import { DISSECTION_DISMISS_SWIPE_DISTANCE } from "../../lib/dissection/motion";
import { buildComponentPage } from "../fixtures/component-browser";
import {
  DESKTOP_SIDEBAR_TRIGGER_CLASS,
  PHONE_SIDEBAR_TRIGGER_LAYOUT,
} from "../fixtures/shell-chrome";

/**
 * Dissection in the real Chat, under the shell's fixed controls (COA-878): the whole close target
 * stays clear of them at every width, and every way out returns the thread to where it was.
 * Screenshots are opt-in: CAPTURE_DIR=<dir> CAPTURE_PREFIX=<name>, with --grep capture.
 */
const out = process.env.CAPTURE_DIR;
const prefix = process.env.CAPTURE_PREFIX ?? "dissection";
/** An iPhone's top inset in standalone mode. */
const NOTCH = 59;
let openPage: ReturnType<typeof buildComponentPage>;

test.beforeAll(() => {
  test.setTimeout(120_000);
  openPage = buildComponentPage("tests/fixtures/dissection-harness.tsx");
});

const closeButton = (page: Page) => page.getByRole("button", { name: /^Close dissection/ });
const card = (page: Page) => page.locator("[data-message-dissection]");
const thread = (page: Page) => page.locator(".conversation-scroll");
const scrollTop = (target: Locator) => target.evaluate((node) => node.scrollTop);

async function openDissection(page: Page, params: string, safeAreaTop = 0) {
  await openPage(page, false, params, safeAreaTop);
  // A middle reply, so there is thread above and below to lose the place in.
  const reply = page.locator('[data-dissect-origin="reply-3"]');

  await reply.locator("[data-dissect-action]").scrollIntoViewIfNeeded();
  const before = await scrollTop(thread(page));

  await reply.locator("[data-dissect-action] button").click();
  await expect(closeButton(page)).toBeVisible();

  return before;
}

/** What a finger would hit across the element's whole box, inside its rounded corners. */
function blockers(target: Locator) {
  return target.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const radius = Math.min(
      parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0,
      box.height / 2
    );
    const found = new Set<string>();

    for (let x = 1; x < box.width; x += 3) {
      for (let y = 1; y < box.height; y += 3) {
        const cornerX = Math.max(radius - x, x - (box.width - radius), 0);
        const cornerY = Math.max(radius - y, y - (box.height - radius), 0);

        if (Math.hypot(cornerX, cornerY) > radius - 1 && cornerX > 0 && cornerY > 0) continue;
        const hit = document.elementFromPoint(box.left + x, box.top + y);

        if (!hit || !node.contains(hit)) found.add(hit?.outerHTML.slice(0, 120) ?? "off-screen");
      }
    }

    return [...found];
  });
}

test("the fixture's sidebar controls match the shell's", () => {
  const shell = readFileSync("app/session-shell.tsx", "utf8");

  expect(shell).toContain(
    `\${workspaceChromeHeight} \${workspaceChromeTop} ${PHONE_SIDEBAR_TRIGGER_LAYOUT}`
  );
  expect(shell).toContain(DESKTOP_SIDEBAR_TRIGGER_CLASS);
});

for (const surface of ["chat", "arcadia"]) {
  for (const sidebar of ["closed", "open"]) {
    test(`${surface}, sidebar ${sidebar}: the whole close target is clear at every width`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await openDissection(page, `surface=${surface}&sidebar=${sidebar}`);
      // 767 and 768 straddle the phone and desktop controls; 478 is the reported width.
      for (const width of [320, 390, 478, 640, 767, 768, 850, 1280]) {
        await test.step(`${width}px`, async () => {
          await page.setViewportSize({ width, height: 800 });
          await expect.poll(() => blockers(closeButton(page))).toEqual([]);
          const box = (await closeButton(page).boundingBox())!;

          expect(Math.round(box.width)).toBeGreaterThanOrEqual(44);
          expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
        });
      }
    });
  }

  test(`${surface}: a phone's notch moves the card and the controls together`, async ({ page }) => {
    await openDissection(page, `surface=${surface}`, NOTCH);
    await expect.poll(() => blockers(closeButton(page))).toEqual([]);
    const controls = [
      page.locator('[data-mobile-nav-chrome="sidebar-trigger"]'),
      page.locator(".control-cluster"),
      ...(surface === "arcadia" ? [page.getByRole("button", { name: "Multiagent" })] : []),
    ];
    const top = (await card(page).boundingBox())!.y;

    for (const control of controls) {
      const box = (await control.boundingBox())!;

      expect(box.y).toBeGreaterThanOrEqual(NOTCH);
      expect(box.y + box.height).toBeLessThanOrEqual(top);
    }
    if (surface === "arcadia") expect(await blockers(controls.at(-1)!)).toEqual([]);
  });
}

/** One finger, down on the target and up `dx`, `dy` away. */
async function swipe(target: Locator, dx: number, dy: number) {
  const box = (await target.boundingBox())!;
  const start = { identifier: 1, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  const end = { ...start, clientX: start.clientX + dx, clientY: start.clientY + dy };

  await target.dispatchEvent("touchstart", {
    touches: [start],
    targetTouches: [start],
    changedTouches: [start],
  });
  await target.dispatchEvent("touchend", { touches: [], targetTouches: [], changedTouches: [end] });
}

const DISMISS = DISSECTION_DISMISS_SWIPE_DISTANCE;
const waysOut: Record<string, (page: Page) => Promise<void>> = {
  "a tap near the target's top-left": (page) => closeButton(page).tap({ position: { x: 8, y: 8 } }),
  "a tap near the target's bottom-right": (page) =>
    closeButton(page).tap({ position: { x: 36, y: 36 } }),
  "a downward header swipe": (page) => swipe(page.locator("header h2"), 0, DISMISS + 4),
  Escape: (page) => page.keyboard.press("Escape"),
};

for (const [name, leave] of Object.entries(waysOut)) {
  test(`${name} closes the card and restores the thread's scroll position`, async ({ page }) => {
    const before = await openDissection(page, "surface=arcadia");

    expect(before).toBeGreaterThan(0);
    // Lose the place while the card covers the thread, so coming back has to restore it.
    await thread(page).evaluate((node) => node.scrollTo({ top: 0, behavior: "instant" }));
    await leave(page);
    await expect(card(page)).toHaveCount(0);
    expect(Math.abs((await scrollTop(thread(page))) - before)).toBeLessThanOrEqual(1);
  });
}

test("the body scrolls natively, and only a deliberate downward header swipe dismisses", async ({
  page,
}) => {
  await openDissection(page, "surface=arcadia");
  const header = page.locator("[data-message-dissection] > header");
  const body = page.locator("[data-message-dissection] > header + div");
  const threadTop = await scrollTop(thread(page));

  await body.hover();
  await page.mouse.wheel(0, 200);
  await expect.poll(() => scrollTop(body)).toBeGreaterThan(0);
  expect(await scrollTop(thread(page))).toBe(threadTop);

  // The browser owns vertical pans in the body and leaves them to the swipe in the header.
  expect(await body.evaluate((node) => getComputedStyle(node).touchAction)).toBe("auto");
  expect(await header.evaluate((node) => getComputedStyle(node).touchAction)).not.toContain(
    "pan-y"
  );

  await swipe(body, 0, DISMISS * 2);
  await swipe(header, 0, -DISMISS * 2);
  await swipe(header, DISMISS * 3, DISMISS * 2);
  await swipe(header, 0, DISMISS - 4);
  await expect(card(page)).toHaveAttribute("data-message-dissection", "reply-3");
  await expect(page.locator('[data-dissection-layer="open"]')).toBeVisible();
});

test("a real touch drag scrolls the body and dismisses from the header", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "only Chromium can send trusted touch drags");
  await openDissection(page, "surface=arcadia");
  const session = await page.context().newCDPSession(page);
  const drag = async (target: Locator, dy: number) => {
    const box = (await target.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let step = 1; step <= 8; step += 1) {
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y: y + (dy * step) / 8 }],
      });
    }
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const body = page.locator("[data-message-dissection] > header + div");

  await drag(body, -160);
  await expect.poll(() => scrollTop(body)).toBeGreaterThan(0);
  await expect(card(page)).toHaveCount(1);
  await drag(page.locator("[data-message-dissection] > header"), DISMISS + 40);
  await expect(card(page)).toHaveCount(0);
});

for (const [width, surface] of [
  [478, "chat"],
  [478, "arcadia"],
  [850, "chat"],
] as const) {
  test(`capture ${surface} ${width}`, async ({ page }) => {
    test.skip(!out, "set CAPTURE_DIR to capture");
    await page.setViewportSize({ width, height: 800 });
    await openDissection(page, `surface=${surface}`);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: join(out!, `${prefix}-${surface}-${width}.png`) });
  });
}
