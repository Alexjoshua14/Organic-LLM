import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// The GitHub connect flow in real browsers: real cookies, redirects and cross-site rules, with a
// stand-in for github.com. No application server, account or real GitHub.
export default defineConfig({
  testDir: ".",
  testMatch: "github-connect.spec.ts",
  outputDir: join(tmpdir(), "organic-github-connect-results"),
  timeout: 20_000,
  workers: 1,
  reporter: "list",
  use: { headless: true, viewport: { width: 720, height: 800 }, screenshot: "only-on-failure" },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
