import { expect, test, type Locator, type Page } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";

let openPage: ReturnType<typeof buildComponentPage>;
const note = (page: Page) => page.getByRole("textbox", { name: "Note text" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const stats = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as {
          fixtureStats: {
            loads: number;
            editors: number;
            reads: string[];
            saves: number;
            assistants: number;
            lastSave: string;
          };
        }
      ).fixtureStats
  );
const publish = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new Event("fixture-save")));

async function expectStageGlass(surface: Locator) {
  await expect(surface).toHaveClass(/\borganic-glass-smoke\b/);
  await expect(surface).toHaveClass(/\bbg-background\/30\b/);
}

async function showBoard(page: Page) {
  const tools = button(page, "Stage tools");

  await tools.click();
  await button(page, "Pieces").click();
  await tools.click();
}

test.use({ reducedMotion: "reduce" });
test.describe.configure({ timeout: 60_000 });
test.beforeAll(() => {
  openPage = buildComponentPage("tests/fixtures/jev-stage-strata-harness.tsx");
});

for (const [width, height] of [
  [320, 600],
  [610, 824],
  [1512, 900],
]) {
  test(`Strata, Stage and the composer keep separate controls at ${width}×${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openPage(page, width === 320, "");
    await expect(note(page)).toBeVisible();
    const root = page.locator("[data-strata-editor]");
    await expectStageGlass(root.locator('[aria-label="Source editor"]').first());
    await expect(root.getByRole("button", { name: "All pieces" })).toHaveCount(0);
    await expect(root.getByRole("link", { name: /Strata/ })).toHaveCount(0);
    const nav = root.getByRole("navigation", { name: "Page views" });

    await expect(nav).toBeInViewport();
    await expect(button(page, "Update")).toBeVisible();
    // The composer can change height as it switches to compact mode. Compare
    // every control in one frame, including the generation action beside the tabs.
    const boxes = await page.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const nav = rect('[aria-label="Page views"]');
      const editor = rect("[data-strata-editor]");
      const note = document.querySelector('[aria-label="Note text"]')!;
      const scroll = note.closest("[data-strata-notepad]")!.parentElement!;
      const update = document.querySelector<HTMLElement>(
        '[data-strata-editor] button[title="Update"]'
      )!;
      const controls = [
        ...document.querySelectorAll<HTMLElement>('[aria-label="Page views"] button'),
        update,
      ];

      return {
        noteEnd: scroll.getBoundingClientRect().bottom,
        nav: nav.top,
        update: update.getBoundingClientRect().top,
        editorEnd: editor.bottom,
        composer: rect(".stage-core-input").top,
        overflow: document.documentElement.scrollWidth - innerWidth,
        reachable: controls.every((control) => {
          const box = control.getBoundingClientRect();
          return (
            box.left >= editor.left &&
            box.right <= editor.right &&
            control.contains(
              document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
            )
          );
        }),
      };
    });
    expect(boxes.noteEnd).toBeLessThanOrEqual(boxes.nav);
    expect(boxes.editorEnd).toBeLessThanOrEqual(boxes.composer);
    expect(boxes.overflow).toBeLessThanOrEqual(0);
    expect(boxes.reachable).toBe(true);
    expect(boxes.update).toBeGreaterThanOrEqual(boxes.nav);
    expect(boxes.update - boxes.nav).toBeLessThan(10);
    if (width > 1000) {
      await expect(
        page
          .getByRole("navigation", { name: "Stage controls" })
          .getByRole("button", { name: "Show Insight" })
      ).toBeVisible();
      await button(page, "Show Insight").click();
      await button(page, "Minimize Insight").click();
      await expect(button(page, "Show Insight")).toBeFocused();
    }
    for (const view of ["Compare", "Refined", "Synthesis", "Settings", "Sources"]) {
      await button(page, view).click();
      await expect(button(page, view)).toHaveAttribute("aria-pressed", "true");
      if (view === "Settings") await expect(root.getByLabel("Structure and style")).toBeVisible();
      if (view === "Synthesis")
        await expect(root.getByText("Friday’s experiment", { exact: true })).toBeVisible();
    }
    expect(await stats(page)).toMatchObject({ loads: 1, saves: 0, assistants: 0 });
  });
}

test("typing, select all, save and return to the board keep the correct editor", async ({
  page,
}) => {
  await openPage(page, false, "empty");
  const field = note(page);
  const draft = "Use a thin layer of mulch on Friday.";
  await field.fill(draft);
  await field.press("Control+a");
  expect(
    await field.evaluate((el: HTMLTextAreaElement) =>
      el.value.slice(el.selectionStart, el.selectionEnd)
    )
  ).toBe(draft);
  await field.press("Control+s");
  await expect.poll(async () => (await stats(page)).lastSave).toContain(draft);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await showBoard(page);
  await expect(field).toBeHidden();
  await page.keyboard.press("Control+Alt+b");
  expect((await stats(page)).assistants).toBe(0);
  await expectStageGlass(button(page, "Open Strata page, Garden field notes"));
  await button(page, "Open Strata page, Garden field notes").click();
  await expect(field).toHaveValue(draft);
  await button(page, "Settings").click();
  const settings = page.getByLabel("Structure and style");
  await settings.fill("Use short paragraphs.");
  await showBoard(page);
  await button(page, "Open Strata page, Garden field notes").click();
  await expect(settings).toHaveValue("Use short paragraphs.");
  expect((await stats(page)).loads).toBe(1);
});

test("a clean external save opens the new section in the same piece", async ({ page }) => {
  await openPage(page, false, "");
  await expect(note(page)).toBeVisible();
  const id = await page.locator(".stage-piece").getAttribute("data-widget-id");

  await publish(page);
  await expect(page.getByText("Saturday’s visit")).toBeVisible();
  await expect(button(page, "Synthesis")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".stage-piece")).toHaveCount(1);
  await expect(page.locator(".stage-piece")).toHaveAttribute("data-widget-id", id!);
  expect(await stats(page)).toMatchObject({ loads: 2, saves: 0 });
});

test("a renamed page keeps its new title and a synced device backup can advance", async ({
  page,
}) => {
  await openPage(page, false, "empty");
  await button(page, "Rename page, Garden field notes").click();
  await page.getByRole("textbox", { name: "Page title" }).fill("Summer garden");
  await button(page, "Save title").click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await showBoard(page);
  await button(page, "Open Strata page, Summer garden").click();
  await publish(page);
  await expect(page.getByText("Saturday’s visit")).toBeVisible();
  expect(await stats(page)).toMatchObject({ loads: 2, saves: 1 });
});

test("an unfinished source import stays put during review", async ({ page }) => {
  await openPage(page, false, "empty");
  await button(page, "Link").click();
  const input = page.getByLabel("Import a web page");
  await input.fill("https://example.org/seedlings");
  await publish(page);
  await button(page, "Review saved copy").click();
  await expect(input).toHaveValue("https://example.org/seedlings");
  await input.clear();
  await button(page, "Review saved copy").click();
  await expect(page.getByText("Saturday’s visit")).toBeVisible();
  expect((await stats(page)).saves).toBe(0);
});

test("a concurrent save offers recovery without overwriting an unsynced draft", async ({
  page,
}) => {
  await openPage(page, true, "");
  const draft = "Keep this local observation.";
  await note(page).fill(draft);
  await publish(page);
  await expect(page.getByText(/A newer copy was saved/)).toBeVisible();
  await expect(note(page)).toHaveValue(draft);
  await expect(button(page, "Review saved copy")).toBeDisabled();
  await note(page).press("Control+s");
  await expect(page.getByRole("alert").filter({ hasText: "Sync conflict" })).toBeVisible();
  await expect(note(page)).toHaveValue(draft);
  expect((await stats(page)).lastSave).toBe("");
  const download = page.waitForEvent("download");
  await button(page, "Download current draft").click();
  expect((await download).suggestedFilename()).toBe("strata-unsynced-draft.json");
  await button(page, "Review saved copy").click();
  await expect(page.getByText("Which copy do you want to open?")).toBeVisible();
  await page.getByRole("button", { name: /^This device/ }).click();
  await button(page, "Sources").click();
  await expect(note(page)).toHaveValue(draft);
  await expect(button(page, "Assistant")).toHaveCount(0);
  await publish(page);
  await button(page, "Review saved copy").click();
  await page.getByRole("button", { name: /^Synced/ }).click();
  await expect(page.getByText("Saturday’s visit")).toBeVisible();
  expect((await stats(page)).lastSave).toBe("");
});

test("a connection failure can retry and revoked access closes the editor", async ({ page }) => {
  await openPage(page, false, "offline");
  await expect(note(page)).toBeVisible();
  await publish(page);
  await expect(page.getByText(/Couldn’t refresh this page/)).toBeVisible();
  await expect(note(page)).toBeVisible();
  await button(page, "Try again").click();
  await expect(page.getByText("Saturday’s visit")).toBeVisible();
  await openPage(page, false, "revoked");
  await expect(note(page)).toBeVisible();
  await publish(page);
  await expect(page.getByText(/couldn’t be opened/)).toBeVisible();
  await expect(note(page)).toHaveCount(0);
  await openPage(page, false, "retry");
  await button(page, "Try again").click();
  await expect(note(page)).toBeVisible();
  expect(await stats(page)).toMatchObject({ loads: 2, saves: 0 });
});

test("a narrow piece uses a sheet and a wide piece docks the assistant", async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 820 });
  await openPage(page, true, "");
  const sidebar = page.locator('[data-slot="sidebar"]');

  await expect(sidebar).toHaveAttribute("data-state", "collapsed");
  await note(page).press("Control+Alt+b");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(sidebar).toHaveAttribute("data-state", "collapsed");
  await page.setViewportSize({ width: 1512, height: 900 });
  await button(page, "Assistant").click();
  const dock = page.getByRole("complementary", { name: "Strata assistant" });

  await expect(dock).toBeVisible();
  await expect(note(page)).toBeVisible();
  await button(page, "Close assistant").click();
  await expect(dock).toBeHidden();
  await expect(note(page)).toBeVisible();
  await note(page).press("Control+b");
  await expect(sidebar).toHaveAttribute("data-state", "expanded");
});

test("Refined stays open and keeps its scroll position while other sections change", async ({
  page,
}) => {
  await page.setViewportSize({ width: 610, height: 824 });
  await openPage(page, true, "section&long");
  const reader = page.getByRole("region", { name: "Refined", exact: true });
  const article = reader.locator("article");

  await expectStageGlass(reader);
  await expect(article).toContainText("Field observations");
  await expect(reader.getByRole("heading", { name: "Garden field notes" })).toBeVisible();
  await expect(reader.getByText(/^Refined( draft)?$/)).toHaveCount(0);
  await expect(page.locator("[data-strata-editor]")).toHaveCount(0);
  await expect(page.getByLabel("Page views")).toHaveCount(0);
  await expect(page.getByText("Friday’s experiment")).toHaveCount(0);
  expect(await stats(page)).toMatchObject({ reads: ["refined_text"], editors: 0, saves: 0 });
  const top = await article.evaluate((el) => (el.parentElement!.scrollTop = 280));
  await expect.poll(() => article.evaluate((el) => el.parentElement!.scrollTop)).toBe(top);
  await publish(page);
  await expect.poll(async () => (await stats(page)).loads).toBe(2);
  await expect(page.getByText("Saturday’s visit")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-refine")));
  await expect(article).toContainText("The seedlings have recovered.");
  expect(await article.evaluate((el) => el.parentElement!.scrollTop)).toBe(top);
  await showBoard(page);
  await button(page, "Open Strata page, Garden field notes").click();
  await expect(article).toBeVisible();
  expect(await article.evaluate((el) => el.parentElement!.scrollTop)).toBe(top);
  expect(await stats(page)).toMatchObject({
    reads: Array(3).fill("refined_text"),
    editors: 0,
    saves: 0,
    assistants: 0,
  });
  await button(page, "Open editor").click();
  await expect(button(page, "Refined")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Refined draft", { exact: true })).toHaveCount(0);
  await button(page, "Synthesis").click();
  await expect(page.getByText("Saturday’s visit")).toBeVisible();
  expect((await stats(page)).editors).toBe(1);
});

for (const [state, width, blur, opacity] of [
  ["idle", 800, 4.25, 50],
  ["working", 1440, 5, 28],
] as const) {
  test(`Jev uses the full Lab card's ${state} settings at every mark size`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openPage(page, true, state === "working" ? "section&working" : "section");
    const marks = page.locator(".stage-agent-mark, .stage-subagent-mark");
    await expect(marks).toHaveCount(state === "working" ? 2 : 1);
    for (const mark of await marks.all()) {
      await expect(mark).toHaveAttribute("data-activity-state", state);
      await expect(mark.locator("[data-activity-layer=underlay]")).toHaveCount(0);
      await expect(mark.locator("svg circle")).toHaveCount(18);
      const actual = await mark.evaluate((element) => {
        const backdrop = element.querySelector("[data-activity-layer=backdrop]")!;
        const glass = element.querySelector("[data-activity-layer=glass]")!;
        const filter = getComputedStyle(backdrop).filter;
        const alpha = getComputedStyle(glass).getPropertyValue("--activity-glass-opacity");

        return {
          blur:
            Number.parseFloat(filter.slice("blur(".length)) /
            backdrop.getBoundingClientRect().width,
          opacity: Number.parseFloat(alpha),
        };
      });

      expect(actual.blur).toBeCloseTo(blur / 64, 4);
      expect(actual.opacity).toBeCloseTo(opacity);
    }
  });
}

