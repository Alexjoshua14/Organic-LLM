import type { Page } from "@playwright/test";

import { expect, test } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";

/**
 * The composer under a real thread (COA-1034): a draft that grows, shrinks or is resized keeps its
 * text and caret, leaves the last reply's controls reachable, and never moves a reader who has
 * scrolled away. Synthetic thread, no server or account.
 */
let openPage: ReturnType<typeof buildComponentPage>;

test.beforeAll(() => {
  test.setTimeout(120_000);
  openPage = buildComponentPage("tests/fixtures/dissection-harness.tsx");
});

test.use({ viewport: { width: 1024, height: 664 }, contextOptions: { reducedMotion: "reduce" } });

const WORDS = "synthetic words that run past the end of one line in the compact composer ";
/** Two stacked lines at this width: the row stacks, then the draft wraps again. */
const DRAFT = WORDS.repeat(2).trim();

const draft = (page: Page) =>
  page.locator("[data-arcadia-chat-root] [contenteditable='true']").last();
const row = (page: Page) => page.locator(".core-input-compact-row");

/** Most of the text at once, then the keys that cross the wrap one by one. */
async function write(page: Page, text: string, typed = 24) {
  await page.keyboard.insertText(text.slice(0, -typed));
  await page.keyboard.type(text.slice(-typed));
}

async function openThread(page: Page, surface: string, extra = "") {
  await openPage(page, false, `surface=${surface}&turns=10${extra}`);
  await expect.poll(async () => (await layout(page)).fromEnd).toBeLessThanOrEqual(1);
  await draft(page).focus();
}

/** Where the thread, the last reply's controls and the caret are, as the browser has them. */
function layout(page: Page) {
  return page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>(".conversation-scroll")!;
    // The scroller's own `scrollTop` answers with the position last asked for.
    const top = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop")!.get!;
    const scrollTop = top.call(scroller) as number;
    // The whole row: most of its buttons only take the pointer while the reply is hovered.
    const actions = [...document.querySelectorAll("[data-message-actions]")].at(-1)!;
    const box = actions.getBoundingClientRect();
    const reachable = [box.top + 1, box.top + box.height / 2, box.bottom - 1].every((y) =>
      actions.contains(document.elementFromPoint(box.left + 8, y))
    );
    const editor = [
      ...document.querySelectorAll("[data-arcadia-chat-root] [contenteditable='true']"),
    ].at(-1)!;
    const selection = window.getSelection()!;
    const before = document.createRange();

    before.selectNodeContents(editor);
    if (selection.focusNode && editor.contains(selection.focusNode)) {
      before.setEnd(selection.focusNode, selection.focusOffset);
    }
    // The glyph the caret follows, and the caret itself.
    const glyphs = before.getClientRects();
    const glyph = glyphs[glyphs.length - 1];
    const caret = selection.rangeCount
      ? selection.getRangeAt(0).getBoundingClientRect()
      : undefined;

    return {
      scrollTop,
      fromEnd: scroller.scrollHeight - scroller.clientHeight - scrollTop,
      actionsReachable: reachable,
      caretOffset: before.toString().length,
      caretOff:
        glyph && caret
          ? Math.max(Math.abs(caret.left - glyph.right), Math.abs(caret.top - glyph.top))
          : null,
    };
  });
}

// The expanded attribute commits before ResizeObserver delivers the new dock height.
// Check the first painted layout, including the actual hit targets.
async function paintedLayout(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      })
  );

  return layout(page);
}

for (const surface of ["aion", "arcadia"]) {
  test(`${surface}: a growing draft leaves the last reply's controls reachable`, async ({
    page,
  }) => {
    await openThread(page, surface);
    await write(page, DRAFT);
    await expect(row(page)).toHaveAttribute("data-expanded", "true");
    await expect(draft(page)).toHaveText(DRAFT);

    const grown = await paintedLayout(page);

    expect(grown.actionsReachable).toBe(true);
    expect(grown.fromEnd).toBeLessThanOrEqual(1);
    expect(grown.caretOffset).toBe(DRAFT.length);
    expect(grown.caretOff).toBeLessThanOrEqual(2);

    // Shrinking pulls the thread down; that must not read as the reader scrolling away.
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await expect(row(page)).toHaveAttribute("data-expanded", "false");
    await write(page, DRAFT);
    await expect(row(page)).toHaveAttribute("data-expanded", "true");
    await expect(draft(page)).toHaveText(DRAFT);

    const again = await paintedLayout(page);

    expect(again.actionsReachable).toBe(true);
    expect(again.fromEnd).toBeLessThanOrEqual(1);
  });

  test(`${surface}: a growing draft never moves a reader who has scrolled away`, async ({
    page,
  }) => {
    await openThread(page, surface);
    await page.locator(".conversation-scroll").hover();
    await page.mouse.wheel(0, -900);
    await expect.poll(async () => (await layout(page)).fromEnd).toBeGreaterThan(400);
    // WebKit glides to a stop after the wheel.
    await expect
      .poll(async () => {
        const { scrollTop: from } = await layout(page);

        await page.waitForTimeout(150);

        return (await layout(page)).scrollTop - from;
      })
      .toBe(0);
    const { scrollTop } = await layout(page);

    await write(page, DRAFT);
    await expect(row(page)).toHaveAttribute("data-expanded", "true");
    expect(Math.abs((await layout(page)).scrollTop - scrollTop)).toBeLessThanOrEqual(1);
  });
}

