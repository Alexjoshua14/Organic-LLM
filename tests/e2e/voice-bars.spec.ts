import type { Locator, Page } from "@playwright/test";

import { expect, test } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";

/**
 * The read-aloud player and the live voice bar in real engines, around the shipped CoreInput
 * (tests/fixtures/voice-bars-harness.tsx). They share one shell; these specs hold the behavior
 * that must survive sharing it: live voice wins, audio stops for good, the microphone is never
 * touched by playback, and every control works by touch and by keyboard.
 */
type Calls = {
  speech: number;
  microphone: number;
  resume: number;
  end: number;
  clipPlays: number;
};
type HarnessWindow = {
  __voice: (mode: string) => void;
  __holdSpeech: boolean;
  __releaseSpeech: () => void;
  __calls: Calls;
  __audio: HTMLAudioElement | null;
};

const TOUCH_TARGET_PX = 44;
/** iOS Safari may only start audio from a tap, so the app loads the clip and waits for Play. */
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

// Fail well inside the CI step's cap, so a stuck action names itself.
test.describe.configure({ timeout: 30_000 });

let openPage: ReturnType<typeof buildComponentPage>;

test.beforeAll(() => {
  openPage = buildComponentPage("tests/fixtures/voice-bars-harness.tsx");
});

// The live bar's CSS glass, as on a device without WebGL2. Software WebGL on a CI machine takes
// most of each frame, which turns every wait here into a race; it adds nothing these specs check.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;

    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      ...args: unknown[]
    ) {
      if (args[0] === "webgl2") return null;

      return Reflect.apply(getContext, this, args);
    } as typeof getContext;
  });
});

const player = (page: Page) => page.getByRole("group", { name: "Read aloud player" });
const live = (page: Page) => page.locator("[data-voice-live-bar]");
const shells = (page: Page) => page.locator("[data-media-bar-shell]");
const readAloud = (page: Page) => page.getByRole("button", { name: "Read aloud", exact: true });
const calls = (page: Page) =>
  page.evaluate(() => ({ ...(window as unknown as HarnessWindow).__calls }));
const setVoice = (page: Page, mode: "off" | "connecting" | "live" | "paused") =>
  page.evaluate((next) => (window as unknown as HarnessWindow).__voice(next), mode);
const audioPaused = (page: Page) => page.evaluate(() => document.querySelector("audio")!.paused);
const focusIn = (locator: Locator) =>
  locator.evaluate((el) => el.contains(document.activeElement) || el === document.activeElement);

async function startReading(page: Page) {
  await readAloud(page).click();
  await expect(player(page).getByRole("button", { name: "Pause" })).toBeVisible();
}

/** The bar has finished sliding: its box holds still and nothing on it is animating. */
async function settled(shell: Locator) {
  await expect
    .poll(async () => {
      const first = await shell.boundingBox();

      await shell.page().waitForTimeout(80);
      const second = await shell.boundingBox();

      return first !== null && second !== null && first.y === second.y;
    })
    .toBe(true);
}

/** Every visible control is a full target, and a tap at any edge reaches it. */
async function expectTouchTargets(shell: Locator) {
  const problems = await shell.getByRole("button").evaluateAll((buttons, min) => {
    const found: string[] = [];

    for (const button of buttons) {
      const box = button.getBoundingClientRect();

      if (box.width === 0) continue;
      const name = button.getAttribute("aria-label");

      if (box.width < min || box.height < min) found.push(`${name}: ${box.width}x${box.height}`);
      const [midX, midY] = [box.left + box.width / 2, box.top + box.height / 2];

      // Edge midpoints: the corners are rounded, so they are outside the button by design.
      for (const [x, y] of [
        [box.left + 2, midY],
        [box.right - 2, midY],
        [midX, box.top + 2],
        [midX, box.bottom - 2],
      ])
        if (!button.contains(document.elementFromPoint(x!, y!)))
          found.push(`${name}: covered at ${x},${y}`);
    }

    return found;
  }, TOUCH_TARGET_PX);

  expect(problems).toEqual([]);
}

