import type { Page } from "@playwright/test";

import { expect, test } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";

let openPage: ReturnType<typeof buildComponentPage>;

test.beforeAll(() => {
  openPage = buildComponentPage("tests/fixtures/platform-explorer.tsx");
});

test.use({ viewport: { width: 1024, height: 664 }, reducedMotion: "reduce" });

test("Lab navigation fits a small phone and leaves the scenario visible in landscape", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openPage(page, true, "view=lab&focus=rabbit-hole-refine");
  const navigation = page.getByRole("navigation", { name: "Lab scenarios" });
  const browse = navigation.getByRole("button", { name: "Browse scenarios" });

  await expect(browse).toBeVisible();
  const next = navigation.getByRole("button", { name: "Next item" });

  expect((await browse.boundingBox())!.height).toBe((await next.boundingBox())!.height);
  const lines = await navigation.getByText("3 / 3").evaluate((node) => {
    const range = document.createRange();

    range.selectNodeContents(node);

    return new Set(Array.from(range.getClientRects(), (rect) => rect.top)).size;
  });

  expect(lines).toBe(1);
  await page.setViewportSize({ width: 844, height: 390 });
  const heading = page.getByRole("heading", { name: "Question refinement" });
  const shell = page.locator("[data-prompt-input-shell]");

  await expect(heading).toBeInViewport();
  await expect
    .poll(async () => {
      const title = (await heading.boundingBox())!;

      return (await shell.boundingBox())!.y - title.y - title.height;
    })
    .toBeGreaterThan(0);
});

async function checkScrolling(page: Page) {
  const region = page.getByRole("region", { name: "Platform catalog" });
  const position = () => region.evaluate((node) => node.scrollTop);

  await region.evaluate((node) => node.scrollTo(0, 0));
  await page.mouse.move(500, 350);
  await page.mouse.wheel(0, 320);
  await expect.poll(position).toBeGreaterThan(0);
  await region.focus();
  await region.evaluate((node) => node.scrollTo(0, 0));
  await page.keyboard.press("PageDown");
  await expect.poll(position).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
}

test("Models and the expanded Lab scroll inside the app frame", async ({ page }) => {
  await openPage(page, false, "view=models");
  await page.keyboard.press("PageDown");
  await expect.poll(() => page.getByRole("region", { name: "Platform catalog" }).evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await checkScrolling(page);
  await openPage(page, true, "view=lab&focus=rabbit-hole-refine");
  await page.getByText("Lab guide", { exact: true }).click();
  await checkScrolling(page);
});

test("Next submits to each scenario and recovers after a failed run", async ({ page }) => {
  await openPage(page, false, "view=lab");
  const editor = page.locator('[data-reflow="area"] [role="textbox"]');
  const submit = page.getByRole("button", { name: "Send message" });
  const nav = page.getByRole("navigation", { name: "Lab scenarios" });

  await editor.click();
  await page.keyboard.insertText("A tide pool on the coast");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Life in a tide pool")).toBeVisible();
  await nav.getByText("Question refinement").click();
  await editor.click();
  await page.keyboard.insertText("reject run");
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("Example pipeline failure");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("What does measuring it do?");
  await submit.click();
  await expect(page.getByText("How does measurement change a quantum state?")).toBeVisible();
  await nav.getByText("Title generation").click();
  await expect(page.getByText("Life in a tide pool")).toBeVisible();
  await page.getByLabel("Environment").selectOption("ephemeral");
  await expect(page.getByText("Life in a tide pool")).toHaveCount(0);
});

test("branch disclosures keep their width at 100% and 75% zoom", async ({ page }) => {
  await openPage(page, true, "view=lab&focus=rabbit-hole-branches");
  await page.getByRole("button", { name: "Use article" }).click();
  await page.getByRole("button", { name: "Send message" }).click();
  const outer = page.getByRole("button", { name: "Explore Further" });
  const row = page.getByRole("button", { name: "Distributed trust" });

  await expect(row).toBeVisible();
  for (const zoom of [1, 0.75]) {
    await page.evaluate((value) => { document.body.style.zoom = String(value); }, zoom);
    const width = (await outer.boundingBox())!.width;

    await row.press("Enter");
    await expect(row).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText(/How can independent/)).toBeVisible();
    expect((await outer.boundingBox())!.width).toBeCloseTo(width, 0);
    await row.press("Enter");
    await outer.press("Space");
    await expect(row).toBeHidden();
    expect((await outer.boundingBox())!.width).toBeCloseTo(width, 0);
    await outer.press("Space");
    await expect(row).toBeVisible();
  }

});

test("a task shows all of its facts with nothing to open", async ({ page }) => {
  for (const width of [390, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await openPage(page, false, "view=tasks&focus=noesis-explore");
    const detail = page.getByRole("article");

    await expect(detail.locator("details")).toHaveCount(0);
    for (const text of ["Follow a spark", "Spark suggestions", "Topic-explore picker models", "No Mem0 writes from this mode"])
      await expect(detail.getByText(text)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test("search across categories, filter, open results and recover from no matches", async ({ page }) => {
  await openPage(page, false, "view=tasks");
  await page.keyboard.press("/");
  const search = page.getByRole("searchbox");

  await expect(search).toBeFocused();
  await search.fill("con");
  await expect(page.getByRole("tab", { name: /^All/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: /^Context ·/ }).first()).toBeVisible();
  await page.getByRole("tab", { name: /^Context/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "in Context" })).toBeVisible();
  await search.fill("impossible-query");
  await expect(page.getByText("No matches in Context")).toBeVisible();
  await search.press("Escape");
  await search.fill("Deep history tools");
  await page.getByRole("button", { name: /Context · Thread Deep history tools/ }).press("Enter");
  await expect(page.getByRole("heading", { name: "Deep history tools" })).toBeVisible();
  await expect(page.getByRole("article").locator("details")).toHaveCount(0);
  await page.getByRole("tab", { name: /^Safety/ }).click();
  await expect(page.getByText(/Mem0 writes \(separate server pass/)).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Safety" }).locator(".lucide-shield")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await search.fill("opus");
  await page.getByRole("button", { name: /^Models ·/ }).first().click();
  await expect(page.locator("details[data-model][open]")).toBeInViewport();
});
