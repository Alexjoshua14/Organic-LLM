import { existsSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

import { JEV_STAGE_PATH, strataHref } from "../../lib/strata/routes";

const storageState = ".private/agent-storage-state.json";

// Run explicitly against an already-running build with a lab account. Generation is intercepted.
test.skip(
  !process.env.PLAYWRIGHT_BASE_URL || !existsSync(storageState),
  "Set PLAYWRIGHT_BASE_URL and save the lab account session per docs/agent-test-account.md."
);
test.use({ storageState });

async function verifyNoteFocus(page: Page, scope: Page | Locator) {
  const note = scope.getByRole("textbox", { name: "Note text" });
  const title = scope.getByRole("textbox", { name: "Note title" });
  const originalDark = await page.locator("html").evaluate((el) => el.classList.contains("dark"));

  const styles = () =>
    note.evaluate((el) => {
      const style = getComputedStyle(el);

      return {
        fill: style.backgroundColor,
        image: style.backgroundImage,
        shadow: style.boxShadow,
        outline: style.outlineStyle,
      };
    });

  try {
    for (const dark of [false, true]) {
      await page.locator("html").evaluate((el, dark) => el.classList.toggle("dark", dark), dark);
      await title.focus();
      const resting = await styles();
      await page.keyboard.press("Tab");
      await expect(note).toBeFocused();
      const focused = await styles();

      expect(focused.fill).toBe(resting.fill);
      expect(focused.image).toBe("none");
      expect(resting.shadow).toBe("none");
      expect(focused.shadow).not.toBe("none");
      expect(focused.shadow).not.toContain("inset");
      if (!dark) {
        const lightShadow = await note.evaluate((el) => {
          const reference = document.createElement("span");
          reference.style.boxShadow = "var(--cl-lumen-shadow-hover)";
          el.after(reference);
          const shadow = getComputedStyle(reference).boxShadow;
          reference.remove();

          return shadow;
        });

        expect(focused.shadow).toBe(lightShadow);
      }
    }

    await page.emulateMedia({ forcedColors: "active" });
    expect((await styles()).outline).toBe("solid");
  } finally {
    await page.emulateMedia({ forcedColors: "none" });
    await page
      .locator("html")
      .evaluate((el, dark) => el.classList.toggle("dark", dark), originalDark);
  }
}

test("Stage hosts the same Strata page across views, refresh and standalone", async ({ page }) => {
  const title = `Tidal survey ${Date.now()}`;
  await page.goto(JEV_STAGE_PATH);
  const entry = page.getByRole("link", { name: "Strata", exact: true });
  await entry.focus();
  await page.keyboard.press("Enter");
  const workspace = page.getByRole("region", { name: "Strata workspace" });
  await expect(workspace).toBeFocused();
  await workspace.getByRole("textbox", { name: "Page title" }).fill(title);
  await workspace.getByRole("button", { name: "New page", exact: true }).click();
  await expect(workspace.getByRole("button", { name: `Rename page, ${title}` })).toBeVisible();

  await verifyNoteFocus(page, workspace);

  const id = new URL(page.url()).searchParams.get("strata")!;
  const note = "The sheltered pool measured 14 degrees.";
  await workspace.getByRole("textbox", { name: "Note text" }).fill(note);
  await page.route("**/api/prototypes/strata", async (route) => {
    const { sectionsSnapshot } = route.request().postDataJSON();
    await route.fulfill({
      json: {
        refinedText: "## Field observations\nThe sheltered pool was warmer.",
        refinedTitle: title,
        elaborated: "## Survey synthesis\nRepeat the survey at noon.",
        rawGenerationContext: {
          lastGeneratedRawText: sectionsSnapshot.raw_text,
          lastGeneratedAt: new Date().toISOString(),
          lastGenerationMode: "create",
        },
      },
    });
  });
  await workspace.getByRole("button", { name: "Compare" }).click();
  await workspace.getByRole("button", { name: "Generate", exact: true }).click();
  await expect(workspace.getByRole("heading", { name: "Field observations" })).toBeVisible();
  await expect(workspace.getByRole("button", { name: "Compare" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );

  await workspace.getByRole("button", { name: "Refined", exact: true }).click();
  await workspace.getByRole("button", { name: "Add sources" }).click();
  const editor = page.getByRole("dialog", { name: "Add sources" });
  await editor.getByRole("textbox", { name: "Note text" }).fill(`${note} Repeat the survey.`);
  await page.keyboard.press("Escape");
  await expect(workspace.getByRole("button", { name: "Refined", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(workspace.getByRole("button", { name: "Refresh draft" })).toBeVisible();

  await workspace.getByRole("link", { name: "Open standalone" }).click();
  await expect(page).toHaveURL(strataHref("standalone", id));
  await expect(page.getByRole("heading", { name: "Survey synthesis" })).toBeVisible();
  await page.getByRole("button", { name: "Sources", exact: true }).click();
  await verifyNoteFocus(page, page);
  await expect(page.getByRole("textbox", { name: "Note text" })).toHaveValue(
    `${note} Repeat the survey.`
  );
  await page.getByRole("textbox", { name: "Note text" }).fill("Survey repeated at noon.");
  await page.getByRole("link", { name: "Open in Stage" }).click();
  await expect(page).toHaveURL(strataHref("stage", id));
  await page.reload();
  await workspace.getByRole("button", { name: "Sources", exact: true }).click();
  await expect(workspace.getByRole("textbox", { name: "Note text" })).toHaveValue(
    "Survey repeated at noon."
  );
  await workspace.getByRole("link", { name: "Back to Stage" }).click();
  await expect(entry).toBeFocused();
  await expect(workspace).toHaveCount(0);
  await page.goBack();
  await expect(workspace.getByRole("button", { name: "Synthesis", exact: true })).toBeVisible();
});

test("an invalid Strata link leaves Stage navigation available", async ({ page }) => {
  await page.goto(strataHref("stage", "invalid-id"));
  const workspace = page.getByRole("region", { name: "Strata workspace" });

  await expect(workspace.getByRole("alert")).toHaveText("This Strata page is unavailable.");
  await workspace.getByRole("link", { name: "Browse Strata" }).click();
  await expect(workspace.getByRole("heading", { name: "Strata", exact: true })).toBeVisible();
  await workspace.getByRole("link", { name: /Back to Stage/ }).click();
  await expect(page.getByRole("link", { name: "Strata", exact: true })).toBeFocused();
});
