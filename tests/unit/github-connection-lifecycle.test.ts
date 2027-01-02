import { afterAll, beforeAll } from "bun:test";

import { githubLifecycleSuite } from "@/tests/helpers/github-lifecycle-suite";
import { memoryHarness } from "@/tests/helpers/github-memory-harness";

const harness = memoryHarness();
let secret: string | undefined;

beforeAll(() => {
  secret = process.env.ORGANIC_LLM_ROOT_SECRET;
  process.env.ORGANIC_LLM_ROOT_SECRET = "test-root-secret";
});
afterAll(() => {
  if (secret === undefined) delete process.env.ORGANIC_LLM_ROOT_SECRET;
  else process.env.ORGANIC_LLM_ROOT_SECRET = secret;
});

githubLifecycleSuite("in memory", () => harness);
