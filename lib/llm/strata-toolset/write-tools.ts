import type { StrataAccess } from "./access";
import type { Addition } from "./blocks";
import type { StrataDeps } from "./deps";
import type { ProposedWrite } from "./write-inputs";
import type { StrataPageWithSections, StrataSection } from "@/lib/schemas/strata";
import type { WriteReceipt } from "@/lib/llm/write-receipts";

import { isDeepStrictEqual } from "node:util";

import { tool } from "ai";

import { mayWrite, NOT_FOUND, ownedPage, pageUrl } from "./access";
import { AppendBlock, CreatePage, UpdateBlock, approvalLabel } from "./write-inputs";
import {
  appendBlocks,
  BlockError,
  collectionFor,
  newSourceBlock,
  patchBlock,
  resolvePrompt,
  stableId,
} from "./blocks";

import {
  confirmWrite,
  pendingReceipt,
  PENDING_WRITE_GUIDANCE,
  ReadBackDenied,
} from "@/lib/llm/write-receipts";
import { buildDefaultStrataSections } from "@/lib/schemas/strata";
import {
  isStrataPreviewReadOnly,
  STRATA_PREVIEW_READ_ONLY_MESSAGE,
} from "@/lib/strata/preview-read-only";

const approval = (write: ProposedWrite) => ({
  ok: false,
  error: "Ask the user to approve this Strata change first.",
  approvalRequired: true,
  choiceLabel: approvalLabel(write),
  guidance:
    "Use render_gen_ui with a single choice. Name the target in the question and offer the exact choiceLabel and a decline option. For multiple proposals, ask in prose.",
});
const missing = { ok: false, error: NOT_FOUND };
const conflict = {
  ok: false,
  conflict: true,
  error: "The page changed. Read it again and reconcile the edits. Do not retry blindly.",
};

type Target = {
  pageId: string;
  blockId?: string;
  blockIds?: string[];
};

function result(target: Target, receipt: WriteReceipt, revision?: number) {
  return {
    ...target,
    url: pageUrl(target.pageId),
    receipt,
    ...(receipt.status === "verified"
      ? { ok: true, revision }
      : { ok: false, error: PENDING_WRITE_GUIDANCE }),
  };
}

function matches(doc: StrataPageWithSections, additions: Addition[]) {
  const { nodes, blocks } = collectionFor(doc.page.id, doc.sections.raw_text);

  return additions.every(({ node, blocks: expected }) => {
    const saved = nodes.find((n) => n.id === node.id);

    return (
      saved?.kind === node.kind &&
      saved.title === node.title &&
      saved.body === node.body &&
      isDeepStrictEqual(blocks[node.id], expected)
    );
  });
}

/** Never pass database errors, raw prompts or credentials back through the model. */
async function guarded<T>(ownerId: string, run: () => Promise<T>) {
  if (!ownerId) return missing;
  if (isStrataPreviewReadOnly()) return { ok: false, error: STRATA_PREVIEW_READ_ONLY_MESSAGE };
  try {
    return await run();
  } catch (error) {
    return {
      ok: false,
      error: error instanceof BlockError ? error.message : "Couldn't prepare this Strata write.",
    };
  }
}

