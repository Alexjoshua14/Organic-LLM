import { expect, test } from "bun:test";

import { databaseHarness } from "./harness";

import { ALICE } from "@/tests/helpers/github-app-fakes";
import { githubStoreContract } from "@/tests/helpers/github-store-contract";

githubStoreContract("Postgres through PostgREST", () => databaseHarness);

test("a signed-in user's own database role can't read or call any of it", async () => {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const headers = {
    Authorization: `Bearer ${process.env.GITHUB_TEST_USER_JWT}`,
    "Content-Type": "application/json",
  };

  for (const table of ["github_connections", "github_installation_links", "github_connection_guards"]) {
    expect((await fetch(`${base}/${table}?select=owner_id`, { headers })).status).toBe(403);
  }
  const res = await fetch(`${base}/rpc/github_disconnect_all`, {
    method: "POST",
    headers,
    body: JSON.stringify({ p_owner: ALICE }),
  });

  expect(res.status).toBe(403);
});