test("narrow reader headers keep both titles and actions on one line", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 800 });
  await openPage(page, true, "section&pair");
  const headers = page.locator("[data-strata-reader-actions]");
  await expect(headers).toHaveCount(2);
  await expect(headers.locator("h2")).toHaveText(["Garden field notes", "Orchard journal"]);
  await headers.first().hover();
  await expect(page.locator(".stage-piece-actions:visible")).toHaveCount(0);
  const measurements = await headers.evaluateAll((elements) =>
    elements.map((el) => {
      const title = el.querySelector("h2")!;
      const [expand, menu] = [...el.querySelectorAll("button")].map((button) =>
        button.getBoundingClientRect()
      );
      const card = el.closest("section")!.getBoundingClientRect();
      const text = title.getBoundingClientRect();
      return {
        fits: title.scrollWidth <= title.clientWidth && title.scrollHeight <= title.clientHeight,
        height: text.height,
        line: parseFloat(getComputedStyle(title).lineHeight),
        centered: Math.abs((text.top + text.bottom - menu!.top - menu!.bottom) / 2),
        right: card.right - menu!.right,
        distance: menu!.x - expand!.x,
        separate: text.right <= expand!.x && expand!.right <= menu!.x && menu!.right <= card.right,
      };
    })
  );
  for (const item of measurements) {
    expect(item.fits && item.separate).toBe(true);
    expect(item.height).toBeCloseTo(item.line);
    expect(item.centered).toBeLessThan(1);
    expect(item.right).toBeLessThan(item.line);
    expect(item.distance).toBeGreaterThanOrEqual(44);
  }
  expect(measurements[0]!.right).toBeCloseTo(measurements[1]!.right);
  expect(measurements[0]!.distance).toEqual(measurements[1]!.distance);
  const trigger = headers.first().getByRole("button", { name: "Section actions" });
  await trigger.press("Enter");
  for (const name of ["Open editor", "Arrange", "Copy Markdown", "Download Markdown"]) {
    await expect(page.getByRole("menuitem", { name })).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  const title = headers.first().getByRole("heading");
  const initial = await trigger.boundingBox();
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-rename")));
  await expect(title).toHaveAttribute("title", /watering the west beds$/);
  expect(
    await title.evaluate(
      (el) => el.scrollWidth > el.clientWidth && el.scrollHeight <= el.clientHeight
    )
  ).toBe(true);
  expect(await trigger.boundingBox()).toEqual(initial);
});

