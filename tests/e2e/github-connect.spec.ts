import type { BrowserContext, Page } from "@playwright/test";

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { expect, test } from "@playwright/test";

/**
 * Real browser, real handlers, stand-in github.com: what unit tests can't show, which is whether
 * the browser keeps, sends and withholds the sign-in cookie, and whether another site or another
 * person in the same browser can use the flow.
 */
const API = "/api/profile/connectors/github/";
/** Set to save the card's states for the PR. */
const SHOTS = process.env.GITHUB_CONNECT_SHOTS;
let base: string;
let server: ChildProcess;
let directory: string;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  directory = mkdtempSync(join(tmpdir(), "organic-github-connect-"));
  const [script, sheet, sheets] = ["card.js", "app.css", "sheets.json"].map((name) => join(directory, name));

  execFileSync("bun", ["tests/fixtures/build-browser-fixture.ts", "tests/fixtures/github-connect/card.tsx", script, sheets]);
  execFileSync("bun", ["tests/fixtures/build-app-css.ts", sheet]);
  server = spawn(
    "bun",
    ["--no-env-file", "--conditions", "react-server", "tests/fixtures/github-connect/server.ts", resolve(script), resolve(sheet)],
    { env: { ...process.env, NODE_ENV: "test", ORGANIC_LLM_ROOT_SECRET: "synthetic-root-secret", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9", SUPABASE_SERVICE_ROLE_KEY: "synthetic" }, stdio: ["ignore", "pipe", "inherit"] }
  );
  const port = await new Promise<string>((done, fail) => {
    server.stdout!.once("data", (data) => done(String(data).trim()));
    server.once("exit", (code) => fail(new Error(`fixture server exited with ${code}`)));
  });

  base = `http://localhost:${port}`;
});
test.afterAll(() => {
  server?.kill();
  if (directory) rmSync(directory, { recursive: true, force: true });
});

/** Who the person is on GitHub, chosen on GitHub's own page. */
let githubUser = 7;
let authorizeUrls: URL[] = [];

test.beforeEach(async ({ context, request }) => {
  await request.get(`${base}/test/reset`);
  githubUser = 7;
  authorizeUrls = [];
  // github.com, as a page on another site: only a click there returns to Organic.
  await context.route("https://github.com/**", async (route) => {
    const url = new URL(route.request().url());

    if (url.pathname !== "/login/oauth/authorize") return route.fulfill({ contentType: "text/html", body: "GitHub" });
    authorizeUrls.push(url);
    const code = await (await request.get(`${base}/test/code?user=${githubUser}`)).text();
    const back = new URL(url.searchParams.get("redirect_uri")!);

    back.searchParams.set("code", code);
    back.searchParams.set("state", url.searchParams.get("state")!);
    const denied = new URL(url.searchParams.get("redirect_uri")!);

    denied.searchParams.set("error", "access_denied");

    return route.fulfill({
      contentType: "text/html",
      body: `<a href="${back.href.replaceAll("&", "&amp;")}">Authorize</a> <a href="${denied.href}">Cancel</a>`,
    });
  });
});

const signInAs = (context: BrowserContext, person: "alice" | "bob") =>
  context.addCookies([{ name: "person", value: person, url: base }]);
const openSettings = (page: Page, query = "") => page.goto(`${base}/settings${query}`);
const state = async (page: Page) => (await page.request.get(`${base}/test/state`)).json();

async function connect(page: Page) {
  await page.getByRole("button", { name: "Connect GitHub" }).click();
  await page.getByRole("link", { name: "Authorize" }).click();
  await expect(page.getByRole("status")).toContainText("GitHub connected.");
}

test("one click connects, using only the keyboard, and leaves no result in the address", async ({ page, context, browserName }) => {
  await signInAs(context, "alice");
  await openSettings(page);
  const button = page.getByRole("button", { name: "Connect GitHub" });

  await expect(button).toBeVisible();
  // Safari's engine skips buttons on Tab by default.
  if (browserName === "chromium") await page.keyboard.press("Tab");
  else await button.focus();
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Authorize" }).click();
  await expect(page.getByRole("status")).toContainText("GitHub connected.");
  await expect(page.getByText("@octo-dev · +1 org · 3 repos")).toBeVisible();
  expect(page.url()).not.toContain("github=");
  // First time: GitHub must ask which account, since another person's may be signed in there.
  expect(authorizeUrls[0].searchParams.get("prompt")).toBe("select_account");
  // The sign-in cookie is used once, and page scripts never see it.
  expect((await context.cookies(`${base}${API}callback`)).map((cookie) => cookie.name)).toEqual(["person"]);
});

