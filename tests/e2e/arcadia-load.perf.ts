import type { Page } from "@playwright/test";
import type { ChatSnapshot } from "@/lib/chat/thread-message-page";
import type { LoadThread } from "../fixtures/arcadia-load-threads";
import type { LoadCase, Sample } from "../helpers/arcadia-load-budget";

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";
import {
  NETWORK_ROUND_TRIP_MS,
  SAMPLE_COUNT,
  SCENARIOS,
  dataId,
} from "../helpers/arcadia-load-budget";

const directory = process.env.ARCADIA_LOAD_DIR;

if (!directory) throw new Error("Run bun run test:arcadia-speed to prepare the encrypted fixture");

function fixture(directory: string, thread: LoadThread) {
  const body = readFileSync(join(directory, `snapshot-${thread}.json`), "utf8");
  const snapshot: ChatSnapshot = JSON.parse(body);
  const server: Sample[] = JSON.parse(
    readFileSync(join(directory, `${dataId(thread)}.json`), "utf8")
  );
  const streamPath = `/api/chat/${snapshot.thread.id}/stream`;
  const last = snapshot.messages.at(-1);
  // Every final message ends in plain text, including the last paragraph of a rich answer.
  const tail = last?.parts
    .findLast((part) => part.type === "text")
    ?.text.trim()
    .split("\n")
    .at(-1)
    ?.slice(-38);

  if (last && !tail) throw new Error(`Missing final text for ${thread}`);

  return { body, snapshot, server, streamPath, last, tail };
}

let openChat: ReturnType<typeof buildComponentPage>;
let openComposer: ReturnType<typeof buildComponentPage>;

test.beforeAll(() => {
  openChat = buildComponentPage("tests/fixtures/dissection-harness.tsx");
  openComposer = buildComponentPage("tests/fixtures/core-input-selector-harness.tsx");
});

async function measure(
  page: Page,
  scenario: LoadCase,
  data: ReturnType<typeof fixture>,
  sample: number
): Promise<Sample> {
  const { stage, thread } = scenario;
  const { body, snapshot, server, streamPath, last, tail } = data;
  const switching = stage === "switch" || stage === "network";
  const params = ["surface=arcadia", "benchmark", "paged"];

  if (switching) params.push("switch");
  // Charge the full network case for the same telemetry as a sharing browser.
  if (stage === "network") params.push("reporting");
  if (stage === "network" || stage === "transcript") params.push(stage);
  if (stage === "composer") params.push("presentation=next", "rows=0");
  const open = stage === "composer" ? openComposer : openChat;

  if ("phone" in scenario && scenario.phone) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }
  let requests = 0;
  let streamChecks = 0;

  // Measure inside the browser from render start or the click, including any fetch.
  // Playwright's polling interval is outside the clock.
  await page.addInitScript(
    ({ mode, props, latestId, tail }) => {
      if (props) Object.assign(window, { arcadiaSnapshot: JSON.parse(props) });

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
        const editor = document.querySelector(".editor-surface[contenteditable=true]");
        const latest = latestId
          ? scroller?.querySelector(`[data-dissect-origin="${CSS.escape(latestId)}"]`)
          : Array.from(scroller?.querySelectorAll(".user-message-surface") ?? []).at(-1);
        // A short exchange can already fit without scrolling. A switch to an empty
        // thread must mount its real picker and remove the previous conversation.
        const positioned =
          scroller &&
          !scroller.querySelector('[data-dissect-origin^="prior-"]') &&
          (tail
            ? latest?.textContent?.includes(tail) &&
              Math.abs(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop) < 4
            : scroller.querySelector('[role="radiogroup"][aria-label="Chat style"]'));

        if ((mode === "composer" || positioned) && (mode === "transcript" || editor)) {
          requestAnimationFrame(() => performance.measure("arcadia:ready", "arcadia:open"));
        } else {
          requestAnimationFrame(check);
        }
      };

      requestAnimationFrame(check);
    },
    {
      mode: stage,
      props: stage === "network" || stage === "composer" ? null : body,
      latestId: last?.role === "assistant" ? last.id : null,
      tail,
    }
  );
  await open(page, true, params.join("&"));

  if (stage === "network") {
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
    { switching, network: stage === "network", streamPath },
    { timeout: 10_000 }
  );
  expect(requests).toBe(stage === "network" ? 1 : 0);
  expect(streamChecks).toBe(stage === "network" ? 1 : 0);
  if (stage !== "composer") {
    const scroller = page.locator(".conversation-scroll");
    const rows = scroller.locator("[data-dissect-origin], .user-message-surface");

    // Check the entire visible page in order, including a cut through the middle of a turn.
    const visible = snapshot.messages.filter((message) => message.role !== "system");

    await expect(rows).toHaveCount(visible.length);
    const contents = await rows.evaluateAll((elements) =>
      elements.map((el) => el.getAttribute("data-dissect-origin") ?? el.textContent)
    );

    expect(contents).toEqual(
      visible.map((message) =>
        message.role === "assistant"
          ? message.id
          : expect.stringContaining(
              message.parts.find((part) => part.type === "text")!.text.split("\n")[0]
            )
      )
    );
    await expect(scroller.getByRole("button", { name: "Load earlier messages" })).toHaveCount(
      snapshot.olderCursor ? 1 : 0
    );
    if (last) await expect(rows.last()).toBeInViewport();
    else await expect(scroller.getByRole("radiogroup", { name: "Chat style" })).toBeInViewport();
    if (thread === "long") await expect(scroller.locator(".user-message-faded")).toHaveCount(5);
    // The field notes exceed the character limit. The short CSV exceeds the line limit.
    if (thread === "mixed") await expect(scroller.locator(".user-message-faded")).toHaveCount(2);
    if (thread === "tools") {
      await expect(scroller).not.toContainText("Worker heartbeat");
      await expect(scroller.getByText("Checked memories", { exact: true })).toHaveCount(0);
      await expect(scroller.locator('[data-dissect-origin="reply-2"]')).toContainText(
        "How sunlight and raindrops create a rainbow"
      );
      await expect(rows.last().getByText("Searched 2 sources", { exact: true })).toBeAttached();
      await expect(rows.last()).toContainText("I’ll compare two field guides.");
    }
    if (thread === "report") {
      await expect(rows.last().locator("table").first()).toContainText("42°");
      await expect(
        rows.last().getByRole("region", { name: "JavaScript code" }).first()
      ).toContainText("Math.atan2");
      await expect(rows.last()).toContainText("Observation 18");
    }
  }
  if (stage !== "transcript") {
    await expect(page.locator(".editor-surface[contenteditable=true]")).toBeVisible();
  }
  if (thread === "paste") {
    await expect(page.locator(".user-message-faded")).toHaveCount(1);
    const reply = page.locator("[data-dissect-origin]").nth(-2);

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

for (const scenario of SCENARIOS) {
  if (scenario.stage === "data") continue;
  test(`Arcadia load · ${scenario.name}`, async ({ context }) => {
    const data = fixture(directory, scenario.thread);
    const samples: Sample[] = [];

    for (let i = 0; i <= SAMPLE_COUNT; i++) {
      const page = await context.newPage();

      try {
        const result = await measure(page, scenario, data, Math.max(0, i - 1));

        if (i > 0) samples.push(result);
      } finally {
        await page.close();
      }
    }
    writeFileSync(join(directory, `${scenario.id}.json`), JSON.stringify(samples));
  });
}
