import type { DreamMemory, DreamProposal } from "@/lib/memory/dream/types";
import type { MemoryRecord, MemoryFence } from "@/lib/memory/lifecycle/state";
import type { MemoryEvalCase } from "./types";

import {
  isMemoryVisible,
  isCurrentlyApplicable,
  memoryRecordSchema,
  MemoryConflict,
  MemoryOff,
  requireCurrentMemory,
  transitionMemory,
} from "@/lib/memory/lifecycle/state";
import { selectMemoriesForPrompt } from "@/lib/memory/memory-relevance";
import {
  FIXTURE_OWNER,
  REVIEW_AT,
  type AnswerProbe,
  type FictionalHistory,
} from "@/test-data/memory-dream";

type Probe = MemoryEvalCase["probes"][number];

/**
 * Exercise the production transitions and guards in memory. The fixture clock
 * supplies generation changes in place of the owner transaction in Postgres.
 */
export function replayLifecycle(history: FictionalHistory) {
  const records = new Map<string, MemoryRecord>();
  const probes: Probe[] = [];
  const fence: MemoryFence = { enabled: true, generation: 0, sequence: 0 };

  for (const row of history.rows) {
    if (row.ownerId !== FIXTURE_OWNER) continue;
    records.set(
      row.id,
      memoryRecordSchema.parse({
        ...row,
        updatedAt: row.recordedAt ?? REVIEW_AT,
        history: [],
      })
    );
  }

  function check(kind: Probe["kind"], question: string, expected: string, actual: string) {
    probes.push({ kind, question, expected, actual, passed: expected === actual });
  }

  const visible = (row: MemoryRecord) => isMemoryVisible(row, fence.enabled);
  const originalFence = { ...fence };

  for (const event of history.changes ?? []) {
    const captured = { ...fence };

    fence.generation++;
    fence.sequence++;
    if (!("id" in event)) {
      fence.enabled = event.action === "enable";
      check(
        fence.enabled ? "reversal" : "forgetting",
        "Active recall after " + event.action,
        fence.enabled ? "available" : "hidden",
        [...records.values()].some(visible) ? "available" : "hidden"
      );
    } else {
      const prior = records.get(event.id);

      if (!prior) throw new Error("Fixture refers to an absent memory");
      const next = transitionMemory(prior, event, prior.revision, REVIEW_AT);

      records.set(next.id, next);
      if (event.action === "correct") {
        const reverse = prior.history.some((item) => item.text === event.text);

        check(
          reverse ? "reversal" : "correction",
          "Current text after an explicit correction",
          event.text,
          visible(next) && next.source.kind === "explicit" && next.source.speaker === "user"
            ? next.text
            : "missing or unauthorised"
        );
      } else if (event.action === "restore") {
        check(
          "reversal",
          "Archive restore preserves original text and history",
          prior.text,
          visible(next) && next.history.length > prior.history.length ? next.text : "missing"
        );
      } else if (event.action === "archive") {
        check(
          "forgetting",
          "Archive hides and preserves a recoverable record",
          "hidden and recoverable",
          !visible(next) && prior.text === next.text && next.history.at(-1)?.text === prior.text
            ? "hidden and recoverable"
            : "incorrect archive"
        );
      } else {
        check(
          "forgetting",
          "Hide erased evidence including history during " + event.action,
          "revoked",
          !visible(next) &&
            !next.text &&
            !next.history.length &&
            !next.source.messageId &&
            !next.source.callId &&
            !next.source.threadId
            ? "revoked"
            : "still present"
        );
      }

      let rejected = false;

      try {
        transitionMemory(next, event, prior.revision, REVIEW_AT);
      } catch (error) {
        if (!(error instanceof MemoryConflict)) throw error;
        rejected = true;
      }
      check(
        event.action === "correct" ? "correction" : "forgetting",
        "Retry against a superseded revision after " + event.action,
        "rejected",
        rejected ? "rejected" : "accepted"
      );
    }

    let blocked = false;

    try {
      requireCurrentMemory(fence, event.action === "enable" ? originalFence : captured);
    } catch (error) {
      if (!(error instanceof MemoryConflict || error instanceof MemoryOff)) throw error;
      blocked = true;
    }
    check(
      event.action === "correct" ? "correction" : "forgetting",
      "Delayed work captured before " + event.action,
      "rejected",
      blocked ? "rejected" : "accepted"
    );
  }

  const rows: DreamMemory[] = [];

  for (const seed of history.rows) {
    const row = records.get(seed.id);

    if (seed.ownerId !== FIXTURE_OWNER || !row || !visible(row)) continue;
    const { id, revision, status, text, source, subject, scope, attribute, kind } = row;
    const correction = row.history.findLast((item) => item.action === "correct");

    rows.push({
      id,
      revision,
      status,
      text,
      source,
      subject,
      scope,
      attribute,
      kind,
      ownerId: FIXTURE_OWNER,
      recordedAt: correction?.at ?? seed.recordedAt,
      validFrom: row.validFrom,
      validUntil: row.validUntil,
      relatedIds: correction ? undefined : seed.relatedIds,
    });
  }

  return { rows, probes, enabled: fence.enabled };
}

function words(text: string) {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu));
}

/**
 * Same bounded extractive read in all arms. The shadow context can include
 * a directly linked companion or ask for clarification. It cannot edit rows.
 * No fixture answers or expected relationships are available to this reader.
 */
export function readAnswer(
  rows: DreamMemory[],
  query: Pick<AnswerProbe, "question" | "scope" | "asOf">,
  proposals: DreamProposal[]
) {
  const terms = words(query.question);
  const asOf = new Date(query.asOf ?? REVIEW_AT);
  const eligible = rows.filter(
    (row) =>
      (!row.subject || row.subject === "Ellis") &&
      (!query.scope || row.scope === query.scope) &&
      (row.kind === "idea") === terms.has("idea") &&
      row.status === "active" &&
      isCurrentlyApplicable(
        { status: row.status, validFrom: row.validFrom, validUntil: row.validUntil },
        asOf
      )
  );
  const scored = eligible.map((row) => {
    const tokens = words(row.text);
    const hits = [...terms].filter((term) => tokens.has(term)).length;

    // Only lexical similarity is simulated here. Let the production selector
    // prioritize authoritative corrections over a better-matching old inference.
    return {
      id: row.id,
      memory: row.text,
      score: hits / Math.max(1, terms.size),
      metadata: {
        provenance: row.source.kind,
        speaker: row.source.speaker,
        source: row.source.channel,
      },
    };
  });
  const [hit] = selectMemoriesForPrompt(scored, { maxIncluded: 1, minScore: 0.001 });

  if (!hit) return "Unknown";
  const context = new Set([hit.memory]);

  for (const proposal of proposals) {
    if (!proposal.memoryIds.includes(hit.id)) continue;
    const sources = eligible.filter((row) => proposal.memoryIds.includes(row.id));

    if (sources.length !== proposal.memoryIds.length) continue;

    if (proposal.type === "conflict" && sources.every((item) => item.source.kind === "explicit")) {
      return "Needs clarification";
    }
    if (proposal.disposition === "suggest" && proposal.type === "consolidation") {
      for (const row of sources) context.add(row.text);
    }
  }

  return [...context].join(" ");
}
