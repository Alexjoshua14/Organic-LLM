import type { Page } from "@playwright/test";

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const origin = "https://organic-components.test";
/** Sheets whose order matters: the editor's rules follow the compact row's, as in the app. */
const ORDERED_SHEETS = [
  "components/chat/core-input/compact.css",
  "components/chat/core-input/editor/composer-editor.css",
  "styles/CoreInputMorph.css",
];

/**
 * No app server or real account. The page uses the app's compiled CSS, every stylesheet its
 * components import, and the default Satoshi faces. `safeAreaTop` stands in for a phone's notch:
 * Playwright can't set `env(safe-area-inset-top)`, so the stylesheet gets the length instead.
 */
export function buildComponentPage(entry: string) {
  const directory = mkdtempSync(join(tmpdir(), "organic-components-"));
  const script = join(directory, "fixture.js");
  const sheet = join(directory, "app.css");
  const sheetList = join(directory, "sheets.json");

  try {
    execFileSync("bun", ["tests/fixtures/build-browser-fixture.ts", entry, script, sheetList]);
    const ordered = ORDERED_SHEETS.map((path) => resolve(path));
    const imported = (JSON.parse(readFileSync(sheetList, "utf8")) as string[]).filter(
      (path) => !ordered.includes(path)
    );

    execFileSync("bun", ["tests/fixtures/build-app-css.ts", sheet, ...ordered, ...imported]);
    const javascript = readFileSync(script, "utf8");
    const css = readFileSync(sheet, "utf8");
    const fonts = ["Light", "Regular", "Medium", "Bold"].map((name, i) => {
      const data = readFileSync(`public/fonts/Satoshi-${name}.woff2`, "base64");

      return `@font-face{font-family:Satoshi;font-weight:${[300, 400, 500, 700][i]};src:url(data:font/woff2;base64,${data}) format("woff2")}`;
    });

    return async (page: Page, dark: boolean, params: string, safeAreaTop = 0) => {
      const errors: Error[] = [];

      page.on("pageerror", (error) => errors.push(error));
      const html = `<!doctype html><html class="${dark ? "dark" : ""}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>${safeAreaTop ? css.replace(/env\(safe-area-inset-top(,\s*0(px)?)?\)/g, `${safeAreaTop}px`) : css}</style>
<style>${fonts.join("\n")}body{--font-satoshi:Satoshi}</style>
</head><body class="bg-background font-theme-satoshi text-foreground antialiased"><div id="root"></div>
<script type="module" src="/fixture.js"></script></body></html>`;

      await page.route("**/*", (route) => {
        const url = new URL(route.request().url());

        if (url.origin === origin && url.pathname === "/fixture.js")
          return route.fulfill({ contentType: "text/javascript", body: javascript });
        if (url.origin === origin && url.pathname === "/" && route.request().isNavigationRequest())
          return route.fulfill({ contentType: "text/html", body: html });

        return route.fulfill({ status: 204, body: "" });
      });
      await page.goto(`${origin}/?${params}`);
      await page.evaluate(async () => {
        await document.fonts.load("1em Satoshi");
        await document.fonts.ready;
      });
      if (errors.length > 0) throw errors[0];
      await page.locator("#root > *").first().waitFor({ state: "attached", timeout: 5000 });
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
