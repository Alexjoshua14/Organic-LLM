import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { loadTicketQuickView } from "@/lib/chat/ergon-ticket-quick-view";
import {
  ERGON_TEST_OWNER,
  installConnectedErgon,
  recordingErgonCalls,
  uninstallConnectedErgon,
} from "../helpers/ergon-connected";

beforeEach(async () => {
  await installConnectedErgon({ scopes: ["read"] });
});
afterEach(uninstallConnectedErgon);

describe("loadTicketQuickView", () => {
  test("rejects invalid ids without calling Ergon", async () => {
    const { callTool, calls } = recordingErgonCalls();
    const result = await loadTicketQuickView(ERGON_TEST_OWNER, "not-valid", { callTool });

    expect(calls).toHaveLength(0);
    expect(result).toMatchObject({ ok: false, code: "invalid" });
  });

  test("reports disconnected when the user has no Ergon config", async () => {
    uninstallConnectedErgon();
    const result = await loadTicketQuickView(ERGON_TEST_OWNER, "COA-926", {
      loadConnection: async () => null,
    });

    expect(result).toMatchObject({ ok: false, code: "disconnected" });
  });

  test("returns a sanitized issue and unverified PR when GitHub is unavailable", async () => {
    const { callTool, calls } = recordingErgonCalls(() => ({
      id: "COA-926",
      title: "Ticket pills",
      status: "In Progress",
      description:
        "Ship pills. PR: https://github.com/Alexjoshua14/Organic-LLM/pull/99 <script>x</script>",
      project: { name: "Organic" },
      assignee: { name: "Alex" },
      labels: ["ui"],
      url: "/issue/COA-926",
    }));

    const result = await loadTicketQuickView(ERGON_TEST_OWNER, "COA-926", {
      callTool,
      loadGithubSettings: () => ({
        enabled: false,
        code: "not_configured",
        error: "not configured",
      }),
    });

    expect(calls[0]).toMatchObject({
      name: "get_issue",
      input: { id: "COA-926", includeComments: true },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.issue).toMatchObject({
      id: "COA-926",
      title: "Ticket pills",
      status: "In Progress",
      project: "Organic",
      assignee: "Alex",
      openUrl: "https://ergon.example.com/issue/COA-926",
    });
    expect(result.issue.overview).toContain("Ship pills");
    expect(result.issue.overview).not.toContain("<script>");
    expect(JSON.stringify(result)).not.toContain("oauth_access");
    expect(result.pullRequests).toEqual([
      {
        owner: "Alexjoshua14",
        repo: "Organic-LLM",
        number: 99,
        url: "https://github.com/Alexjoshua14/Organic-LLM/pull/99",
        verified: false,
      },
    ]);
  });

  const privatePullIssue = () =>
    recordingErgonCalls(() => ({
      id: "COA-2",
      title: "Private PR",
      description: "https://github.com/Alexjoshua14/Private-Repo/pull/3",
      url: "/issue/COA-2",
    }));
  const deploymentGithub = (fetched: Array<string | null>) => ({
    loadGithubSettings: () => ({
      enabled: true as const,
      token: "deployment-token",
      allowAny: true,
      repos: new Set<string>(),
    }),
    checkRateLimit: async () => ({ success: true, remaining: 9 }),
    createGithubClient: ({ token }: { token: string | null }) => {
      fetched.push(token);

      return {
        pull: async () => ({
          number: 3,
          title: "Secret private title",
          state: "open",
          draft: false,
          author: "alex",
          url: "https://github.com/Alexjoshua14/Private-Repo/pull/3",
          updatedAt: null,
          body: "",
        }),
      } as never;
    },
  });

  for (const [label, access] of [
    ["omitted", undefined],
    ["denied", async () => false],
    ["failing", async () => Promise.reject(new Error("profile service down"))],
  ] as const) {
    test(`never fetches a private PR with the deployment token for a non-admin (${label})`, async () => {
      const { callTool } = privatePullIssue();
      const fetched: Array<string | null> = [];
      const result = await loadTicketQuickView(ERGON_TEST_OWNER, "COA-2", {
        callTool,
        ...deploymentGithub(fetched),
        ...(access ? { canUseDeploymentGithub: access } : {}),
      });

      expect(fetched).toEqual([]);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.pullRequests).toEqual([
        {
          owner: "Alexjoshua14",
          repo: "Private-Repo",
          number: 3,
          url: "https://github.com/Alexjoshua14/Private-Repo/pull/3",
          verified: false,
        },
      ]);
      expect(JSON.stringify(result)).not.toContain("Secret private title");
    });
  }

  test("an admin reads the PR with the deployment token", async () => {
    const { callTool } = privatePullIssue();
    const fetched: Array<string | null> = [];
    const result = await loadTicketQuickView(ERGON_TEST_OWNER, "COA-2", {
      callTool,
      ...deploymentGithub(fetched),
      canUseDeploymentGithub: async () => true,
    });

    expect(fetched).toEqual(["deployment-token"]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pullRequests[0]).toMatchObject({ verified: true, title: "Secret private title" });
  });

  test("marks allowlisted PR metadata as verified", async () => {
    const { callTool } = recordingErgonCalls(() => ({
      id: "COA-1",
      title: "Verified PR",
      description: "https://github.com/Alexjoshua14/Organic-LLM/pull/7",
      url: "/issue/COA-1",
    }));

    const result = await loadTicketQuickView(ERGON_TEST_OWNER, "COA-1", {
      callTool,
      canUseDeploymentGithub: async () => true,
      loadGithubSettings: () => ({
        enabled: true,
        token: null,
        allowAny: false,
        repos: new Set(["alexjoshua14/organic-llm"]),
      }),
      checkRateLimit: async () => ({ success: true, remaining: 9 }),
      createGithubClient: () =>
        ({
          pull: async () => ({
            number: 7,
            title: "Ship it",
            state: "open",
            draft: false,
            author: "alex",
            url: "https://github.com/Alexjoshua14/Organic-LLM/pull/7",
            updatedAt: null,
            body: "",
          }),
        }) as never,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pullRequests[0]).toMatchObject({
      number: 7,
      verified: true,
      title: "Ship it",
      state: "open",
      draft: false,
    });
  });
});
