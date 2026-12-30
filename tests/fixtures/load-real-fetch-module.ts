import { expect, test } from "bun:test";

// Run by path from external-content-sources-order.test.ts, in a child process. It has no .test name,
// so `bun test` never discovers it. Keep this a plain static import with no mock.module call in the
// file: either change stops it reproducing the bug.
import { fetchExternalContent } from "@/lib/security/external-content/fetch-external-content";

test("the real fetch module is loaded and offline", async () => {
  const url = "https://example.com/article";

  expect(await fetchExternalContent({ url, options: { mode: "direct" } })).toEqual({
    ok: false,
    code: "dns_blocked",
    reason: "Resolved address is not allowed",
  });
});
