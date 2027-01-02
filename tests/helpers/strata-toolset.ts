import type { ToolSet } from "ai";
import type { z } from "zod";
import type { Creation, StrataDeps } from "@/lib/llm/strata-toolset/deps";
import type { StrataPageWithSections } from "@/lib/schemas/strata";

import { buildStrataPageDefaults } from "@/lib/schemas/strata";
import { createStrataToolset } from "@/lib/llm/strata-toolset";

export const owner = "synthetic-owner";
export const fixedTime = "2026-01-02T03:04:05.000Z";

/** Isolate the stores. The tools, schemas, editor transformations and receipt checks are real. */
export function strataFixture() {
  const pages = new Map<string, StrataPageWithSections>();
  const reservations = new Map<string, Creation>();
  const grants = new Set<string>();
  const writes: { id: string; sections: string[]; base?: number }[] = [];

  function seed(title: string, ownerId = owner) {
    const id = crypto.randomUUID();
    const doc = buildStrataPageDefaults(id, title, ownerId);

    doc.page.revision = 0;
    doc.page.updated_at = fixedTime;
    pages.set(id, doc);

    return doc;
  }

  const deps: StrataDeps = {
    canCreate: async (id) => id === owner,
    get: async (id) => structuredClone(pages.get(id) ?? null),
    // Deliberately include another owner's rows so the tool's own checks have work to do.
    list: async () => Array.from(pages.values(), (doc) => doc.page),
    scan: async (_, after) => ({
      pages: Array.from(pages.values())
        .filter((doc) => !after || doc.page.id > after)
        .map((doc) => ({
          page: { ...doc.page, revision: doc.page.revision! },
          raw: doc.sections.raw_text,
        })),
      nextCursor: undefined,
    }),
    create: async (input) => structuredClone(seed(input!.title!).page),
    save: async (id, ownerId, sections, base) => {
      const doc = pages.get(id)!;

      if (doc.page.owner_id !== ownerId) throw new Error("Wrong owner");
      if (doc.page.revision !== base) return { conflict: true, revision: doc.page.revision! };
      for (const section of sections) doc.sections[section.key] = structuredClone(section);
      writes.push({ id, sections: sections.map((s) => s.key), base });
      doc.page.revision = base! + 1;

      return { conflict: false, revision: doc.page.revision };
    },
    invalidate: () => {},
    limit: async () => ({ success: true, remaining: 10 }),
    reserve: async (key, fingerprint) => {
      if (reservations.has(key)) return false;
      reservations.set(key, { fingerprint });

      return true;
    },
    lookup: async (key) => reservations.get(key) ?? null,
    created: async (key, fingerprint, pageId) => {
      reservations.set(key, { fingerprint, pageId });
    },
    permission: async (uid, id) => grants.has(uid + ":" + id),
    setPermission: async (uid, id, allow) => {
      if (allow) grants.add(uid + ":" + id);
      else grants.delete(uid + ":" + id);
    },
  };

  const chat = (userText = "Please keep this page up to date.", sbUserId = owner) =>
    createStrataToolset({ sbUserId, deps, access: { kind: "chat", userText } }).tools;

  return { pages, writes, reservations, grants, seed, deps, chat };
}

export async function invoke(tools: ToolSet, name: string, input: unknown) {
  const tool = tools[name]!;
  const args = (tool.inputSchema as z.ZodType).parse(input);

  return (await tool.execute!(args, {
    messages: [],
    toolCallId: crypto.randomUUID(),
    context: undefined,
  })) as Record<string, any>;
}
