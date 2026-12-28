import { expect, test } from "bun:test";

import { fetchExternalContentText } from "@/lib/security/external-content/fetch-external-content";

// Run before external-content-sources.test.ts by external-content-sources-order.test.ts.
// Nothing after this file may reach the network, even if a mock is bypassed.
globalThis.fetch = (async () => {
  throw new Error("Network access is blocked in this run");
}) as unknown as typeof fetch;

test("the real fetch module is loaded first", () => {
  expect(fetchExternalContentText).toBeFunction();
});