test("two readers keep independent scroll, size and focus through a save and a narrow window", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 900 });
  await openPage(page, false, "section&pair&long");
  const readers = page.locator("[data-strata-reader]:visible");
  const left = readers.first();
  const right = readers.nth(1);
  await expect(left).toContainText("Field observations");
  await expect(right).toContainText("Pollinator count");
  await expect(page.locator("[data-strata-editor]")).toHaveCount(0);
  await expect(page.getByText(/^Refined( draft)?$/)).toHaveCount(0);
  const geometry = () =>
    readers.evaluateAll((nodes) =>
      nodes.map((node) => {
        const { x, y, width, height, right, bottom } = node.getBoundingClientRect();
        const composer = document.querySelector(".stage-core-input")!.getBoundingClientRect();
        return {
          x,
          y,
          width,
          height,
          right,
          bottom,
          fits:
            node.scrollWidth === node.clientWidth &&
            right <= window.innerWidth &&
            bottom <= composer.top,
        };
      })
    );
  const [a, b] = await geometry();
  expect(a!.fits && b!.fits).toBe(true);
  expect(a!.right).toBeLessThan(b!.x);
  expect(a!.y).toBeCloseTo(b!.y);
  const scrollTop = (index: number) =>
    readers
      .nth(index)
      .locator("article")
      .evaluate((el) => el.parentElement!.scrollTop);
  await left.locator("article").evaluate((el) => {
    el.parentElement!.scrollTop = 245;
  });
  await expect.poll(() => scrollTop(0)).toBe(245);
  expect(await scrollTop(1)).toBe(0);
  await left.getByRole("button", { name: "Section actions" }).click();
  await page.getByRole("menuitem", { name: "Arrange", exact: true }).click();
  const inspector = page.getByRole("dialog", { name: "Arrange Garden field notes" });
  await expect(inspector.getByLabel("Title")).toHaveCount(0);
  await inspector.getByLabel("Width").fill("9");
  await inspector.getByLabel("Height").fill("15");
  await button(page, "Place it").click();
  await expect(inspector).toBeHidden();
  const [smaller, untouched] = await geometry();
  expect(smaller!.width).toBeLessThan(a!.width);
  expect(smaller!.height).toBeLessThan(a!.height);
  expect(untouched).toEqual(b!);
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-refine")));
  await expect(left).toContainText("The seedlings have recovered.");
  expect(await geometry()).toEqual([smaller!, untouched!]);
  expect(await scrollTop(0)).toBe(245);
  await button(page, "Open Strata page, Orchard journal").click();
  await expect(readers).toHaveCount(1);
  await expect(readers).toContainText("Pollinator count");
  await showBoard(page);
  await expect(readers).toHaveCount(2);
  expect(await scrollTop(0)).toBe(245);
  expect(await stats(page)).toMatchObject({ loads: 3, editors: 0, saves: 0 });
  for (const width of [800, 610, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 600 : 824 });
    await expect
      .poll(async () => {
        const [first, second] = await geometry();
        return (
          first!.fits &&
          second!.fits &&
          (width >= 768 ? first!.right < second!.x : first!.bottom < second!.y)
        );
      })
      .toBe(true);
    await expect(right.getByRole("button", { name: /Open Strata page/ })).toBeInViewport();
  }
  await page.setViewportSize({ width: 1512, height: 900 });
  await right.getByRole("button", { name: "Section actions" }).click();
  await page.getByRole("menuitem", { name: "Open editor" }).click();
  await expect(button(page, "Refined")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-strata-editor]")).toContainText("Pollinator count");
  expect(await stats(page)).toMatchObject({ editors: 1, saves: 0 });
});