export function createWriteTools(ownerId: string, access: StrataAccess, deps: StrataDeps) {
  const userText = access.kind === "chat" || access.kind === "choice" ? access.userText : undefined;

  async function checkLimit(pageId: string) {
    const limit = await deps.limit(ownerId, pageId);

    if (!limit.success) throw new BlockError(limit.error ?? "Strata write limit reached.");
  }

  async function verify(
    target: Target,
    expected: { revision: number; title?: string; raw?: StrataSection; additions?: Addition[] }
  ) {
    const receipt = await confirmWrite({
      store: "strata",
      id: target.blockId ?? target.pageId,
      read: async () => {
        const doc = await deps.get(target.pageId);

        if (doc && (doc.page.owner_id !== ownerId || doc.page.id !== target.pageId))
          throw new ReadBackDenied();

        return doc;
      },
      mismatched: (doc) => {
        const fields = [];

        if (doc.page.revision !== expected.revision) fields.push("revision");
        if (expected.title !== undefined && doc.page.title !== expected.title) fields.push("title");
        if (expected.raw && !isDeepStrictEqual(doc.sections.raw_text, expected.raw))
          fields.push("raw_text");
        if (expected.additions && !matches(doc, expected.additions)) fields.push("blocks");

        return fields;
      },
      timestamp: (doc) => doc.page.updated_at,
    });

    return result(target, receipt, expected.revision);
  }

  async function save(target: Target, revision: number, raw: StrataSection, title?: string) {
    try {
      const saved = await deps.save(target.pageId, ownerId, [raw], revision, crypto.randomUUID());

      if (saved.conflict) return { ...conflict, ...target, url: pageUrl(target.pageId) };
      deps.invalidate(ownerId, target.pageId);
    } catch {
      // A lost response leaves the outcome unknown. Validate the exact intended successor below.
    }

    return verify(target, { revision: revision + 1, raw, title });
  }

  const create_strata_page = tool({
    description:
      "Create a synced Strata page, optionally with initial source blocks. Replaying the same creation returns the original page.",
    inputSchema: CreatePage,
    execute: (request) =>
      guarded(ownerId, async () => {
        // Restore omitted blocks and the retry key. Explicit changes still fail the exact match.
        const input =
          access.kind === "choice" &&
          access.proposal.name === "create_strata_page" &&
          request.title === access.proposal.input.title
            ? { ...access.proposal.input, ...request }
            : request;
        const write = { name: "create_strata_page", input } as const;

        if (!(await mayWrite(access, deps, ownerId, write))) return approval(write);
        const { title, blocks = [], idempotencyKey } = input;

        if (!(await deps.canCreate(ownerId)))
          return { ok: false, error: "Sign in to create Strata pages." };
        const key = "strata:create:" + stableId(ownerId, idempotencyKey ?? title.toLowerCase());
        const initial = blocks.map((block, index) =>
          newSourceBlock(stableId(key, String(index)), resolvePrompt(block, userText))
        );
        const fingerprint = stableId(
          ownerId,
          title,
          JSON.stringify(initial.map(({ node, blocks }) => [node.title, blocks]))
        );
        const empty = buildDefaultStrataSections().raw_text;
        // Validate the entire seed against editor limits before allocating a page.
        const raw = appendBlocks(empty, { nodes: [], blocks: {} }, initial);
        const blockIds = initial.map(({ node }) => node.id);
        const pending = () => ({
          ok: false,
          receipt: pendingReceipt("strata", null),
          error: PENDING_WRITE_GUIDANCE,
        });
        const prior = await deps.lookup(key);

        if (prior) {
          if (prior.fingerprint !== fingerprint)
            return {
              ok: false,
              error:
                "Creation already requested with different data. Search for the original page.",
            };
          if (!prior.pageId) return pending();
          const pageId = prior.pageId;
          const doc = await ownedPage(deps, ownerId, pageId);

          if (!doc) return missing;
          const target = { pageId, blockIds };

          // Resume only on the untouched empty page created by this operation. Never reseed edits.
          if (
            initial.length &&
            doc.page.revision === 0 &&
            doc.page.title === title &&
            !doc.sections.raw_text.content &&
            !doc.sections.raw_text.contentJson
          ) {
            await checkLimit(pageId);

            return save(target, 0, raw, title);
          }

          return verify(target, { revision: doc.page.revision!, title, additions: initial });
        }

        // Also protect manually created pages and retries after loss of the Redis marker.
        if (
          !idempotencyKey &&
          (await deps.list(ownerId)).some(
            (page) => page.owner_id === ownerId && page.title.toLowerCase() === title.toLowerCase()
          )
        ) {
          return {
            ok: false,
            error: "A Strata page with this title already exists. Search and read it first.",
          };
        }

        await checkLimit("create");
        if (!(await deps.reserve(key, fingerprint))) return pending();

        let pageId: string;

        try {
          const page = await deps.create({ title });

          if (page.owner_id !== ownerId || page.revision !== 0 || page.title !== title)
            return pending();
          pageId = page.id;
        } catch {
          return pending();
        }

        const target = { pageId, blockIds };

        try {
          await deps.created(key, fingerprint, pageId);
        } catch {
          // The page ID is known even if the retry record could not be completed.
          return result({ pageId }, pendingReceipt("strata", pageId));
        }
        deps.invalidate(ownerId, pageId);

        return initial.length
          ? save(target, 0, raw, title)
          : verify(target, { revision: 0, title });
      }),
  });

  const append_strata_block = tool({
    description:
      "Append one named source. Use body for a plain note, or essence, deployedUrl, buildPrompt and knownIssues for a structured entry.",
    inputSchema: AppendBlock,
    execute: (input) =>
      guarded(ownerId, async () => {
        const { pageId, revision, block, idempotencyKey } = input;
        const write = { name: "append_strata_block", input } as const;
        const doc = await ownedPage(deps, ownerId, pageId);

        if (!doc) return missing;
        if (!(await mayWrite(access, deps, ownerId, write))) return approval(write);
        const current = collectionFor(pageId, doc.sections.raw_text);
        const blockId = stableId(
          "append",
          ownerId,
          pageId,
          idempotencyKey ?? block.title.toLowerCase()
        );
        const addition = newSourceBlock(blockId, resolvePrompt(block, userText));
        const target = { pageId, blockId };

        if (current.nodes.some((n) => n.id === blockId)) {
          if (!matches(doc, [addition]))
            return {
              ok: false,
              error:
                "That addition already exists with different content. Read it and update only the intended fields.",
            };

          return verify(target, { revision: doc.page.revision!, additions: [addition] });
        }
        if (doc.page.revision !== revision) return conflict;
        if (
          !idempotencyKey &&
          current.nodes.some((n) => n.title.toLowerCase() === block.title.toLowerCase())
        ) {
          return {
            ok: false,
            error:
              "A source with this title already exists. Read it and update the intended parts.",
          };
        }
        const raw = appendBlocks(doc.sections.raw_text, current, [addition]);

        await checkLimit(pageId);

        return save(target, revision, raw);
      }),
  });

  const update_strata_block = tool({
    description:
      "Change only supplied fields of one Strata source. Omit unchanged fields. Empty strings clear individual parts.",
    inputSchema: UpdateBlock,
    execute: (input) =>
      guarded(ownerId, async () => {
        const { pageId, revision, blockId, patch } = input;
        const write = { name: "update_strata_block", input } as const;
        const doc = await ownedPage(deps, ownerId, pageId);

        if (!doc) return missing;
        if (!(await mayWrite(access, deps, ownerId, write))) return approval(write);
        if (doc.page.revision !== revision) return conflict;
        const raw = doc.sections.raw_text;
        const next = patchBlock(
          raw,
          collectionFor(pageId, raw),
          blockId,
          resolvePrompt(patch, userText)
        );

        await checkLimit(pageId);

        return save({ pageId, blockId }, revision, next);
      }),
  });

  return { create_strata_page, append_strata_block, update_strata_block };
}
