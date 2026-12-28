import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Compact CoreInput in real engines: reflow stability, button geometry, tap-to-focus. No server or account.
export default defineConfig({
  testDir: ".",
  testMatch: [
    "composer-reflow.spec.ts",
    "core-input-selector-latency.spec.ts",
    "core-input-capture.spec.ts",
    "arcadia-shell.spec.ts",
    "voice-bars.spec.ts",
    "voice-bars-capture.spec.ts",
    "submit-key-recorder.spec.ts",
    "platform-explorer.spec.ts",
    "core-input-lab.spec.ts",
  ],
  outputDir: join(tmpdir(), "organic-composer-reflow-results"),
  timeout: 120_000,
  workers: 1,
  reporter: "list",
  use: {
    headless: true,
    viewport: { width: 1512, height: 800 },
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
