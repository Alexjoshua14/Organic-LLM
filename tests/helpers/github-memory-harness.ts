import type { GithubStoreHarness } from "@/tests/helpers/github-store-contract";

import { memoryStore } from "@/tests/helpers/github-app-fakes";

export function memoryHarness(): GithubStoreHarness {
  const store = memoryStore();

  return {
    store,
    async reset() {
      // The suites hold on to `store`, so it is refilled rather than replaced.
      Object.assign(store, memoryStore());
    },
    async putLegacy(owner) {
      store.putLegacy(owner, {
        token: "github_pat_" + "x".repeat(46),
        repos: ["acme/book"],
        login: "reader",
        verifiedAt: "2026-10-01T00:00:00.000Z",
      });
    },
  };
}
