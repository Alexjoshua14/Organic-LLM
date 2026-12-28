import { memoryHarness } from "@/tests/helpers/github-memory-harness";
import { githubStoreContract } from "@/tests/helpers/github-store-contract";

const harness = memoryHarness();

githubStoreContract("in memory", () => harness);
