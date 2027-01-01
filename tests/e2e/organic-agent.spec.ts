import { expect, test } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";

let openPage: ReturnType<typeof buildComponentPage>;

test.describe.configure({ timeout: 45_000 });
test.beforeAll(() => {
  openPage = buildComponentPage("tests/fixtures/organic-agent-harness.tsx");
});

test("Working matches the stacked full Subagent Lab cards in both themes", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.emulateMedia({ reducedMotion: "reduce" });

  for (const dark of [false, true]) {
    await openPage(page, dark, "lab");
    for (const version of ["Current", "Next"]) {
      const card = page.getByRole("region", { name: `${version} desktop card` });
      const mark = card.getByRole("img", { name: "Lyra identity mark" });
      await expect(mark).toHaveAttribute("data-activity-state", "working");
      await expect(mark).toHaveCSS("width", "64px");
      await expect(mark.locator("[data-activity-layer=backdrop]")).toHaveCSS(
        "filter",
        "blur(5px) brightness(1.75) saturate(1.12)"
      );
    }
  }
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
    const png = await mark.screenshot({ scale: "css" });
    const contrast = await page.evaluate(
      async (src) => {
        const image = new Image();

        image.src = src;
        await image.decode();
        const canvas = document.createElement("canvas");

        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext("2d")!;

        ctx.drawImage(image, 0, 0);
        const mid = Math.floor(image.width / 2);
        const row = ctx.getImageData(0, mid, image.width, 1).data;

        return row[4 * Math.round(image.width * 0.05)]! - row[4 * mid]!;
      },
      "data:image/png;base64," + png.toString("base64")
    );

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