test("the sign-in cookie is hidden from page scripts and sent only to the connector", async ({ page, context }) => {
  await signInAs(context, "alice");
  await openSettings(page);
  await page.getByRole("button", { name: "Connect GitHub" }).click();
  await page.getByRole("link", { name: "Authorize" }).waitFor();
  const cookie = (await context.cookies(`${base}${API}callback`)).find((entry) => entry.name === "github_app_connect");

  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/api/profile/connectors/github" });
  expect(cookie!.value).not.toContain(authorizeUrls[0].searchParams.get("state")!);
  await openSettings(page);
  expect(await page.evaluate(() => document.cookie)).not.toContain("github_app_connect");
});

test("cancelling on GitHub changes nothing", async ({ page, context }) => {
  await signInAs(context, "alice");
  await openSettings(page);
  await page.getByRole("button", { name: "Connect GitHub" }).click();
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(page.getByRole("status")).toContainText("Cancelled on GitHub");
  await expect(page.getByRole("button", { name: "Connect GitHub" })).toBeEnabled();
});

test("another person signing in to Organic mid-flow gets nothing from the first person's sign-in", async ({ page, context }) => {
  await signInAs(context, "alice");
  await openSettings(page);
  await page.getByRole("button", { name: "Connect GitHub" }).click();
  await page.getByRole("link", { name: "Authorize" }).waitFor();
  await signInAs(context, "bob");
  await page.getByRole("link", { name: "Authorize" }).click();
  await expect(page.getByRole("alert")).toContainText("Couldn’t connect GitHub");
  expect(await state(page)).toMatchObject({ alice: [], bob: [], live: { 7: 0 } });
});

test("two people taking turns in one browser see only their own accounts", async ({ page, context }) => {
  await signInAs(context, "alice");
  await openSettings(page);
  await connect(page);
  await signInAs(context, "bob");
  await openSettings(page);
  await expect(page.getByRole("button", { name: "Connect GitHub" })).toBeVisible();
  await expect(page.getByText("octo-dev")).toHaveCount(0);
  githubUser = 8;
  await connect(page);
  await expect(page.getByText("@second-dev · 1 repo")).toBeVisible();
  // Bob was asked which GitHub account to use, not handed Alice's.
  expect(authorizeUrls[1].searchParams.get("prompt")).toBe("select_account");
  await signInAs(context, "alice");
  await openSettings(page);
  await expect(page.getByText("@octo-dev · +1 org · 3 repos")).toBeVisible();
  await expect(page.getByText("second-dev")).toHaveCount(0);
});

