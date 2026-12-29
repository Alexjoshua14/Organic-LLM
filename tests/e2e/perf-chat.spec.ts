import { test, expect, type Page } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";
import { arcadiaMessages } from "../fixtures/arcadia-sample";
import { captureBeacons } from "../fixtures/perf-beacons";

let open: ReturnType<typeof buildComponentPage>;
test.beforeAll(() => {
  open = buildComponentPage("tests/fixtures/dissection-harness.tsx");
});

async function afterPaint(page: Page) {
  await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    window.dispatchEvent(new Event("pagehide"));
  });
}

for (const mode of ["direct", "switch"]) {
  test(`${mode} readiness and older messages reach anonymous beacons on the real Chat surface`, async ({
    page,
  }) => {
    const { events, requests } = await captureBeacons(page);
    await open(
      page,
      true,
      "surface=arcadia&paged&reporting" + (mode === "switch" ? "&switch" : "")
    );
    if (mode === "switch") {
      await expect(page.locator('[data-dissect-origin="prior-9"]')).toBeInViewport();
      await page.getByRole("button", { name: "Open next thread" }).click();
    }
    await expect(page.locator('[data-dissect-origin="reply-5"]')).toBeInViewport();
    await expect(page.locator(".editor-surface[contenteditable=true]")).toBeVisible();
    await expect(page.locator("form[data-onboarding-composer-busy]")).toHaveCount(0);
    await expect
      .poll(async () => {
        await afterPaint(page);
        return events.filter((e) => e.kind === "journey").length;
      })
      .toBe(1);
    const journey = events.find((e) => e.kind === "journey")!;
    expect(journey).toMatchObject({
      journey: mode === "switch" ? "thread-switch" : "load",
      route: "/arcadia/[id]",
      phase: "chat:usable",
    });
    for (const phase of [
      "chat:visible",
      "chat:editor",
      "chat:unlocked",
      "chat:mounted",
      "chat:wait-after-view",
    ]) {
      const event = events.find((e) => e.phase === phase)!;
      expect(event).toBeDefined();
      if (!("ms" in event) || !("ms" in journey)) throw Error("Expected millisecond timings");
      expect(event.ms).toBeLessThanOrEqual(journey.ms);
    }
    if (
      mode === "direct" &&
      (await page.evaluate(() => PerformanceObserver.supportedEntryTypes.includes("paint")))
    ) {
      // Two animation frames can precede a browser's first presentation of
      // content. Compare the real beacon against an independent browser clock.
      const firstPaint = () =>
        page.evaluate(() =>
          Math.round(
            performance.getEntriesByName("first-contentful-paint", "paint")[0]?.startTime ?? 0
          )
        );

      await expect.poll(firstPaint).toBeGreaterThan(0);
      const fcp = await firstPaint();
      if (!("ms" in journey)) throw Error("Expected load duration");
      expect(journey.ms).toBeGreaterThanOrEqual(fcp);
      expect(events.find((e) => e.phase === "nav:fcp")).toMatchObject({ ms: fcp });
      const visible = events.find((e) => e.phase === "chat:visible")!;
      if (!("ms" in visible)) throw Error("Expected visibility time");
      expect(visible.ms).toBeGreaterThanOrEqual(fcp);
    }
    await page.route("**/arcadia/messages?**", (route) =>
      route.fulfill({
        json: { messages: arcadiaMessages(1), olderCursor: null, newerCursor: null },
      })
    );
    await page
      .getByRole("button", { name: "Load earlier messages" })
      .evaluate((button: HTMLButtonElement) => button.click());
    await expect(page.locator('[data-dissect-origin="reply-0"]')).toBeAttached();
    await expect
      .poll(async () => {
        await afterPaint(page);
        return events.filter((e) => e.phase === "history:ready").length;
      })
      .toBe(1);
    expect(events.map((e) => e.phase)).toEqual(
      expect.arrayContaining(["history:fetch", "history:render", "history:ready"])
    );
    expect(events.filter((e) => e.kind === "journey")).toHaveLength(1);
    expect(events.every((e) => e.route === "/arcadia/[id]")).toBe(true);
    await expect.poll(requests).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(events)).not.toContain("00000000");
    expect(await page.evaluate(() => sessionStorage.getItem("ol:perf-traces"))).toBeNull();
  });
}
