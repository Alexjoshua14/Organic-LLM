import { test, expect, type Page } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";
import { captureBeacons } from "../fixtures/perf-beacons";

let open: ReturnType<typeof buildComponentPage>;
test.beforeAll(() => {
  open = buildComponentPage("tests/fixtures/perf-document.tsx");
});

async function load(page: Page) {
  const capture = await captureBeacons(page);
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    window.fetch = (url, init) => {
      if (url === "/api/perf/consent")
        return Promise.resolve(
          Response.json({ state: init?.method === "PUT" ? "off" : "on", layout: true })
        );
      return fetch(url, init);
    };
  });
  await open(page, true, "");
  await expect(page.getByText("on", { exact: true })).toBeVisible();
  await paint(page);
  return capture;
}

async function paint(page: Page) {
  await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
}

async function hide(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    window.dispatchEvent(new Event("pagehide"));
  });
}

test("the browser sends supported document vitals once, attributed to the original route", async ({
  page,
}) => {
  const { events, requests } = await load(page);
  const { supported, hasNavigationTiming } = await page.evaluate(() => {
    // A route fulfilled by Playwright can have a zero responseStart in WebKit.
    const nav = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    return {
      supported: PerformanceObserver.supportedEntryTypes,
      hasNavigationTiming: Boolean(
        nav && nav.responseStart > 0 && nav.responseStart < performance.now()
      ),
    };
  });
  // Shift real content before the first interaction, then change routes. Exercise
  // the installed web-vitals observers, including measurements finalized on hide.
  await page.getByTestId("spacer").evaluate((el) => el.classList.add("h-24"));
  await paint(page);
  await page.getByRole("button", { name: "Move to settings" }).click();
  await expect(page.getByText("Moved")).toBeVisible();
  await paint(page);
  await hide(page);
  await paint(page);
  await hide(page);
  const expected = [
    ...(hasNavigationTiming ? ["vital:ttfb"] : []),
    ...(supported.includes("paint") ? ["vital:fcp"] : []),
    ...(supported.includes("largest-contentful-paint") ? ["vital:lcp"] : []),
    ...(supported.includes("layout-shift") ? ["vital:cls"] : []),
    ...(supported.includes("event") ? ["vital:inp"] : []),
  ].sort();
  await expect.poll(() => events.map((e) => e.phase).sort()).toEqual(expected);
  await expect.poll(requests).toBeGreaterThan(0);
  for (const event of events) {
    expect(event).toMatchObject({
      kind: "phase",
      trigger: "document",
      journey: "load",
      route: "/arcadia/[id]",
    });
    if ("cls" in event) {
      expect(event.cls).toBeGreaterThan(0);
      expect(event).not.toHaveProperty("ms");
    } else expect(event.ms).toBeGreaterThanOrEqual(0);
  }
  expect(JSON.stringify(events)).not.toContain("synthetic");
});

test("opting out discards queued and late document metrics before hide", async ({ page }) => {
  const { events, requests } = await load(page);
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect(page.getByText("off", { exact: true })).toBeVisible();
  await hide(page);
  await paint(page);
  expect(events).toHaveLength(0);
  expect(requests()).toBe(0);
});
