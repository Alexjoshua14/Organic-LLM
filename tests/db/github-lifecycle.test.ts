import { databaseHarness } from "./harness";

import { githubLifecycleSuite } from "@/tests/helpers/github-lifecycle-suite";

githubLifecycleSuite("Postgres through PostgREST", () => databaseHarness);