test.describe("handoff between read-aloud and live voice", () => {
  test("live voice replaces a playing read-aloud in the same place and stops it for good", async ({
    page,
  }) => {
    await openPage(page, true, "");
    await page.evaluate(() => {
      (window as unknown as HarnessWindow).__audio = document.querySelector("audio");
    });
    await startReading(page);
    await settled(shells(page));
    const before = (await shells(page).boundingBox())!;
    const composer = (await page.locator("[data-prompt-input-shell]").boundingBox())!;

    // Every frame from here on: never two bars.
    await page.evaluate(() => {
      const w = window as unknown as { __maxBars: number };

      w.__maxBars = 0;
      new MutationObserver(() => {
        const bars = document.querySelectorAll("[data-media-bar-shell]").length;

        w.__maxBars = Math.max(w.__maxBars, bars);
      }).observe(document.body, { childList: true, subtree: true });
    });
    await setVoice(page, "live");
    await expect(live(page)).toBeVisible();
    await expect(player(page)).toHaveCount(0);
    expect(await audioPaused(page)).toBe(true);
    await settled(shells(page));

    expect(await page.evaluate(() => (window as unknown as { __maxBars: number }).__maxBars)).toBe(
      1
    );
    expect(await shells(page).boundingBox()).toEqual(before);
    expect(await page.locator("[data-prompt-input-shell]").boundingBox()).toEqual(composer);

    // Hanging up does not bring it back, and the page kept one audio element throughout.
    await page.getByRole("button", { name: "End voice session" }).click();
    await expect(shells(page)).toHaveCount(0);
    expect(await audioPaused(page)).toBe(true);
    expect((await calls(page)).clipPlays).toBe(1);
    expect(
      await page.evaluate(
        () => (window as unknown as HarnessWindow).__audio === document.querySelector("audio")
      )
    ).toBe(true);
  });

  test("a read-aloud still loading when a call starts never plays", async ({ page }) => {
    await openPage(page, true, "");
    await page.evaluate(() => ((window as unknown as HarnessWindow).__holdSpeech = true));
    await readAloud(page).click();
    await expect.poll(async () => (await calls(page)).speech).toBe(1);
    await setVoice(page, "connecting");
    await expect(live(page)).toBeVisible();
    await page.evaluate(() => (window as unknown as HarnessWindow).__releaseSpeech());
    await page.waitForTimeout(300);
    await expect(player(page)).toHaveCount(0);
    expect((await calls(page)).clipPlays).toBe(0);
    expect(await audioPaused(page)).toBe(true);
  });

  test("read-aloud is refused while the live bar is up in any state", async ({ page }) => {
    await openPage(page, true, "");
    for (const mode of ["connecting", "live", "paused"] as const) {
      await setVoice(page, mode);
      await expect(live(page)).toBeVisible();
      await readAloud(page).click();
      await page.waitForTimeout(100);
      await expect(player(page)).toHaveCount(0);
    }
    expect(await calls(page)).toMatchObject({ speech: 0, clipPlays: 0 });
  });

  test("focus inside the player stays in the drawer when a call takes over", async ({ page }) => {
    await openPage(page, true, "");
    await startReading(page);
    await player(page).getByRole("button", { name: "Pause" }).focus();
    await setVoice(page, "live");
    await expect(live(page)).toBeVisible();
    expect(await focusIn(page.locator("[data-core-input-media-drawer]"))).toBe(true);
    // Never on End: a stray Enter must not hang up.
    await page.keyboard.press("Enter");
    expect((await calls(page)).end).toBe(0);
  });
});

test("playback never asks for the microphone, and only Resume reconnects a paused call", async ({
  page,
}) => {
  await openPage(page, false, "");
  await startReading(page);
  await player(page).getByRole("button", { name: "Pause" }).click();
  await player(page).getByRole("button", { name: "Play", exact: true }).click();
  await player(page).getByRole("slider", { name: "Seek" }).fill("30");
  await player(page).getByRole("button", { name: "Stop playback" }).click();
  await expect(shells(page)).toHaveCount(0);
  await setVoice(page, "paused");
  await expect(live(page).getByText("Paused · mic off")).toBeVisible();
  await readAloud(page).click();
  expect(await calls(page)).toMatchObject({ microphone: 0, resume: 0 });
  await page.getByRole("button", { name: "Resume voice session" }).click();
  expect(await calls(page)).toMatchObject({ microphone: 0, resume: 1 });
});

test("transport works from the keyboard, with visible focus that returns on close", async ({
  page,
}) => {
  await openPage(page, true, "");
  await readAloud(page).focus();
  await page.keyboard.press("Enter");
  const pause = player(page).getByRole("button", { name: "Pause" });

  await expect(pause).toBeVisible();
  await settled(shells(page));

  // Desktop order matches what is on screen. Focused directly: Safari's Tab skips buttons unless
  // a system setting is on, so key order there is not the page's to decide.
  const order = await player(page)
    .locator("button, input")
    .evaluateAll((els) =>
      els
        .filter((el) => el.getBoundingClientRect().width > 0)
        .map((el) => ({ x: el.getBoundingClientRect().x, tabIndex: (el as HTMLElement).tabIndex }))
    );

  expect(order.every((el) => el.tabIndex === 0)).toBe(true);
  expect(order.map((el) => el.x)).toEqual(order.map((el) => el.x).sort((a, b) => a - b));

  await pause.focus();
  // The shared focus: a soft fill inside a Lumen glow, never a line (docs/design/focus-feedback.md).
  await expect(pause).toHaveCSS("background-image", /linear-gradient/);
  await expect(pause).not.toHaveCSS("box-shadow", /none|inset/);
  await page.keyboard.press("Space");
  await expect(player(page).getByRole("button", { name: "Play", exact: true })).toBeVisible();
  expect(await audioPaused(page)).toBe(true);
  await page.keyboard.press("Enter");
  await expect(pause).toBeVisible();

  const seek = player(page).getByRole("slider", { name: "Seek" });

  await seek.fill("40");
  await seek.focus();
  await page.keyboard.press("ArrowRight");
  expect(await page.evaluate(() => document.querySelector("audio")!.currentTime)).toBeGreaterThan(
    40
  );

  await player(page).getByRole("button", { name: "Stop playback" }).focus();
  await page.keyboard.press("Enter");
  await expect(shells(page)).toHaveCount(0);
  await expect(readAloud(page)).toBeFocused();
  expect(await audioPaused(page)).toBe(true);
});

