import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Dissection under the shell's fixed controls, in real engines. No server or account.
export default defineConfig({
  testDir: ".",
  testMatch: "dissection.spec.ts",
  outputDir: join(tmpdir(), "organic-dissection-results"),
  timeout: 60_000,
  workers: 1,
  reporter: "list",
  use: {
    headless: true,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    // Places the card without the spring, which can diverge on a slow software renderer.
    contextOptions: { reducedMotion: "reduce" },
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
