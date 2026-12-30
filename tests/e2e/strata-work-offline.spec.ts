import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

test("the offline file runs the actual editors, saves and reopens without network access", async ({
  page,
}) => {
  const temp = mkdtempSync(join(tmpdir(), "organic-trial-test-"));
  const file = process.env.STRATA_WORK_OFFLINE_HTML || join(temp, "trial.html");
  const requests: string[] = [];
  const errors: Error[] = [];
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  page.on("pageerror", (e) => errors.push(e));
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const fill = (name: string, value: string) =>
    page.getByRole("textbox", { name, exact: true }).fill(value);
  try {
    if (!process.env.STRATA_WORK_OFFLINE_HTML)
      execFileSync("bun", ["--no-env-file", "tests/fixtures/strata-work-export.ts", file]);
    await page.goto(pathToFileURL(file).href);
    await expect(button("New local page")).toBeVisible({ timeout: 15000 });
    await fill("Page title", "A first look");
    await button("New local page").click();
    await button("Add sources").click();
    await button("Paste").click();
    await fill("Pasted text", "Aunt’s notes\nLeave the ginger in for five minutes.");
    await button("Add as source").click();
    await button("Work").click();
    await page.getByRole("button", { name: /Start a recipe/ }).click();
    await page.getByRole("checkbox", { name: /Link Aunt/ }).check();
    await fill("Recipe name", "Tea for one");
    await fill("Ingredient 1", "Ginger");
    await fill("Step 1", "Brew for 5 minutes.");
    await button("Keep version 1").click();
    await button("Cook this version").click();
    await button("Start timer").click();
    await fill("Notes for this cook", "Try less ginger");
    await page.getByRole("link", { name: "Strata", exact: true }).click();
    await page.getByRole("link", { name: /Resume cooking/ }).click();
    await page.reload();
    await expect(page.getByRole("timer")).toBeVisible();
    await expect(page.getByLabel("Notes for this cook")).toHaveValue("Try less ginger");
    await button("Pause").click();
    await button("Finish cooking").click();
    await button("Keep cook").click();
    await button("New").click();
    await page.getByRole("button", { name: /Play with color/ }).click();
    await button("Join centers").click();
    await expect(page.getByText(/One continuous color/)).toBeVisible();
    await button("Leave without saving").click();
    await page.getByRole("button", { name: /Write a note/ }).click();
    await fill("Note title", "Studio");
    await fill("Text", "Move the light toward the window.");
    await button("Keep version 2").click();
    await button("Save now").click();
    await expect(page.getByText("Saved on device")).toBeVisible();
    await page.reload();
    await expect(page.getByText("Move the light toward the window.")).toBeVisible();
    await expect(button("Ask Organic")).toHaveCount(0);
    expect(requests).toEqual([]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
    expect(errors.map((e) => e.message)).toEqual([]);
  }
});
