import type { Page } from "@playwright/test";
import type { Sample, Scenario } from "../helpers/arcadia-load-budget";

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";
import { NETWORK_ROUND_TRIP_MS, SAMPLE_COUNT } from "../helpers/arcadia-load-budget";

const directory = process.env.ARCADIA_LOAD_DIR;

if (!directory) throw new Error("Run bun run test:arcadia-speed to prepare the encrypted fixture");
const body = readFileSync(join(directory, "snapshot.json"), "utf8");
const streamPath = `/api/chat/${JSON.parse(body).thread.id}/stream`;
const server: Sample[] = JSON.parse(readFileSync(join(directory, "data.json"), "utf8"));
const cases = {
  composer: "surface=arcadia&presentation=next&rows=0",
  transcript: "surface=arcadia&paged&transcript",
  fresh: "surface=arcadia&paged",
  switch: "surface=arcadia&paged&switch",
  paste: "surface=arcadia&paged&switch&paste",
  network: "surface=arcadia&paged&switch&network",
} satisfies Record<Exclude<Scenario, "data">, string>;
type BrowserCase = keyof typeof cases;

let openChat: ReturnType<typeof buildComponentPage>;
let openComposer: ReturnType<typeof buildComponentPage>;

test.beforeAll(() => {
  openChat = buildComponentPage("tests/fixtures/dissection-harness.tsx");
  openComposer = buildComponentPage("tests/fixtures/core-input-selector-harness.tsx");
});

async function measure(page: Page, scenario: BrowserCase, sample: number): Promise<Sample> {
  const params = cases[scenario] + "&benchmark";
  const switching = params.includes("&switch");
  const open = scenario === "composer" ? openComposer : openChat;
  let requests = 0;
  let streamChecks = 0;

  // Measure inside the browser from render start or the click, including any fetch.
  // Playwright's polling interval is outside the clock.
  await page.addInitScript((mode) => {
    // Rendering and the active-stream request overlap. Record the actual form
    // unlock separately so the network case waits for both, in either order.
    if (mode === "network") {
      const busy = "data-onboarding-composer-busy";
      const observer = new MutationObserver((changes) => {
        if (!performance.getEntriesByName("arcadia:response").length) return;
        const unlocked = changes.some(
          ({ target }) =>
            target instanceof HTMLFormElement &&
            target.isConnected &&
            !target.hasAttribute(busy) &&
            target.querySelector(".editor-surface[contenteditable=true]")
        );

        if (unlocked) {
          performance.measure("arcadia:unlocked", "arcadia:open");
          observer.disconnect();
        }
      });

      observer.observe(document, { subtree: true, attributes: true, attributeFilter: [busy] });
    }

    const check = () => {
      const [started] = performance.getEntriesByName("arcadia:open");
      if (!started) {
        requestAnimationFrame(check);
        return;
      }
      const scroller = document.querySelector(".conversation-scroll");
      const latest = document.querySelector('[data-dissect-origin="reply-110"]');
      const editor = document.querySelector(".editor-surface[contenteditable=true]");
      const positioned =
        scroller &&
        scroller.scrollTop > 0 &&
        Math.abs(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop) < 4 &&
        latest?.textContent?.includes("one color to your eye.");

      if ((mode === "composer" || positioned) && (mode === "transcript" || editor)) {
        requestAnimationFrame(() => performance.measure("arcadia:ready", "arcadia:open"));
      } else {
        requestAnimationFrame(check);
      }
    };

    requestAnimationFrame(check);
  }, scenario);
  await open(page, true, params);

  if (scenario === "network") {
    // Deliver the real loader's serialized page after the measured server work and a fixed
    // round trip. No live account, database or app server.
    await page.route("**/__fixture__/arcadia", async (route) => {
      requests++;
      const delay = NETWORK_ROUND_TRIP_MS + Math.ceil(server[sample].ms);

      await new Promise((resolve) => setTimeout(resolve, delay));
      await route.fulfill({ body, contentType: "application/json" });
    });
    await page.route(`**${streamPath}`, async (route) => {
      streamChecks++;
      await new Promise((resolve) => setTimeout(resolve, NETWORK_ROUND_TRIP_MS));
      await route.fulfill({ status: 204 });
    });
  }
  if (switching) {
    await expect(page.locator('[data-dissect-origin="prior-9"]')).toBeInViewport();
    await expect(page.locator(".editor-surface[contenteditable=true]")).toBeVisible();
    await page.getByRole("button", { name: "Open next thread" }).click();
  }
  await page.waitForFunction(
    ({ switching, network, streamPath }) =>
      performance.getEntriesByName("arcadia:ready").length &&
      (switching || performance.getEntriesByName("first-contentful-paint").length) &&
      (!network ||
        (performance.getEntriesByName("arcadia:unlocked").length &&
          performance.getEntriesByName(location.origin + streamPath, "resource").length)),
    { switching, network: scenario === "network", streamPath },
    { timeout: 10_000 }
  );
  expect(requests).toBe(scenario === "network" ? 1 : 0);
  expect(streamChecks).toBe(scenario === "network" ? 1 : 0);
  if (scenario !== "composer") {
    await expect(page.locator("[data-dissect-origin]")).toHaveCount(5);
    await expect(page.locator('[data-dissect-origin="reply-110"]')).toBeInViewport();
    await expect(
      page.locator(".conversation-scroll").getByText(/^How does a rainbow form/)
    ).toHaveCount(5);
  }
  if (scenario !== "transcript") {
    await expect(page.locator(".editor-surface[contenteditable=true]")).toBeVisible();
  }
  if (scenario === "paste") {
    await expect(page.locator(".user-message-faded")).toHaveCount(1);
    const reply = page.locator('[data-dissect-origin="reply-109"]');

    await expect(reply.locator("ol > li")).toHaveCount(3);
    await expect(reply.locator("table")).toContainText("Violet");
    await expect(reply.getByRole("link", { name: "optics example" })).toBeAttached();
  }

  return page.evaluate(
    ({ switching, streamPath }) => {
      const [ready] = performance.getEntriesByName("arcadia:ready");
      const [response] = performance.getEntriesByName("arcadia:response");
      const [stream] = performance.getEntriesByName(location.origin + streamPath, "resource");
      const [unlocked] = performance.getEntriesByName("arcadia:unlocked");
      const [paint] = performance.getEntriesByName("first-contentful-paint");

      return {
        ms: ready.duration,
        ...(response && { responseMs: response.startTime - ready.startTime }),
        ...(stream && { streamMs: stream.duration }),
        ...(unlocked && { unlockedMs: unlocked.duration }),
        ...(!switching &&
          paint && {
            firstPaintMs: paint.startTime - ready.startTime,
          }),
      };
    },
    { switching, streamPath }
  );
}

for (const scenario of Object.keys(cases) as BrowserCase[]) {
  test(`Arcadia load · ${scenario}`, async ({ context }) => {
    const samples: Sample[] = [];

    for (let i = 0; i <= SAMPLE_COUNT; i++) {
      const page = await context.newPage();

      try {
        const result = await measure(page, scenario, Math.max(0, i - 1));

        if (i > 0) samples.push(result);
      } finally {
        await page.close();
      }
    }
    writeFileSync(join(directory, `${scenario}.json`), JSON.stringify(samples));
  });
}
