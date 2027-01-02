import type { GithubStoreHarness } from "@/tests/helpers/github-store-contract";

import { githubConnectionStore, sealGithubConnection } from "@/lib/connectors/github-connection-store";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";
import { ALICE, BOB } from "@/tests/helpers/github-app-fakes";

const TABLES = ["github_installation_links", "github_connections", "github_connection_guards"];

/** The production store over the test database. */
export const databaseHarness: GithubStoreHarness = {
  store: githubConnectionStore,
  async reset() {
    for (const table of TABLES) {
      const { error } = await supabaseAdmin.from(table).delete().in("owner_id", [ALICE, BOB]);

      if (error) throw new Error(`Could not reset ${table}: ${error.message}`);
    }
    await supabaseAdmin.from("github_account_revocations").delete().gt("github_user_id", 0);
  },
  async putLegacy(owner) {
    const { error } = await supabaseAdmin.from("github_connections").insert({
      owner_id: owner,
      ciphertext: sealGithubConnection(owner, {
        token: "github_pat_" + "x".repeat(46),
        repos: ["acme/book"],
        login: "reader",
        verifiedAt: "2026-10-01T00:00:00.000Z",
      }),
    });

    if (error) throw new Error(error.message);
  },
};
