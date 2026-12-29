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

async function waitForInitialScroll(scroller: Locator) {
  await expect.poll(() => scrollTop(scroller)).toBeGreaterThan(500);
  // The follower positions itself from a ResizeObserver. Let WebKit deliver its initial
  // scroll event before simulating a second, opposite scroll.
  await scroller.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      })
  );
}

test("switching Arcadia threads opens at the latest reply with a working editor and actions", async ({
  page,
}) => {
  await openPage(page, true, "surface=arcadia&paged&switch");
  const scroller = thread(page);

  await waitForInitialScroll(scroller);
  await scroller.evaluate((node) => {
    node.scrollTop = node.scrollTop / 2;
  });
  await page.evaluate(() => window.dispatchEvent(new Event("switch-thread")));
  const latest = page.locator('[data-dissect-origin="reply-5"]');

  await expect(latest).toBeInViewport();
  await expect(page.locator('[data-dissect-origin^="prior-"]')).toHaveCount(0);
  await expect
    .poll(() => scroller.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThan(4);

  const editor = page.locator(".editor-surface[contenteditable=true]");

  await editor.click();
  await page.keyboard.type("New thread draft");
  await expect(editor).toHaveText("New thread draft");

  const dissect = latest.getByRole("button", { name: /^Dissect:/ });
  await dissect.focus();
  await expect(page.getByRole("tooltip")).toContainText("Dissect");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toBeHidden();
  await editor.focus();
  await dissect.focus();
  await expect(page.getByRole("tooltip")).toContainText("Dissect");
  await page.keyboard.press("Enter");
  await expect(closeButton(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card(page)).toHaveCount(0);
  await expect(editor).toHaveText("New thread draft");
});

test("a large pasted prompt keeps whole Markdown blocks through Show more and Show less", async ({
  page,
}) => {
  await openPage(page, true, "surface=arcadia&paged&paste");
  await waitForInitialScroll(thread(page));
  const preview = page.locator(".user-message-faded");
  const end = page.getByRole("link", { name: "observations" });

  await expect(preview).toContainText("Red light");
  await expect(preview).toContainText("Violet light");
  await expect(page.getByText("Sample 240")).toHaveCount(0);
  await page.getByRole("button", { name: "Show more", exact: true }).click();
  await expect(page.getByText("Sample 240")).toBeAttached();
  await expect(end).toHaveAttribute("href", "https://example.org/optics");
  await page.getByRole("button", { name: "Show less", exact: true }).click();
  await expect(end).toHaveCount(0);
  await expect(preview).toContainText("Violet light");
});

test("deferred settings open on first use and reopen after dismissal", async ({ page }) => {
  await openPage(page, true, "surface=arcadia&paged");
  await waitForInitialScroll(thread(page));
  for (const name of ["Chat settings", "Quick settings"]) {
    const dialog = page.getByRole("dialog", { name });

    for (let attempt = 0; attempt < 2; attempt++) {
      if (name === "Chat settings") await page.keyboard.press("Control+.");
      else await page.getByRole("button", { name: "Open quick settings" }).click();
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }
  }
});

// Opt in to timings on an idle machine. CI asserts behavior above, never a wall-clock budget.
test.describe("Arcadia opening benchmark", () => {
  test.use({ viewport: { width: 1512, height: 982 }, hasTouch: false });

  for (const mode of ["fresh", "switch"]) {
    test(`latest ten of 222 messages, ${mode}`, async ({ context }) => {
      test.skip(!process.env.ARCADIA_BENCHMARK, "set ARCADIA_BENCHMARK=1 to time openings");
      test.setTimeout(180_000);
      const paste = process.env.ARCADIA_BENCHMARK === "paste";
      const times: number[] = [];
      const paints: number[] = [];

      for (let i = 0; i <= 9; i++) {
        const page = await context.newPage();

        try {
          await page.addInitScript(() => {
            const check = () => {
              const scroller = document.querySelector(".conversation-scroll");
              const latest = document.querySelector('[data-dissect-origin="reply-110"]');
              const editor = document.querySelector(".editor-surface[contenteditable=true]");

              if (
                !latest?.textContent?.includes("one color to your eye.") ||
                !editor ||
                !scroller ||
                scroller.scrollTop <= 0
              ) {
                requestAnimationFrame(check);
                return;
              }

              requestAnimationFrame(() => performance.measure("arcadia:ready", "arcadia:open"));
            };

            requestAnimationFrame(check);
          });
          await openPage(
            page,
            true,
            "surface=arcadia&paged&benchmark" +
              (mode === "switch" ? "&switch" : "") +
              (paste ? "&paste" : "")
          );
          if (mode === "switch") {
            await waitForInitialScroll(thread(page));
            await page.evaluate(() => window.dispatchEvent(new Event("switch-thread")));
          }
          await page.waitForFunction(() => performance.getEntriesByName("arcadia:ready").length);
          const duration = await page.evaluate(
            () => performance.getEntriesByName("arcadia:ready")[0].duration
          );

          if (i > 0) times.push(Math.round(duration));
          await expect(page.locator("[data-dissect-origin]")).toHaveCount(5);
          await expect(page.locator('[data-dissect-origin="reply-110"]')).toBeInViewport();
          await expect(thread(page).getByText(/^How does a rainbow form/)).toHaveCount(5);
          if (paste) await expect(page.locator(".user-message-faded")).toHaveCount(1);
          if (i > 0 && mode === "fresh") {
            const paint = await page.evaluate(() => {
              const [entry] = performance.getEntriesByName("first-contentful-paint");

              return (
                entry && entry.startTime - performance.getEntriesByName("arcadia:open")[0].startTime
              );
            });

            if (paint >= 0) paints.push(Math.round(paint));
          }
        } finally {
          await page.close();
        }
      }

      times.sort((a, b) => a - b);
      paints.sort((a, b) => a - b);
      console.info("Arcadia opening (ms, local render only)", {
        mode,
        paste,
        median: times[4],
        times,
        ...(paints.length === times.length && { firstContentfulPaintMedian: paints[4] }),
      });
    });
  }
});

/** Exercise history in the real Arcadia scroller, including the overlays and the SDK's follower. */
test("Arcadia loads earlier messages only on the way up and keeps the reader's place", async ({
  page,
}) => {
  const requests: string[] = [];

  page.on("request", (request) => {
    if (request.url().includes("/arcadia/messages")) requests.push(request.url());
  });
  await openPage(page, false, "surface=arcadia&paged");
  const scroller = thread(page);
  const first = page.locator('[data-dissect-origin="reply-1"]');
  const earlier = page.getByRole("button", { name: "Load earlier messages" });

  await waitForInitialScroll(scroller);
  await expect(page.locator("[data-dissect-origin]")).toHaveCount(5);
  expect(requests).toHaveLength(0);

  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const older = (id: string) => ({
    id,
    role: "assistant",
    parts: [{ type: "text", text: "A much earlier reply. ".repeat(40) }],
  });
  let retry = false;

  await page.route("**/arcadia/messages?*", async (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("before");

    if (cursor === "page-one") {
      await pending;

      return route.fulfill({ json: { messages: [older("reply-old")], olderCursor: "page-two" } });
    }
    if (cursor !== "page-two") return route.abort();
    if (!retry) {
      retry = true;

      return route.fulfill({ status: 503 });
    }

    return route.fulfill({ json: { messages: [older("reply-first")], olderCursor: null } });
  });

  const moveTo = (top: number) =>
    scroller.evaluate((el, value) => {
      el.scrollTop = value;
    }, top);
  const y = () => first.evaluate((el) => el.getBoundingClientRect().top);

  await moveTo(150);
  await expect(page.getByText("Loading earlier messages…")).toBeAttached();
  await moveTo(80);
  const before = await y();

  release();
  await expect(page.locator('[data-dissect-origin="reply-old"]')).toHaveCount(1);
  await expect(earlier).toBeAttached();
  await expect.poll(async () => Math.abs((await y()) - before)).toBeLessThanOrEqual(1);
  expect(requests).toHaveLength(1);

  await moveTo(0);
  const failed = page.getByRole("button", { name: /earlier messages. Retry/ });

  await expect(failed).toBeVisible();
  expect(requests).toHaveLength(2);
  await failed.press("Enter");
  await expect(page.locator('[data-dissect-origin="reply-first"]')).toHaveCount(1);
  await expect(earlier).toHaveCount(0);
  await moveTo(0);
  await expect(page.locator("[data-dissect-origin]")).toHaveCount(7);
  expect(requests).toHaveLength(3);
});

test("Arcadia stays at the latest reply when the reader jumps back during a history read", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openPage(page, true, "surface=arcadia&paged");
  const scroller = thread(page);
  const fromEnd = () => scroller.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);

  await waitForInitialScroll(scroller);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route("**/arcadia/messages?*", async (route) => {
    await pending;

    return route.fulfill({
      json: {
        messages: [
          {
            id: "older",
            role: "assistant",
            parts: [{ type: "text", text: "Earlier. ".repeat(300) }],
          },
        ],
        olderCursor: null,
      },
    });
  });
  await scroller.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(page.getByText("Loading earlier messages…")).toBeVisible();
  await page.getByRole("button", { name: "Scroll to latest message" }).click();
  await expect.poll(fromEnd).toBeLessThanOrEqual(1);
  release();
  await expect(page.locator('[data-dissect-origin="older"]')).toBeAttached();
  await expect.poll(fromEnd).toBeLessThanOrEqual(1);
});