test("the editor follows a resized piece on a wide screen and keeps its active note", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 900 });
  await openPage(page, false, "empty");
  const content = "Leaves appeared on the east side.";
  await note(page).fill(content);
  const editor = page.locator("[data-strata-editor]");
  const start = await editor.boundingBox();
  const arrange = button(page, "Arrange Garden field notes");
  await arrange.click();
  const inspector = page.getByRole("dialog", { name: "Arrange Garden field notes" });
  await inspector.getByLabel("Width").fill("8");
  await inspector.getByLabel("Height").fill("15");
  await button(page, "Place it").click();
  await expect(inspector).toBeHidden();
  await expect(note(page)).toHaveValue(content);
  const resized = await editor.boundingBox();
  expect(resized!.width).toBeLessThan(start!.width / 2);
  expect(resized!.height).toBeLessThan(start!.height);
  await expect
    .poll(() =>
      editor.evaluate((el) => {
        const bounds = el.getBoundingClientRect();
        return [
          ...el.querySelectorAll('[aria-label="Page views"] button, button[title="Update"]'),
        ].every((button) => {
          const rect = button.getBoundingClientRect();
          return (
            rect.width > 0 &&
            rect.x >= bounds.x &&
            rect.right <= bounds.right &&
            rect.bottom <= bounds.bottom &&
            button.contains(
              document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
            )
          );
        });
      })
    )
    .toBe(true);
  await button(page, "Settings").click();
  await expect(page.getByLabel("Structure and style")).toBeVisible();
  await button(page, "Sources").click();
  await expect(note(page)).toHaveValue(content);
  await showBoard(page);
  await button(page, "Open Strata page, Garden field notes").click();
  await expect(note(page)).toHaveValue(content);
  expect((await editor.boundingBox())!.width).toBeCloseTo(resized!.width);
  expect((await stats(page)).editors).toBe(1);
});

