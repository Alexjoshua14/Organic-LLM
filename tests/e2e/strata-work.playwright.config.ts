import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: ["strata-work.spec.ts", "strata-work-offline.spec.ts"],
  outputDir: join(tmpdir(), "organic-strata-work-results"),
  timeout: 120_000,
  workers: 1,
  reporter: "list",
  use: { headless: true, actionTimeout: 12000, viewport: { width: 1366, height: 940 } },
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
