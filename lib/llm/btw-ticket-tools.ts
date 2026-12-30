import "server-only";

import type { TicketQuickViewResult } from "@/lib/chat/ergon-ticket-quick-view-types";

import { tool } from "ai";
import { z } from "zod";

import { FIND_TICKETS_TOOL, SHOW_TICKET_TOOL } from "@/lib/chat/btw-tickets";
import { normalizeErgonTicketId } from "@/lib/chat/ergon-ticket-id";
import { loadTicketQuickView } from "@/lib/chat/ergon-ticket-quick-view";
import { searchStageErgon } from "@/lib/jev-stage/ergon-read";
import { checkExternalFetchLimit } from "@/lib/rate-limit/external-fetch";
import { wrapUntrustedContent } from "@/lib/security/external-content/untrusted";

/** The panel scrolls, so it takes far more of a ticket than the pill's quick view. */
const PANEL_OVERVIEW_CHARS = 12_000;
/** What the model reads of it: enough to answer from, without filling a short side answer. */
const MODEL_OVERVIEW_CHARS = 4_000;

type BtwTicketDeps = {
  load?: typeof loadTicketQuickView;
  search?: typeof searchStageErgon;
  checkRateLimit?: typeof checkExternalFetchLimit;
};

const RATE_LIMITED = "Too many lookups right now. Wait a moment and try again.";

function ticketForModel(result: TicketQuickViewResult): string {
  if (!result.ok) return JSON.stringify({ opened: false, problem: result.message });
  const { overview, ...issue } = result.issue;
  const text = JSON.stringify({
    ...issue,
    overview: overview?.slice(0, MODEL_OVERVIEW_CHARS) ?? null,
    overviewCutShort: (overview?.length ?? 0) > MODEL_OVERVIEW_CHARS,
    pullRequests: result.pullRequests,
  });

  return `Opened beside the chat.\n${wrapUntrustedContent({ kind: "ticket", text })}`;
}

/**
 * Read-only ticket access for a `/btw` side thread. Always registered: whether Ergon is connected
 * is resolved when a tool runs, so a person without it is told how to connect, and a side question
 * that isn't about a ticket never reads the connection.
 */
export function createBtwTicketTools(
  {
    ownerId,
    canUseDeploymentGithub,
  }: { ownerId: string; canUseDeploymentGithub: () => Promise<boolean> },
  deps: BtwTicketDeps = {}
) {
  const { load = loadTicketQuickView, search = searchStageErgon } = deps;
  const checkRateLimit = deps.checkRateLimit ?? checkExternalFetchLimit;

  return {
    [SHOW_TICKET_TOOL]: tool({
      description:
        "Open one Ergon ticket beside the chat, where the person can read it, and get its contents. Read-only.",
      inputSchema: z.object({
        id: z.string().max(40).describe("Ticket id, e.g. COA-123"),
      }),
      execute: async ({ id }): Promise<TicketQuickViewResult> => {
        if (!(await checkRateLimit(ownerId)).success) {
          return { ok: false, code: "rate_limited", message: RATE_LIMITED };
        }

        return load(ownerId, normalizeErgonTicketId(id), {
          canUseDeploymentGithub,
          overviewChars: PANEL_OVERVIEW_CHARS,
        });
      },
      toModelOutput: ({ output }) => ({ type: "text", value: ticketForModel(output) }),
    }),
    [FIND_TICKETS_TOOL]: tool({
      description:
        "Search the person's Ergon tickets by keyword when they describe a ticket without its id. Returns up to 8 ids, titles and statuses. Read-only.",
      inputSchema: z.object({
        query: z.string().trim().min(1).max(120).describe("Keywords from the ticket"),
      }),
      execute: async ({ query }) => {
        if (!(await checkRateLimit(ownerId)).success) return { error: RATE_LIMITED };

        try {
          return await search(ownerId, query);
        } catch {
          return { error: "Ergon didn’t respond. Try again in a moment." };
        }
      },
      toModelOutput: ({ output }) => ({
        type: "text",
        value:
          "error" in output
            ? JSON.stringify(output)
            : wrapUntrustedContent({ kind: "ticket", text: JSON.stringify(output.issues) }),
      }),
    }),
  };
}