test("Synthesis and a single notepad open without surrounding sections", async ({ page }) => {
  await page.setViewportSize({ width: 610, height: 824 });
  await openPage(page, false, "section&synthesis");
  const reader = page.locator("[data-strata-reader]");
  await expect(reader).toContainText("Two beds, two watering schedules");
  await expect(reader).not.toContainText("Field observations");
  expect(await stats(page)).toMatchObject({ reads: ["elaborated"], editors: 0 });
  await openPage(page, true, "section&notepad");
  await expect(reader).toContainText("Friday’s experiment");
  await expect(reader).toContainText("Try a thin layer of mulch");
  await expect(page.getByText("West bed at noon")).toHaveCount(0);
  await expect(page.getByText("Open question")).toHaveCount(0);
  expect(await stats(page)).toMatchObject({ reads: ["raw_text"], editors: 0 });
  await button(page, "Open editor").click();
  await expect(note(page)).toHaveValue(/Try a thin layer of mulch/);
  await note(page).fill("Updated the second note.");
  await button(page, "Read one section").click();
  await page.getByRole("menuitem", { name: "This notepad" }).click();
  await expect(reader).toContainText("Updated the second note.");
  await expect(reader).not.toContainText("West bed at noon");
  await expect(reader).not.toContainText("Open question");
  expect(await stats(page)).toMatchObject({
    editors: 1,
    saves: 1,
    lastSave: expect.stringContaining("West bed at noon"),
  });
});

