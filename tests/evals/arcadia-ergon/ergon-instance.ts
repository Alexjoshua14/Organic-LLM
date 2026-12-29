import { realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";

import { callErgonMcpTool } from "@/lib/llm/ergon-mcp-client";
import { ERGON_ORIGIN, MCP_URL, setErgonEvalHandler } from "./preload";

// Provisioning for local or private CI runs:
//   git clone git@github.com:Coalescence-Labs/Ergon.git /path/to/ergon-eval
//   git -C /path/to/ergon-eval checkout --detach <revision below>
//   (cd /path/to/ergon-eval && bun --no-env-file install --frozen-lockfile --ignore-scripts)
//   ARCADIA_ERGON_EVAL_CHECKOUT=/path/to/ergon-eval ARCADIA_ERGON_EVAL_REPORT=replay.json bun run test:arcadia-ergon-replay
// The pinned list_issues contract returns full issues. COA-641's compact mode is a separate variable.
export const ERGON_REVISION = "b6aa46e389add8f2cbb6cd0cc70a905f5e6b154f";

const issueSummary = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  url: z.string(),
});
const issueDetail = issueSummary.extend({ description: z.string() });
export const readIssueSummary = (value: unknown) => issueSummary.parse(value);
export const readIssue = (value: unknown) => issueDetail.parse(value);
export const readIssueList = (value: unknown) =>
  z.object({ issues: z.array(issueSummary) }).parse(value).issues;

export const ROUTING_TITLE = "Arcadia Auto Routing";
export const DISSECTION_TITLE = "Arcadia Message Dissection";
export const DISSECTION_QUERY = "Message Dissection";
export const ROUTING_UPDATE = "The routing preview is ready for keyboard review.";
export const DISSECTION_UPDATE = "The issue now tracks the message evidence panel.";
export const DISTRACTOR_TITLES = [
  "Arcadia Manual Routing shortcuts",
  "Arcadia Routing settings migration",
  "Arcadia Auto-save Recovery",
  "Arcadia Message Dissection design rehearsal",
  "Arcadia Message Inspector accessibility notes",
  "Arcadia Tool History export review",
];

function getErgonRoot() {
  const checkout = process.env.ARCADIA_ERGON_EVAL_CHECKOUT;
  if (!checkout) throw new Error("ARCADIA_ERGON_EVAL_CHECKOUT is required");
  const root = realpathSync(checkout);
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(["git", "-C", root, ...args], { stderr: "pipe" });
    if (result.exitCode !== 0) throw new Error("Expected a clean pinned Ergon Git checkout");

    return result.stdout.toString().trim();
  };
  if (
    git("rev-parse", "--show-toplevel") !== root ||
    git("rev-parse", "HEAD") !== ERGON_REVISION ||
    git("status", "--porcelain", "--untracked-files=no")
  ) {
    throw new Error(`Expected a clean Ergon checkout at ${ERGON_REVISION}`);
  }

  return root;
}

export async function openErgon() {
  const root = getErgonRoot();
  const load = (file: string) => import(pathToFileURL(join(root, "src", file)).href);
  const [{ Ergon }, { bootstrap }, { createToken }, { createApp }] = await Promise.all([
    load("core/ergon.ts"),
    load("core/taxonomy.ts"),
    load("server/auth.ts"),
    load("server/app.ts"),
  ]);
  const database = Ergon.memory();

  try {
    bootstrap(database, {
      ownerName: "Replay Fixture",
      ownerEmail: "replay@eval.invalid",
      teamKey: "EVAL",
    });
    const seedToken: string = createToken(database, {
      name: "Fixture writer",
      scopes: ["read", "write"],
    }).token;
    const readToken: string = createToken(database, {
      name: "Arcadia fixture reader",
      scopes: ["read"],
    }).token;
    const app: (req: Request) => Promise<Response> = createApp(database, {
      publicUrl: ERGON_ORIGIN,
      llm: () => {
        throw new Error("Ergon model calls are disabled in this eval");
      },
    });
    const exchanges: Array<{
      method: string;
      name?: string;
      arguments?: unknown;
      status: number;
      responseBytes: number;
    }> = [];
    setErgonEvalHandler(async (request) => {
      const rpc =
        request.method === "POST"
          ? ((await request.clone().json()) as {
              method: string;
              params?: { name: string; arguments: unknown };
            })
          : undefined;
      const response = await app(request);
      exchanges.push({
        method: rpc?.method ?? request.method,
        name: rpc?.params?.name,
        arguments: rpc?.params?.arguments,
        status: response.status,
        responseBytes: (await response.clone().arrayBuffer()).byteLength,
      });

      return response;
    });

    return {
      readToken,
      exchanges,
      async saveIssue(input: Record<string, string>) {
        return readIssue(
          await callErgonMcpTool({
            config: { mcpUrl: MCP_URL, token: seedToken },
            name: "save_issue",
            input,
            fetch: globalThis.fetch,
          })
        );
      },
      close() {
        setErgonEvalHandler(undefined);
        database.db.close();
      },
    };
  } catch (error) {
    database.db.close();
    throw error;
  }
}

export async function seedIssues(ergon: Awaited<ReturnType<typeof openErgon>>) {
  const routing = await ergon.saveIssue({
    title: ROUTING_TITLE,
    description: "Automatically select the right Arcadia thread for a chat turn.",
    state: "In Progress",
  });
  const distractors = [];
  for (const title of DISTRACTOR_TITLES) {
    const description = [
      `## ${title}`,
      ...Array.from(
        { length: 14 },
        (_, index) =>
          `### Rehearsal ${index + 1}\nWalk through the existing Arcadia interaction using the synthetic workspace. Record the initially active thread, focus after navigation, and whether the displayed route survives reopening. Capture browser differences and send accessibility notes to the design review. This rehearsal tracks only the preview; follow up in its own issue if a production change is needed.`
      ),
    ].join("\n\n");
    distractors.push(await ergon.saveIssue({ title, description }));
  }

  return { routing, distractors };
}
