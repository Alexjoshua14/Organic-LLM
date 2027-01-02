import type { DreamGroup } from "./discovery";
import type { DreamEvidence, DreamMemory, DreamProposal, DreamProposalType } from "./types";

import { evidenceDate, sameSource, validInterval } from "./discovery";

function evidenceOf(row: DreamMemory): DreamEvidence {
  const { id, revision, source, recordedAt, validFrom, validUntil } = row;
  const { kind, speaker, threadId, messageId, callId, channel } = source;

  return {
    id,
    revision,
    source: { kind, speaker, threadId, messageId, callId, channel },
    recordedAt,
    validFrom,
    validUntil,
  };
}

function hasDirectSource(row: DreamMemory): boolean {
  return row.source.kind === "explicit" && row.source.speaker === "user";
}

function differsOnlyInNumbers(a: string, b: string): boolean {
  const mask = (s: string) => s.toLowerCase().replace(/[+-]?\p{N}+(?:[.,:/-]\p{N}+)*/gu, "#");

  return a.toLowerCase() !== b.toLowerCase() && mask(a) === mask(b);
}

/** Project a candidate back onto its evidence. Models cannot supply identities or scope. */
export function proposalFor(
  group: DreamGroup,
  type: DreamProposalType,
  reason: string
): DreamProposal {
  const { rows } = group;
  const [a, b] = rows;
  const subject =
    a.subject?.trim() && rows.every((row) => row.subject === a.subject) ? a.subject : null;
  const scope = a.scope?.trim() && rows.every((row) => row.scope === a.scope) ? a.scope : null;
  const supported =
    subject &&
    scope &&
    rows.every(hasDirectSource) &&
    rows.every(validInterval) &&
    (!b || (a.validFrom === b.validFrom && a.validUntil === b.validUntil && a.kind === b.kind)) &&
    (type !== "duplicate" || (b && group.basis === "exact" && sameSource(a, b))) &&
    type !== "conflict";

  return {
    type,
    memoryIds: rows.map((row) => row.id),
    evidence: rows.map(evidenceOf),
    subject,
    scope,
    reason,
    disposition: supported ? "suggest" : "clarify",
  };
}

/** No network, mutation, synthetic confidence, or inference of missing provenance. */
export function localReview(group: DreamGroup): DreamProposal | null {
  const [a, b] = group.rows;

  if (!b) {
    return proposalFor(
      group,
      "stale",
      "The stated validity period has ended. Check whether the historical entry still belongs in current recall."
    );
  }

  const sameClaim = a.attribute && a.attribute === b.attribute;
  const distinctPeriods =
    (a.validUntil && b.validFrom && evidenceDate(a.validUntil) <= evidenceDate(b.validFrom)) ||
    (b.validUntil && a.validFrom && evidenceDate(b.validUntil) <= evidenceDate(a.validFrom));

  if (distinctPeriods) return null;

  if (group.basis === "exact") {
    if (sameSource(a, b)) {
      return proposalFor(
        group,
        "duplicate",
        "The wording and originating source match. Review the two copies together."
      );
    }

    return proposalFor(
      group,
      "consolidation",
      "The wording matches. Preserve separate source records and check the original context."
    );
  }

  if (
    group.basis === "reference" ||
    sameClaim ||
    differsOnlyInNumbers(a.text, b.text) ||
    /\b(?:never|only|instead|no longer|not|except|changed)\b/i.test(a.text + " " + b.text)
  ) {
    return proposalFor(
      group,
      "conflict",
      "The statements may qualify or contradict one another. Check their scope and effective dates."
    );
  }

  if (
    group.overlap >= 0.6 ||
    (a.scope && a.scope === b.scope && a.subject && a.subject === b.subject)
  ) {
    return proposalFor(
      group,
      "consolidation",
      "These relate to the same topic. Consider retrieving them together while retaining each detail."
    );
  }

  return null;
}
