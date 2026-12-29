import { test, expect, type Page } from "@playwright/test";
import { buildComponentPage } from "../fixtures/component-browser";

let open: ReturnType<typeof buildComponentPage>;
test.beforeAll(() => {
  open = buildComponentPage("tests/fixtures/perf-dashboard.tsx");
});

async function fits(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const mobile of [false, true]) {
  test(`${mobile ? "Phone" : "Desktop"} performance dashboard filters real metric groups and exposes exact samples`, async ({
    page,
    browserName,
  }) => {
    const size = mobile ? { width: 390, height: 844 } : { width: 1320, height: 960 };
    await page.setViewportSize(size);
    await open(page, !mobile, "");
    await expect(
      page.getByRole("heading", { name: "Conversation ready", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Target attainment" }).getByText("91.4%")
    ).toBeVisible();
    await expect(page.getByText("75% finished in 184 ms or less")).toBeVisible();
    await fits(page);
    const captures = process.env.PERF_CAPTURES;
    if (captures && browserName === "chromium") {
      const device = page.getByRole("combobox", { name: "Device", exact: true });
      if (mobile) {
        await device.selectOption("mobile");
        await expect(page.getByText("75% finished in 276 ms or less")).toBeVisible();
      }
      await page.screenshot({
        path: `${captures}/after-${mobile ? "mobile" : "desktop"}.png`,
        fullPage: true,
      });
      if (mobile) await device.selectOption("desktop");
    }
    await page.getByRole("button", { name: /^p95,/ }).click();
    await expect(page.getByText("95% finished in 283 ms or less")).toBeVisible();
    const slider = page.getByRole("slider", { name: "Explore intervals" });
    await slider.focus();
    await slider.press("Home");
    await expect(slider).toHaveAttribute("aria-valuetext", /Dec 22 UTC, p95 362 ms/);
    await slider.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuetext", /Dec 23 UTC/);
    await page.getByText("Daily samples · UTC").click();
    await expect(
      page.getByRole("table", { name: "Interval measurements in UTC" }).getByRole("row")
    ).toHaveCount(9);
    await page.getByLabel("Compare by").selectOption("build");
    await expect(page.getByText("0.35.1")).toBeVisible();
    await page.getByLabel("Compare by").selectOption("conn");
    await expect(page.getByText("unknown", { exact: false }).first()).toBeVisible();
    await page.getByLabel("Compare by").selectOption("trigger");
    await expect(page.getByText("launcher-card", { exact: false }).first()).toBeVisible();
    await page.getByLabel("Step type").selectOption("mark");
    await expect(page.getByRole("button", { name: /Conversation in view/ })).toBeVisible();
    await page.getByRole("combobox", { name: "Device", exact: true }).selectOption("mobile");
    await expect(
      page.getByRole("region", { name: "Target attainment" }).getByText("67.3%")
    ).toBeVisible();
    await page.getByRole("button", { name: "24 hours" }).click();
    await expect(page.getByText("Hourly samples · UTC")).toBeVisible();
    await page.getByRole("button", { name: /^LCP/ }).click();
    await expect(page.getByRole("heading", { name: "Largest contentful paint" })).toBeVisible();
    await expect(page.getByText("2,500 ms guide")).toBeVisible();
    await expect(page.getByText("250 ms budget")).toHaveCount(0);
    await page
      .getByLabel("Measurement", { exact: true })
      .selectOption("thread-switch:phase:history:ready");
    await expect(page.getByRole("button", { name: /Earlier messages fetched/ })).toBeVisible();
    await page.getByText("All measurements across pages and devices").click();
    await fits(page);
  });
}

test("CLS keeps scores separate from milliseconds throughout the dashboard", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 1320, height: 960 });
  await open(page, false, "");
  await page.getByRole("button", { name: /^CLS/ }).click();
  const chart = page.getByRole("region", { name: "Layout stability trend" });
  const donut = page.getByRole("region", { name: "Target attainment" });
  await expect(chart).toContainText("75% scored 0.042 or less");
  await expect(chart).toContainText("0.1 guide");
  await expect(chart).not.toContainText(" ms");
  await expect(donut).toContainText("92.1%");
  await expect(donut).not.toContainText(" ms");
  const captures = process.env.PERF_CAPTURES;
  if (captures && browserName === "chromium")
    await page.screenshot({ path: `${captures}/layout-desktop.png`, fullPage: true });
  const largest = page.getByRole("button", { name: /Arcadia thread · Mobile/ });
  const bar = largest.locator("span[aria-hidden] > span");
  // Scores smaller than one must still use the full comparison scale.
  expect(await bar.evaluate((el) => el.clientWidth / el.parentElement!.clientWidth)).toBeCloseTo(1);
  const slider = chart.getByRole("slider");
  await slider.focus();
  await slider.press("Home");
  await expect(slider).toHaveAttribute("aria-valuetext", /p75 0.05376,/);
  await page.getByRole("combobox", { name: "Device", exact: true }).selectOption("mobile");
  await expect(chart).toContainText("75% scored 0.100001 or less");
  await expect(page.getByRole("button", { name: /^CLS/ })).toContainText("Over 0.1");
  await page.getByLabel("Compare by").selectOption("build");
  await expect(
    page.getByRole("heading", { name: /Comparisons/ }).locator("../..")
  ).not.toContainText(" ms");
  await page.getByText("All measurements across pages and devices").click();
  await page.locator("summary").filter({ hasText: "Page load" }).click();
  const scores = page.getByRole("row").filter({ hasText: "Cumulative layout shift" });
  await expect(scores).toHaveCount(2);
  await expect(scores.first()).not.toContainText(" ms");
  await page.setViewportSize({ width: 320, height: 700 });
  await fits(page);
});

test("low daily volume opens on an available trend without manufacturing p75 data", async ({
  page,
}) => {
  await open(page, false, "mode=quiet");
  await expect(page.getByText("50% finished in 134 ms or less")).toBeVisible();
  await expect(page.getByRole("slider")).toBeVisible();
  await page.getByRole("button", { name: /^p75,/ }).click();
  await expect(page.getByText("No intervals have enough samples for p75.")).toBeVisible();
  await expect(page.getByRole("slider")).toHaveCount(0);
});

test("a quiet day and an unreliable interval leave gaps, including on narrow screens", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await open(page, true, "mode=sparse");
  await expect(page.getByRole("region", { name: "Timing trend" }).locator("polyline")).toHaveCount(
    2
  );
  await page.getByText("Daily samples · UTC").click();
  const table = page.getByRole("table", { name: "Interval measurements in UTC" });
  await expect(table.getByText("No samples")).toHaveCount(1);
  await expect(table.getByText("Too few samples")).toHaveCount(1);
  await fits(page);
});

for (const [mode, text] of [
  ["empty", "No shared measurements"],
  ["error", "Unable to read measurements"],
  ["pending", "Collection is waiting"],
  ["legacy", "The filtered timeline and breakdowns need"],
])
  test(`${mode} state never invents a trend`, async ({ page }) => {
    await open(page, false, `mode=${mode}`);
    await expect(page.getByText(text!, { exact: false })).toBeVisible();
    await expect(page.getByRole("slider")).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Target attainment" }).getByText("91.4%")
    ).toHaveCount(mode === "legacy" ? 1 : 0);
  });
