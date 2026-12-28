import type { Locator, Page } from "@playwright/test";

import { expect, test } from "@playwright/test";

import { layouts } from "../../app/sandbox/prototypes/arcadia-shell/_lib/scenes";
import { buildComponentPage } from "../fixtures/component-browser";

/** The Arcadia shell prototypes in a real browser: synthetic content, no server, no account. */
let openPage: ReturnType<typeof buildComponentPage>;

test.beforeAll(() => {
  openPage = buildComponentPage("tests/fixtures/arcadia-shell-harness.tsx");
});

const api = new WeakMap<Page, string[]>();

test.beforeEach(({ page }) => {
  const requests: string[] = [];

  api.set(page, requests);
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());

    if (pathname.startsWith("/api/")) requests.push(pathname);
  });
});

test.afterEach(({ page }) => {
  expect(api.get(page)).toEqual([]);
});

const editor = (page: Page) => page.locator('[data-reflow="area"] [role="textbox"]');
const study = (page: Page) => page.locator("[data-arcadia-study]");
const press = (control: Locator, touch: boolean) => (touch ? control.tap() : control.click());

async function switchLayout(page: Page, name: string, touch: boolean) {
  await press(page.getByRole("button", { name: /^Compare layouts/ }), touch);
  const dialog = page.getByRole("dialog", { name: "Compare layouts" });

  await press(dialog.getByRole("button", { name: new RegExp(name) }), touch);
  await expect(dialog).toBeHidden();
  await expect(study(page)).toHaveAttribute("data-arcadia-study", name.toLowerCase());
}

/** `Page` hides horizontal overflow, so the document never reports it. Ask each box instead. */
function horizontalSpill(page: Page) {
  return page.evaluate(() => {
    const boxes = document.querySelectorAll<HTMLElement>(
      "[data-page-chrome], [data-arcadia-study], [data-arcadia-study] [role='region'], [data-arcadia-study] [role='group']"
    );
    const words = document.querySelectorAll<HTMLElement>(
      "[data-arcadia-study] :is(button, p, h2, h3), nav button"
    );

    return [
      // A glow may paint past a box that neither clips nor scrolls. Nothing moves there.
      ...[...boxes].filter(
        (box) =>
          getComputedStyle(box).overflowX !== "visible" && box.scrollWidth - box.clientWidth > 1
      ),
      ...[...words].filter((node) => {
        const { left, right, width } = node.getBoundingClientRect();

        return width > 0 && (left < -1 || right > window.innerWidth + 1);
      }),
    ].map((node) => node.getAttribute("aria-label") ?? node.textContent?.slice(0, 40) ?? "");
  });
}

for (const touch of [true, false]) {
  test.describe(touch ? "phone" : "desktop", () => {
    test.use({
      viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      hasTouch: touch,
      isMobile: touch,
      reducedMotion: "reduce",
    });

    test("a draft and its recipient survive every layout", async ({ page }) => {
      await openPage(page, touch, "layout=roster&scene=working");
      const draft = "Leave the second morning open.";

      await editor(page).click();
      await page.keyboard.insertText(draft);
      const planner = page
        .getByRole("group", { name: "Recipients" })
        .getByRole("button", { name: /Planner/ });

      await press(planner, touch);
      await expect(planner).toHaveAttribute("aria-pressed", "true");
      // The same editor node, not a copy with the same words.
      await editor(page).evaluate((node) => node.setAttribute("data-same-editor", ""));

      for (const name of ["Briefing", "Presence", "Roster"]) {
        await switchLayout(page, name, touch);
        await expect(editor(page)).toHaveText(draft);
        await expect(editor(page)).toHaveAttribute("data-same-editor", "");
      }
      await expect(planner).toHaveAttribute("aria-pressed", "true");
    });

    test("each layout addresses a teammate its own way", async ({ page }) => {
      await openPage(page, touch, "layout=presence&scene=review");
      await press(page.getByRole("button", { name: /^Message Orchestrator/ }), touch);
      const picker = page.getByRole("dialog", { name: "Who should hear this?" });

      await press(picker.getByRole("button", { name: /Researcher/ }), touch);
      await expect(picker).toBeHidden();
      await expect(
        page.getByRole("region", { name: "Conversation with Researcher" })
      ).toBeVisible();

      await switchLayout(page, "Briefing", touch);
      const finding = page.getByRole("button", { name: /Researcher/ });

      await expect(finding).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByText("Your next message goes to Researcher.")).toBeVisible();
      await press(finding, touch);
      await expect(finding).toHaveAttribute("aria-expanded", "false");

      await switchLayout(page, "Roster", touch);
      await expect(
        page.getByRole("region", { name: "Conversation with Orchestrator" })
      ).toBeVisible();
      await press(page.getByRole("button", { name: "Go to Writer" }), touch);
      await press(page.getByRole("button", { name: /Marsh at dawn/ }), touch);
      await expect(page.getByRole("button", { name: /Marsh at dawn/ })).toHaveAttribute(
        "aria-pressed",
        "true"
      );
    });
  });
}

test.describe("small phone", () => {
  test.use({
    viewport: { width: 320, height: 568 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });

  for (const { id, name } of layouts) {
    test(`${name} goes from start to decision with what is on screen`, async ({ page }) => {
      await openPage(page, true, `layout=${id}&scene=start`);
      await page.getByRole("button", { name: "Try a field recording trip" }).tap();
      await expect(study(page)).toHaveAttribute("data-scene", "working");
      await page.getByRole("button", { name: "Preview decision" }).tap();
      await expect(study(page)).toHaveAttribute("data-scene", "review");
      if (id === "roster") await page.getByRole("button", { name: "Go to Writer" }).tap();
      const marsh = page.getByRole("button", { name: /Marsh at dawn/ });

      await marsh.tap();
      await expect(marsh).toHaveAttribute("aria-pressed", "true");
    });
  }

  test("Briefing brings an opened finding and a sent message into view", async ({ page }) => {
    await openPage(page, true, "layout=briefing&scene=review");
    await page.getByRole("button", { name: /Writer/ }).tap();
    await expect(page.getByText("Your next message goes to Writer.")).toBeInViewport({ ratio: 1 });
    await editor(page).tap();
    await page.keyboard.insertText("Open with the birds, and leave room for notes. ".repeat(6));
    await page.getByRole("button", { name: "Submit" }).tap();
    await expect(page.getByText("Local preview for Writer.")).toBeInViewport({ ratio: 1 });
  });
});

test.describe("every size", () => {
  test.use({ hasTouch: true, reducedMotion: "reduce" });

  for (const { id, name } of layouts) {
    test(`${name} fits with its composer in view`, async ({ page }) => {
      for (const scene of ["start", "working", "review"]) {
        await page.setViewportSize({ width: 320, height: 568 });
        // Dark: Lumen's edge glow is drawn outside its control there and can widen a scroller.
        await openPage(page, true, `layout=${id}&scene=${scene}`);
        for (const [width, height] of [
          [320, 568],
          [390, 844],
          [768, 1024],
          [1440, 900],
        ]) {
          await test.step(`${scene} at ${width}`, async () => {
            await page.setViewportSize({ width, height });
            await expect(page.locator("[data-prompt-input-shell]")).toBeInViewport({ ratio: 1 });
            await expect.poll(() => horizontalSpill(page)).toEqual([]);
          });
        }
      }
    });
  }
});
