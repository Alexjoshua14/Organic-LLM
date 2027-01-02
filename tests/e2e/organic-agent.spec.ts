import { expect, test, type Locator } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";

let openPage: ReturnType<typeof buildComponentPage>;

test.describe.configure({ timeout: 45_000 });
test.beforeAll(() => {
  openPage = buildComponentPage("tests/fixtures/organic-agent-harness.tsx");
});

async function sampleMark(mark: Locator) {
  const png = await mark.screenshot({ scale: "device" });

  return mark.page().evaluate(
    async (src) => {
      const image = new Image();

      image.src = src;
      await image.decode();
      const canvas = document.createElement("canvas");
      const { width, height } = image;

      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d")!;

      ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, 0, width, height).data;
      const at = (x: number, y: number) => pixels[(y * width + x) * 4]!;
      const mid = Math.floor(width / 2);
      const contrast = at(Math.round(width * 0.05), mid) - at(mid, mid);
      // Exclude the actual rounded rim. Look for a step through the glow on either axis.
      const inset = Math.ceil(width * 0.04);
      let maxStep = 0;

      for (let y = inset; y < height - inset; y++) {
        for (let x = inset; x < width - inset; x++) {
          const value = at(x, y);

          maxStep = Math.max(
            maxStep,
            Math.abs(value - at(x - 1, y)),
            Math.abs(value - at(x, y - 1))
          );
        }
      }

      return { width, contrast, maxStep };
    },
    "data:image/png;base64," + png.toString("base64")
  );
}

test.describe("large dark OrganicAgent", () => {
  test.use({ deviceScaleFactor: 3, viewport: { width: 410, height: 680 } });

  test("the filtered SVG covers the tile as the outer dots move", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await openPage(page, true, "");
    await page.getByRole("button", { name: "working" }).click();
    const mark = page.getByRole("img", { name: "Garden identity mark" });
    const grid = mark.locator("[data-dot-renderer]");

    await page.locator("[data-holder]").evaluate((holder) => {
      holder.style.width = holder.style.height = "176px";
    });
    for (const renderer of ["v0", "physics"]) {
      if (renderer === "physics") await page.emulateMedia({ reducedMotion: "no-preference" });
      await expect(grid).toHaveAttribute("data-dot-renderer", renderer);
      // A full-size SVG element can still have a tight drawing box around its dots.
      const uncovered = await grid.evaluate(async (element) => {
        const svg = element as SVGSVGElement;
        const view = svg.viewBox.baseVal;
        let gap = 0;

        for (let i = 0; i < 4; i++) {
          await new Promise(requestAnimationFrame);
          const box = svg.getBBox();

          gap = Math.max(
            gap,
            box.x - view.x,
            box.y - view.y,
            view.x + view.width - box.x - box.width,
            view.y + view.height - box.y - box.height
          );
        }

        return gap;
      });

      expect(uncovered, renderer).toBe(0);
      const sample = await sampleMark(mark);

      expect(sample.width).toBe(528);
      // A blank tile is smooth too. The dark mark must have visible ink.
      expect(sample.contrast).toBeLessThan(-8);
      expect(sample.maxStep).toBeLessThan(12);
    }
  });
});

test("Working matches the stacked full Subagent Lab cards in both themes", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Use the voice buttons' CSS fallback. Compiling their unrelated WebGL2 materials
  // in software can block the Lab for seconds. OrganicAgent uses SVG and CSS.
  await page.addInitScript(() => {
    const canvas = HTMLCanvasElement.prototype;

    canvas.getContext = new Proxy(canvas.getContext, {
      apply: (target, receiver, args) =>
        args[0] === "webgl2" ? null : Reflect.apply(target, receiver, args),
    });
  });
  await openPage(page, false, "lab");

  // Switch the theme on the mounted cards so their dot ink changes without a second Lab boot.
  const ink = new Set<string>();

  for (const dark of [false, true]) {
    await page.evaluate((value) => document.documentElement.classList.toggle("dark", value), dark);
    const colors = new Set<string>();

    for (const version of ["Current", "Next"]) {
      const card = page.getByRole("region", { name: `${version} desktop card` });
      const mark = card.getByRole("img", { name: "Lyra identity mark" });

      await expect(mark).toHaveAttribute("data-activity-state", "working");
      await expect(mark).toHaveCSS("width", "64px");
      await expect(mark.locator("[data-activity-layer=backdrop]")).toHaveCSS(
        "filter",
        "blur(5px) brightness(1.75) saturate(1.12)"
      );
      const color = await mark
        .locator("[data-dot-renderer]")
        .evaluate((el) => getComputedStyle(el).color);

      colors.add(color);
      ink.add(color);
    }
    expect(colors.size).toBe(1);
  }
  expect(ink.size).toBe(2);
});

