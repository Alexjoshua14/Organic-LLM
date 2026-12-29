import { defineConfig } from "@playwright/test";
import { join } from "node:path";
import { tmpdir } from "node:os";

// One reference browser and one worker keep CPU contention out of the timings.
export default defineConfig({
  testDir: ".",
  testMatch: "arcadia-load.perf.ts",
  outputDir: join(process.env.ARCADIA_LOAD_DIR ?? tmpdir(), "organic-arcadia-load-results"),
  workers: 1,
  retries: 0,
  timeout: 180_000,
  reporter: "list",
  use: {
    browserName: "chromium",
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined },
    viewport: { width: 1512, height: 982 },
    reducedMotion: "reduce",
  },
});
