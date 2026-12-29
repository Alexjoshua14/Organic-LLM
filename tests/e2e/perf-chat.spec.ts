import { test, expect, type Page } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";
import { arcadiaMessages } from "../fixtures/arcadia-sample";
import { PerfBatchSchema, type PerfEvent } from "@/lib/perf/events";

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
    const events: PerfEvent[] = [];
    let requests = 0;
    // WebKit omits Blob bodies from the inspector protocol. Observe the bytes
    // before handing them unchanged to the native beacon and check delivery too.
    await page.exposeFunction("readBeacon", (body: string) => {
      events.push(...PerfBatchSchema.parse(JSON.parse(body)).events);
    });
    await page.addInitScript(() => {
      const send = navigator.sendBeacon.bind(navigator);
      const capture = (window as unknown as { readBeacon: (body: string) => Promise<void> })
        .readBeacon;
      navigator.sendBeacon = (url, body) => {
        if (String(url) === "/api/perf/ingest" && body instanceof Blob)
          void body.text().then(capture);
        return send(url, body);
      };
    });
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/api/perf/ingest")) requests++;
    });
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
    await expect.poll(() => requests).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(events)).not.toContain("00000000");
    expect(await page.evaluate(() => sessionStorage.getItem("ol:perf-traces"))).toBeNull();
  });
}