test("another site can't connect, reconnect or disconnect on someone's behalf", async ({ page, context }) => {
  await signInAs(context, "alice");
  await openSettings(page);
  await connect(page);
  await page.getByRole("button", { name: "Show GitHub details" }).click();
  await page.getByRole("button", { name: "Disconnect @acme-labs" }).click();
  await expect(page.getByRole("status")).toContainText("Disconnected.");
  const before = await state(page);

  expect(before.alice).toEqual([["octo-dev", "active"], ["acme-labs", "unlinked"]]);
  await context.route("https://elsewhere.test/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<a href="${base}${API}callback?setup_action=install&installation_id=22">setup link</a>
<a href="${base}${API}callback?code=code-1&state=${"x".repeat(43)}">code link</a>
<a href="${base}${API}connect">connect link</a>
<form method="post" enctype="text/plain" action="${base}${API}connect"><input name='{"intent":"relink","installationId":22,"x":"' value='"}'><button>relink form</button></form>
<form method="post" enctype="text/plain" action="${base}${API}disconnect"><input name='{"x":"' value='"}'><button>disconnect form</button></form>`,
    })
  );
  for (const name of ["setup link", "code link", "connect link"]) {
    await page.goto("https://elsewhere.test/");
    await page.getByRole("link", { name }).click();
    await page.waitForURL(`${base}/**`);
  }
  for (const name of ["relink form", "disconnect form"]) {
    await page.goto("https://elsewhere.test/");
    const answered = page.waitForResponse((res) => res.url().startsWith(base) && res.request().method() === "POST");

    await page.getByRole("button", { name }).click();
    expect([401, 403]).toContain((await answered).status());
  }
  await openSettings(page);
  await expect(page.getByText("@octo-dev · 2 repos")).toBeVisible();
  expect((await state(page)).alice).toEqual(before.alice);
});

test("disconnecting one account lasts through a new sign-in until its own Reconnect", async ({ page, context }) => {
  await signInAs(context, "alice");
  await openSettings(page);
  await connect(page);
  await page.getByRole("button", { name: "Show GitHub details" }).click();
  await page.getByRole("button", { name: "Disconnect @acme-labs" }).click();
  await expect(page.getByText("Disconnected in Organic")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Show GitHub details" }).click();
  await expect(page.getByText("Disconnected in Organic")).toBeVisible();
  await page.getByRole("button", { name: "Reconnect @acme-labs" }).click();
  await expect(page.getByText("@octo-dev · +1 org · 3 repos")).toBeVisible();
});

test("Disconnect all in one tab voids a sign-in left open in another", async ({ page, context }) => {
  await signInAs(context, "alice");
  await openSettings(page);
  await connect(page);
  const other = await context.newPage();

  await openSettings(other);
  await other.getByRole("button", { name: "Show GitHub details" }).click();
  // The first tab goes back to GitHub to sign in again.
  const url = await page.evaluate(async (path) => {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });

    return ((await res.json()) as { url: string }).url;
  }, `${API}connect`);

  await page.goto(url);
  await other.getByRole("button", { name: "Disconnect all" }).click();
  await expect(other.getByRole("status")).toContainText("Disconnected and revoked on GitHub");
  await page.getByRole("link", { name: "Authorize" }).click();
  await expect(page.getByRole("status")).toContainText("You disconnected GitHub while signing in");
  expect(await state(page)).toMatchObject({ alice: [], live: { 7: 0 } });
});

test("when GitHub doesn't confirm the revoke, the card says so and links to the right page", async ({ page, context }) => {
  await signInAs(context, "alice");
  await openSettings(page);
  await connect(page);
  await page.getByRole("button", { name: "Show GitHub details" }).click();
  await page.request.get(`${base}/test/fail-revoke`);
  await page.getByRole("button", { name: "Disconnect all" }).click();
  await expect(page.getByRole("status")).toContainText("GitHub didn’t confirm it");
  await expect(page.getByRole("link", { name: "authorized apps" })).toHaveAttribute(
    "href",
    "https://github.com/settings/apps/authorizations"
  );
});

test("the card fits a phone, and its states can be captured for review", async ({ page, context }) => {
  await signInAs(context, "alice");
  for (const [theme, width] of [["light", 720], ["dark", 720], ["light", 375]] as const) {
    const shot = async (name: string) => {
      // Nothing may spill sideways.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (SHOTS) await page.locator("main").screenshot({ path: join(SHOTS, `${name}-${theme}-${width}.png`), animations: "disabled" });
    };

    await page.request.get(`${base}/test/reset`);
    await page.setViewportSize({ width, height: 800 });
    await openSettings(page, theme === "dark" ? "?dark" : "");
    await expect(page.getByRole("button", { name: "Connect GitHub" })).toBeVisible();
    await shot("not-connected");
    await connect(page);
    await openSettings(page, theme === "dark" ? "?dark" : "");
    await page.getByRole("button", { name: "Show GitHub details" }).click();
    await page.getByRole("button", { name: "Disconnect @acme-labs" }).click();
    await expect(page.getByRole("button", { name: "Reconnect @acme-labs" })).toBeEnabled();
    // The app's base paragraph size must not win over the card's.
    const sizes = await page.locator("main p").evaluateAll((all) => [...new Set(all.map((p) => getComputedStyle(p).fontSize))]);

    expect(sizes).toHaveLength(1);
    await shot("one-disconnected");
    await page.getByRole("button", { name: "Disconnect all" }).click();
    await expect(page.getByRole("status")).toContainText("revoked on GitHub");
    await shot("disconnected-all");
  }
});