test("typing in the middle of a draft keeps the caret there as the row stacks", async ({
  page,
}) => {
  await openThread(page, "aion");
  await write(page, WORDS.trim());
  await expect(row(page)).toHaveAttribute("data-expanded", "false");
  for (let i = 0; i < 9; i += 1) await page.keyboard.press("ArrowLeft");
  const added = "with a few more words added in the middle of it ";

  await page.keyboard.type(added);
  await expect(row(page)).toHaveAttribute("data-expanded", "true");
  const at = WORDS.trim().length - 9;

  await expect(draft(page)).toHaveText(`${WORDS.slice(0, at)}${added}${WORDS.trim().slice(at)}`);
  const placed = await layout(page);

  expect(placed.caretOffset).toBe(at + added.length);
});

test("resizing the window keeps the draft, its caret and the end of the thread", async ({
  page,
}) => {
  await openThread(page, "aion");
  await write(page, DRAFT);
  for (const size of [
    { width: 700, height: 560 },
    { width: 1280, height: 800 },
    { width: 1024, height: 664 },
  ]) {
    await page.setViewportSize(size);
    await expect.poll(async () => (await layout(page)).fromEnd).toBeLessThanOrEqual(1);
    const resized = await layout(page);

    expect(resized.actionsReachable).toBe(true);
    expect(resized.caretOffset).toBe(DRAFT.length);
    await expect(draft(page)).toHaveText(DRAFT);
  }
});

test.describe("while a reply streams", () => {
  // On a touch device Enter adds a line instead of sending.
  test.use({ hasTouch: false });

  test("every key lands in the draft and the thread keeps following", async ({ page }) => {
    await openThread(page, "aion", "&stream=1");
    await page.keyboard.type("hello");
    await page.keyboard.press("Enter");
    await expect(page.locator('[data-dissect-origin="reply-live"]')).toBeVisible();
    await draft(page).focus();
    await write(page, DRAFT);
    await expect(draft(page)).toHaveText(DRAFT);
    expect((await layout(page)).caretOffset).toBe(DRAFT.length);
    // Following eases, so it trails the newest line by a little; losing it falls ever further back.
    await page.waitForTimeout(1_500);
    expect((await layout(page)).fromEnd).toBeLessThan(200);
  });
});

test("the composer's height reaches only the elements that use it", async ({ page }) => {
  await openThread(page, "arcadia");
  // Inherited, every node in the thread is restyled each time the draft gains a line.
  const heights = await page.evaluate(() => {
    const read = (node: Element) =>
      parseFloat(getComputedStyle(node).getPropertyValue("--arcadia-composer-height"));
    const scroller = document.querySelector(".conversation-scroll")!;

    return {
      root: read(document.querySelector("[data-arcadia-chat-root]")!),
      scroller: read(scroller),
      content: read(scroller.firstElementChild!),
      message: read(document.querySelector("[data-dissect-origin]")!),
    };
  });

  expect(heights.root).toBeGreaterThan(0);
  expect(heights.scroller).toBe(heights.root);
  expect(heights.content).toBe(heights.root);
  expect(heights.message).toBe(0);
});

test("the thread keeps room for the composer after the page is hidden and revealed", async ({
  page,
}) => {
  await openPage(page, false, "surface=arcadia&turns=10&loading=1");
  await expect(page.locator("[data-dissect-origin]").last()).toBeVisible();
  // The room itself: WebKit reported the right height while laying out with an old one.
  const missing = () =>
    page.evaluate(() => {
      const dock = document.querySelector("[data-arcadia-chat-root] > .mt-auto")!;
      const content = document.querySelector(".conversation-scroll")!.firstElementChild!;

      return (
        dock.getBoundingClientRect().height - parseFloat(getComputedStyle(content).paddingBottom)
      );
    });

  await expect.poll(missing).toBeLessThanOrEqual(0);
  await page.evaluate(() => window.dispatchEvent(new Event("suspend-page")));
  await expect(page.locator("[data-page-loading]")).toBeAttached();
  await expect(page.locator("[data-page-loading]")).toHaveCount(0);
  await expect.poll(missing).toBeLessThanOrEqual(0);

  await draft(page).focus();
  await write(page, DRAFT);
  await expect(row(page)).toHaveAttribute("data-expanded", "true");
  await expect.poll(missing).toBeLessThanOrEqual(0);
});
