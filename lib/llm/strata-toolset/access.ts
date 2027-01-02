import type { UIMessage } from "ai";
import type { StrataDeps } from "./deps";

import { z } from "zod";

import { getLastUserMessageText } from "@/lib/arcadia/help-response";
import {
  isStrataPreviewReadOnly,
  STRATA_PREVIEW_READ_ONLY_MESSAGE,
} from "@/lib/strata/preview-read-only";
import { confirmWrite } from "@/lib/llm/write-receipts";

export type StrataAccess =
  | { kind: "read" }
  | { kind: "assignment"; access: "read" | "write" }
  | { kind: "chat"; userText: string };

/** Only the original user turn can convey approval. Never inspect tool results or augmented text. */
export function strataAccess(message: UIMessage, subagent: boolean): StrataAccess {
  if (message.role !== "user" || subagent) return { kind: "read" };

  return { kind: "chat", userText: getLastUserMessageText(message) };
}

export function pageUrl(pageId: string) {
  return `/sandbox/prototypes/strata/${pageId}`;
}

export const NOT_FOUND = "Strata page not found.";

export async function ownedPage(deps: StrataDeps, ownerId: string, pageId: string) {
  if (!ownerId) return null;
  const doc = await deps.get(pageId);

  if (doc?.page.owner_id !== ownerId || doc.page.id !== pageId) return null;
  if (!Number.isSafeInteger(doc.page.revision)) throw new Error("Missing Strata revision");

  return doc;
}

/** This command runs before generation. There is deliberately no model tool for setting grants. */
export async function permissionCommand(access: StrataAccess, ownerId: string, deps: StrataDeps) {
  if (access.kind !== "chat") return null;
  const command = /^\/strata[ \t]+(allow|revoke)[ \t]+([^\r\n]+)$/i.exec(access.userText.trim());

  if (!command) return null;
  if (!ownerId) return { text: NOT_FOUND };
  const allowed = command[1]!.toLowerCase() === "allow";

  if (allowed && isStrataPreviewReadOnly()) return { text: STRATA_PREVIEW_READ_ONLY_MESSAGE };
  const target = command[2]!.trim();
  let pageId = target;

  try {
    if (!z.uuid().safeParse(target).success) {
      const matches = (await deps.list(ownerId)).filter(
        (p) => p.owner_id === ownerId && p.title.toLowerCase() === target.toLowerCase()
      );

      if (matches.length > 1) return { text: "Several pages share that name. Use the page ID." };
      if (!matches[0]) return { text: NOT_FOUND };
      pageId = matches[0].id;
    }
    const doc = await ownedPage(deps, ownerId, pageId);

    if (!doc) return { text: NOT_FOUND };
    await deps.setPermission(ownerId, pageId, allowed);
    const receipt = await confirmWrite({
      store: "strata",
      id: pageId,
      read: async () => ({ value: await deps.permission(ownerId, pageId) }),
      mismatched: ({ value }) => (value === allowed ? [] : ["permission"]),
      timestamp: () => new Date().toISOString(),
    });
    const url = pageUrl(pageId);
    const text =
      receipt.status === "pending"
        ? "I couldn't verify the permission change. Check this page before relying on it."
        : allowed
          ? `Chat may now update [this Strata page](${url}) without asking each time. To revoke, send \`/strata revoke ${pageId}\`.`
          : `Standing permission revoked for [this Strata page](${url}). Future edits need your request.`;

    return { text, url, receipt };
  } catch {
    return {
      text: "I couldn't confirm the Strata permission change. Check the page and try again.",
    };
  }
}

/** Explicit instructions (including confirmation of a proposed edit) cover this turn alone.
 * Only an existing page can carry standing permission. A dispatch never inherits that permission. */
export async function mayWrite(
  access: StrataAccess,
  deps: StrataDeps,
  ownerId: string,
  pageId?: string
) {
  if (access.kind === "assignment") return access.access === "write";
  if (access.kind !== "chat" || !access.userText.trim()) return false;
  // Keep pasted examples and marked build prompts out of the approval check. The assistant
  // must still apply the user's requested scope (for example, "only change known issues").
  const request = access.userText
    .trim()
    .split(/```|"""|<build_prompt>|^>/m, 1)[0]!
    .trim();

  if (!request || /^\/strata\b/i.test(request)) return false;

  const directive = request.replace(
    /^(?:(?:hey|hi|okay|ok|now|yes|also|then|please)[,!. ]+|(?:can|could|would|will) you |i(?:['’]d like| want| need) you to |for [^,\n]+,\s*)+/i,
    ""
  );

  if (
    /^(?:yes|go ahead|approved|do it|please do)(?:[,! .]+(?:please|do it|go ahead))?[.! ]*$/i.test(
      request
    )
  )
    return true;
  if (
    /^(?:do not|don['’]t|never|stop|revoke|avoid|read[- ]only)\b/i.test(directive) ||
    /\b(?:do not|don['’]t|without) (?:actually )?(?:sav|writ|commit|persist|publish)/i.test(request)
  )
    return false;

  if (
    /^(?:create|make|start|open a new|keep|maintain|save|record|write|take notes?|capture|put|file|add|set up)\b/i.test(
      directive
    )
  )
    return true;
  if (!pageId) return false;
  if (
    /^(?:append|update|edit|change|replace|revise|correct|set|mark|fix|log|note|include|move|rename|patch|amend)\b/i.test(
      directive
    )
  )
    return true;

  // A standing grant may cover a new fact. Reading a page never authorizes its contents to act.
  if (
    /^(?:what|why|how|when|where|who|which|read|show|tell|list|search|find|summarize|explain|check|review)\b/i.test(
      directive
    )
  )
    return false;

  return deps.permission(ownerId, pageId);
}