test("a closing player cannot be pressed again", async ({ page }) => {
  await openPage(page, true, "");
  await startReading(page);
  const plays = (await calls(page)).clipPlays;

  const inert = await page.evaluate(async () => {
    const shell = document.querySelector("[data-tts-playback-bar]")!;

    shell.querySelector<HTMLButtonElement>('[aria-label="Stop playback"]')!.click();
    for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame);

    return !shell.isConnected || shell.closest("[inert]") !== null;
  });

  expect(inert).toBe(true);
  await expect(shells(page)).toHaveCount(0);
  expect((await calls(page)).clipPlays).toBe(plays);
});

for (const width of [320, 375]) {
  test.describe(`phone ${width}`, () => {
    test.use({ viewport: { width, height: 667 }, hasTouch: true, userAgent: IPHONE_UA });

    test("both bars fit beside the steer tab with full touch targets", async ({ page }) => {
      await openPage(page, false, "steer=1");
      await readAloud(page).tap();
      await expect(player(page)).toBeVisible();
      await settled(shells(page));
      const reading = (await shells(page).boundingBox())!;
      const tab = (await page.locator("[data-core-input-tab]").boundingBox())!;

      expect(reading.x + reading.width).toBeLessThanOrEqual(tab.x);
      await expectTouchTargets(shells(page));

      // Loaded, silent, and waiting for the tap that iOS requires.
      const play = player(page).getByRole("button", { name: "Play", exact: true });

      await expect(player(page).getByRole("slider", { name: "Seek" })).toBeEnabled();
      expect((await calls(page)).clipPlays).toBe(0);
      await play.tap();
      await player(page).getByRole("button", { name: "Pause" }).tap();
      await expect(play).toBeVisible();
      expect(await audioPaused(page)).toBe(true);
      await play.tap();
      expect(await audioPaused(page)).toBe(false);

      await setVoice(page, "live");
      await expect(live(page)).toBeVisible();
      await settled(shells(page));
      expect(await shells(page).boundingBox()).toEqual(reading);
      expect(await audioPaused(page)).toBe(true);
      await expectTouchTargets(shells(page));

      await setVoice(page, "paused");
      const micOff = live(page).getByText("Paused · mic off");

      await expect(micOff).toBeVisible();
      expect(await micOff.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await expectTouchTargets(shells(page));
      await page.getByRole("button", { name: "Resume voice session" }).tap();
      expect((await calls(page)).resume).toBe(1);

      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      ).toBe(true);
    });
  });
}

test("without a composer, both bars use the same place on the page", async ({ page }) => {
  await openPage(page, false, "composer=0");
  await startReading(page);
  await settled(shells(page));
  const reading = await shells(page).boundingBox();

  await expectTouchTargets(shells(page));
  await setVoice(page, "live");
  await expect(live(page)).toBeVisible();
  await settled(shells(page));
  expect(await shells(page).boundingBox()).toEqual(reading);
  await expectTouchTargets(shells(page));
});

for (const reducedMotion of ["reduce", "no-preference"] as const) {
  test(`both bars ${reducedMotion === "reduce" ? "fade in place" : "rise"} with motion preference ${reducedMotion}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion });
    await openPage(page, true, "");
    // Record the transform on every frame the bar exists.
    await page.evaluate(() => {
      const w = window as unknown as { __offsets: number[] };

      w.__offsets = [];
      const sample = () => {
        const bar = document.querySelector("[data-media-bar-shell]")?.parentElement;

        if (bar) w.__offsets.push(new DOMMatrix(getComputedStyle(bar).transform).m42);
        requestAnimationFrame(sample);
      };

      sample();
    });
    const takeOffset = () =>
      page.evaluate(() => {
        const w = window as unknown as { __offsets: number[] };
        const max = Math.max(...w.__offsets);

        w.__offsets = [];

        return max;
      });
    const check = (offset: number) =>
      reducedMotion === "reduce" ? expect(offset).toBe(0) : expect(offset).toBeGreaterThan(0);

    await startReading(page);
    await settled(shells(page));
    check(await takeOffset());
    await setVoice(page, "live");
    await expect(live(page)).toBeVisible();
    await settled(shells(page));
    check(await takeOffset());
  });
}