for (const reducedMotion of ["reduce", "no-preference"] as const) {
  test(`OrganicAgent follows fractional resize frames with ${reducedMotion} motion`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion });
    await openPage(page, reducedMotion === "reduce", "");
    const mark = page.getByRole("img", { name: "Garden identity mark" });
    const backdrop = mark.locator("[data-activity-layer=backdrop]");

    await expect(backdrop).toBeVisible();
    await expect(mark.locator("[data-activity-layer=glass]")).toHaveCSS("backdrop-filter", "none");
    if (reducedMotion === "reduce") {
      await expect(mark.locator("[data-dot-renderer]")).toHaveAttribute("data-dot-renderer", "v0");
    }

    // Sample a real browser animation at deterministic frames, including a reversal.
    const frames = await backdrop.evaluate((layer) => {
      const holder = layer.closest("[data-holder]")!;
      const animation = holder.animate(
        [
          { width: "20px", height: "20px" },
          { width: "320px", height: "320px" },
        ],
        { duration: 300, fill: "both" }
      );

      animation.pause();
      const samples = [0, 4, 12, 20, 29.75, 30, 30.25, 36, 44, 92, 130, 232, 300, 93.5, 4].map(
        (time) => {
          animation.currentTime = time;
          const width = layer.getBoundingClientRect().width;
          const filter = getComputedStyle(layer).filter;

          return { target: time + 20, width, blur: Number.parseFloat(filter.slice(5)) };
        }
      );

      animation.cancel();

      return samples;
    });

    for (const { target, width, blur } of frames) {
      expect(width).toBeCloseTo(target, 1);
      expect(blur).toBeCloseTo((width * 4.25) / 64, 2);
    }
    await page.getByRole("button", { name: "working" }).click();
    await expect(backdrop).toHaveAttribute("data-activity-state", "working");
    await expect
      .poll(() =>
        backdrop.evaluate((el) => {
          return (
            Number.parseFloat(getComputedStyle(el).filter.slice(5)) /
            el.getBoundingClientRect().width
          );
        })
      )
      .toBeCloseTo(5 / 64, 4);
  });
}

test("the Working dots stay visible in light mode at card and Stage sizes", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await openPage(page, false, "");
  await page.getByRole("button", { name: "working" }).click();
  const mark = page.getByRole("img", { name: "Garden identity mark" });

  for (const size of [64, 252]) {
    await page.locator("[data-holder]").evaluate((holder, width) => {
      holder.style.width = holder.style.height = width + "px";
    }, size);
    // Chromium could wash out every dot even when the computed blur was correct.
    // Compare the interior to the same tile's edge, excluding the border and corners.
    const { contrast } = await sampleMark(mark);

    expect(contrast, `Center contrast at ${size}px`).toBeGreaterThan(12);
  }
});

test("the center size clamps independently of the mark material", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openPage(page, false, "");
  const center = page.getByRole("img", { name: "Center" });

  for (const height of [400, 700, 1000]) {
    await page.setViewportSize({ width: 800, height });
    const width = Math.min(208, Math.max(112, height * 0.24));

    await expect(center).toHaveCSS("width", `${width}px`);
    await expect(center).toHaveCSS("height", `${width}px`);
    await expect(center.locator("[data-activity-layer=underlay]")).toHaveCount(0);
  }
});
