import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// The Strata note in real engines: typing, formatting, focus and layout. No server or account.
export default defineConfig({
  testDir: ".",
  testMatch: "strata-markdown-note.spec.ts",
  outputDir: join(tmpdir(), "organic-strata-note-results"),
  timeout: 120_000,
  workers: 1,
  reporter: "list",
  use: {
    headless: true,
    viewport: { width: 1024, height: 800 },
  },
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        launchOptions: {
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
        },
      },
    },
    {
      name: "webkit",
      use: {
        browserName: "webkit",
        launchOptions: {
          executablePath: process.env.PLAYWRIGHT_WEBKIT_EXECUTABLE_PATH || undefined,
        },
      },
    },
  ],
});
