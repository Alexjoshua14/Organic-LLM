import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineConfig } from "@playwright/test";

import componentConfig from "./composer-resize.playwright.config";

// Keep the same engines, viewport and single worker. Stage has its own CI step and artifacts.
export default defineConfig({
  ...componentConfig,
  testMatch: ["jev-stage-strata.spec.ts", "organic-agent.spec.ts"],
  outputDir: join(tmpdir(), "organic-jev-stage-results"),
});
