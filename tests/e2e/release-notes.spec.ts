import { expect, test } from "@playwright/test";

import { buildComponentPage } from "../fixtures/component-browser";

let render: ReturnType<typeof buildComponentPage>;

test.beforeAll(() => {
  render = buildComponentPage("tests/fixtures/release-notes-harness.tsx");
});

test("release notes identify the running revision and clear the result when switching modes", async ({ page }) => {
  await render(page, false, "");
  await expect(page.getByText(/You are on v1.2.0 · aaaaaaaa/)).toBeVisible();
  await expect(page.getByText("Find saved chats")).toBeVisible();
  await page.getByRole("button", { name: "Compare" }).click();
  await expect(page.getByText("Find saved chats")).toHaveCount(0);
  await page.getByRole("button", { name: "Show changes" }).click();
  await expect(page.getByText("Find saved chats")).toBeVisible();
});

for (const scenario of ["stale", "redeployed", "unavailable"]) {
  test(`release notes hide unverifiable copy on ${scenario}`, async ({ page }) => {
    await render(page, true, scenario);
    await expect(page.getByRole("status")).toContainText("Release notes are unavailable");
    await expect(page.getByText("Find saved chats")).toHaveCount(0);
  });
}