test("a short Arcadia page waits for an upward gesture", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await openPage(page, false, "surface=arcadia&paged&short");
  const scroller = thread(page);

  await expect(page.getByRole("button", { name: "Load earlier messages" })).toBeVisible();
  expect(await scroller.evaluate((el) => el.scrollHeight === el.clientHeight)).toBe(true);
  await page.route("**/arcadia/messages?*", (route) =>
    route.fulfill({
      json: {
        messages: [
          { id: "first", role: "user", parts: [{ type: "text", text: "First question" }] },
        ],
        olderCursor: null,
      },
    })
  );
  await scroller.dispatchEvent("wheel", { deltaY: -50 });
  await expect(page.getByText("First question")).toBeVisible();
  await expect(page.getByRole("button", { name: "Load earlier messages" })).toHaveCount(0);
});

for (const [width, dark] of [
  [1280, true],
  [390, false],
] as const) {
  for (const paged of [false, true]) {
    test(`capture Arcadia history ${width} ${paged ? "after" : "before"}`, async ({ page }) => {
      test.skip(!out, "set CAPTURE_DIR to capture");
      await page.setViewportSize({ width, height: 844 });
      await openPage(page, dark, "surface=arcadia" + (paged ? "&paged" : ""));
      const scroller = thread(page);

      await waitForInitialScroll(scroller);
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });

      await page.route("**/arcadia/messages?*", async (route) => {
        await pending;
        return route.fulfill({ json: { messages: [], olderCursor: null } });
      });
      await scroller.evaluate((el) => {
        el.scrollTop = 0;
      });
      if (paged) await expect(page.getByText("Loading earlier messages…")).toBeVisible();
      await page.screenshot({
        path: join(out!, `history-${width}-${paged ? "after" : "before"}.png`),
      });
      release();
    });
  }
}
