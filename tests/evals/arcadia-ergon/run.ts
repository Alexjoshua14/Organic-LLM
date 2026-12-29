#!/usr/bin/env -S bun --no-env-file
import { resolve } from "node:path";

// CI checks out the private Ergon repo separately with read access and installs its lockfile.
// Run with ARCADIA_ERGON_EVAL_CHECKOUT pointing to that checkout. The fixture validates the pin.
const checkout = process.env.ARCADIA_ERGON_EVAL_CHECKOUT?.trim();
const reportPath = process.env.ARCADIA_ERGON_EVAL_REPORT?.trim();

if (!checkout) {
  console.error(
    "Set ARCADIA_ERGON_EVAL_CHECKOUT to the pinned Ergon checkout described in ergon-instance.ts."
  );
  process.exit(2);
}

const child = Bun.spawn(
  [
    process.execPath,
    "test",
    "--no-env-file",
    "--preload",
    "./tests/evals/arcadia-ergon/preload.ts",
    "./tests/evals/arcadia-ergon/replay.test.ts",
  ],
  {
    cwd: resolve(import.meta.dir, "../../.."),
    // The eval inherits no application URLs, service credentials, or model keys.
    env: {
      PATH: process.env.PATH,
      ARCADIA_ERGON_EVAL_CHECKOUT: resolve(checkout),
      ...(reportPath ? { ARCADIA_ERGON_EVAL_REPORT: resolve(reportPath) } : {}),
      SUPABASE_URL: "https://arcadia-eval.invalid",
      NEXT_PUBLIC_SUPABASE_URL: "https://arcadia-eval.invalid",
      SUPABASE_SERVICE_ROLE_KEY: "arcadia-eval-service-role",
      ORGANIC_LLM_ROOT_SECRET: "arcadia-eval-root-secret",
      EXA_API_KEY: "arcadia-eval-exa-key",
    },
    stdio: ["ignore", "inherit", "inherit"],
  }
);

const code = await child.exited;
process.exit(child.signalCode ? 1 : code);