test("a repeated request switches the same piece, including on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 600 });
  await openPage(page, false, "section");
  const reader = page.locator("[data-strata-reader]");

  await expect(reader).toContainText("Field observations");
  const metrics = await reader.evaluate((root) => {
    const article = root.querySelector("article")!;
    const heading = article.querySelector("h2")!;
    const body = article.querySelector("p")!;
    const title = root.querySelector("h2")!;

    return {
      titleFits:
        title.textContent === "Garden field notes" &&
        title.scrollWidth <= title.clientWidth &&
        title.scrollHeight <= title.clientHeight,
      heading: parseFloat(getComputedStyle(heading).fontSize),
      body: parseFloat(getComputedStyle(body).fontSize),
    };
  });
  expect(metrics.titleFits).toBe(true);
  expect(metrics.heading).toBeGreaterThan(metrics.body);
  await button(page, "Section actions").click();
  await expect(page.getByRole("menuitem", { name: "Copy Markdown" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Download Markdown" })).toBeVisible();
  await page.keyboard.press("Escape");
  await button(page, "Open editor").click();
  await button(page, "Settings").click();
  await expect(page.getByLabel("Structure and style")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-show-section")));
  await expect(reader).toContainText("Field observations");
  await expect(page.locator("[data-strata-editor]")).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-show-editor")));
  await expect(note(page)).toBeVisible();
  await expect(page.locator(".stage-piece")).toHaveCount(1);
  expect(await stats(page)).toMatchObject({ editors: 1, saves: 0, assistants: 0 });
});

test("a single document can switch to one saved section and back without losing edits", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPage(page, false, "");
  await note(page).fill("Tend the thyme.");
  await button(page, "Read one section").click();
  await page.getByRole("menuitem", { name: "Refined", exact: true }).click();
  await expect(page.locator("[data-strata-reader]")).toContainText("Field observations");
  await expect(note(page)).toBeHidden();
  expect(await stats(page)).toMatchObject({ editors: 1, reads: ["refined_text"], saves: 1 });
  await button(page, "Open editor").click();
  await expect(note(page)).toHaveValue("Tend the thyme.");
  await button(page, "Read one section").click();
  await page.getByRole("menuitem", { name: "Refined", exact: true }).click();
  await expect(page.locator("[data-strata-reader]")).toContainText("Field observations");
  await publish(page);
  await expect.poll(async () => (await stats(page)).reads.length).toBe(3);
  await expect(page.locator("[data-strata-reader]")).toContainText("Field observations");
  await expect(page.getByText("Saturday’s visit")).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-show-editor")));
  await expect(note(page)).toHaveValue("Tend the thyme.");
  await button(page, "Synthesis").click();
  await expect(page.getByText("Saturday’s visit")).toBeVisible();
});

test("a phone gallery jump reaches the section without stopping on the intervening editor", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPage(page, true, "gallery");
  const navigation = page.getByRole("navigation", { name: "Gallery sections" });
  const section = navigation.getByRole("button", { name: "Strata section", exact: true });

  await section.click();
  await expect(page.locator("[data-strata-reader] article")).toBeInViewport();
  await expect(section).toHaveAttribute("aria-current", "true");
  await expect(page.locator("[data-strata-editor]")).toHaveCount(0);
  expect(await stats(page)).toMatchObject({ loads: 0, saves: 0, assistants: 0 });
});

test("the gallery edits a temporary sample, including in condensed mode", async ({ page }) => {
  await openPage(page, false, "gallery");
  const list = page.getByRole("navigation", { name: "Gen UI archetypes" });
  const gallery = page.locator('[data-archetype="strata-page"]');

  await expect(note(page)).toHaveCount(0);
  await list.getByRole("button", { name: /^Strata page/ }).click();
  await expect(page.getByText("Temporary example")).toBeVisible();
  await expect(button(page, "Generate with AI")).toBeDisabled();
  await note(page).fill("Only in this example");
  await note(page).press("Control+s");
  await expect(note(page)).toHaveValue("Only in this example");
  await button(page, "Reset fixtures").click();
  await expect(note(page)).toHaveValue(/west bed was still damp/i);
  await gallery.getByLabel("Preview size").selectOption("condensed");
  await expect(note(page)).toBeVisible();
  await gallery.getByRole("button", { name: "Next state" }).click();
  await expect(button(page, "Refined")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Synthesis").click();
  await expect(page.getByText("Two beds, two watering schedules")).toBeVisible();
  await expect(button(page, "Listen")).toHaveCount(0);
  await list.getByRole("button", { name: /^Strata section/ }).click();
  const reader = page.locator("[data-strata-reader]");
  const next = page
    .locator('[data-archetype="strata-section"]')
    .getByRole("button", { name: "Next state" });
  await expect(reader).toContainText("Field observations");
  await next.click();
  await expect(reader).toContainText("Two beds, two watering schedules");
  await next.click();
  await expect(reader).toContainText("West bed at noon");
  await next.click();
  await expect(reader).toContainText("Friday’s experiment");
  await expect(reader).not.toContainText("West bed at noon");
  await expect(reader).not.toContainText("Open question");
  await expect(page.locator("[data-strata-editor]")).toHaveCount(0);
  await expect(button(page, "Open editor")).toHaveCount(0);
  await expect(button(page, "Generate with AI")).toBeDisabled();
  expect(await stats(page)).toMatchObject({ loads: 0, saves: 0, assistants: 0 });
  expect(
    await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("strata:")))
  ).toEqual([]);
});

test("shared, missing and read-only pages cannot mount a writable editor", async ({ page }) => {
  for (const [flag, copy] of [
    ["shared", "private workspace"],
    ["missing", "couldn’t be opened"],
    ["preview", "Read-only preview"],
  ]) {
    await openPage(page, false, flag);
    await expect(page.getByText(copy, { exact: false })).toBeVisible();
    await expect(note(page)).toHaveCount(0);
    await expect(button(page, "Assistant")).toHaveCount(0);
    expect(await stats(page)).toMatchObject({ loads: flag === "shared" ? 0 : 1, saves: 0 });
  }
});
