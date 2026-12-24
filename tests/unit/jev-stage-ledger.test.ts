import { describe, expect, test } from "bun:test";

import {
  addProposals,
  APPROVAL_ABANDONED_MS,
  APPROVAL_DECLINED_REPLY,
  APPROVAL_EXECUTION_TIMEOUT_MS,
  APPROVAL_NOT_STARTED_REPLY,
  APPROVAL_START_WINDOW_MS,
  APPROVAL_TTL_MS,
  APPROVAL_UNKNOWN_REPLY,
  ApprovalLedgerError,
  claimDecision,
  dropExpiredInputs,
  emptyLedger,
  projectLedger,
  resetLedger,
  transitionAttempt,
  type Ledger,
  type Proposal,
} from "@/lib/jev-stage/approval-ledger";

import type { JevApprovalDecision } from "@/lib/jev-stage/approval-schema";

const NOW = 1_800_000_000_000;
const VERSION = 7;
const SECRET = "private-sentinel";

function proposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: "approval-1",
    title: "Update ticket",
    detail: "Move the sample ticket to In Review",
    reason: "This changes a ticket.",
    estimatedUsd: null,
    requestId: "request-1",
    toolName: `tool-${SECRET}`,
    toolCallId: `call-${SECRET}`,
    model: `model-${SECRET}`,
    request: `request ${SECRET}`,
    input: { id: "SAMPLE-1", nested: { body: SECRET } },
    ...overrides,
  };
}

/** Freezes deeply, so any mutation of an earlier ledger throws. */
function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }

  return value;
}

/** What the next request reads back from storage. */
function stored(ledger: Ledger): Ledger {
  const copy = JSON.parse(JSON.stringify(ledger)) as Ledger;

  expect(copy).toEqual(ledger);

  return freeze(copy);
}

function open(proposals = [proposal()]) {
  return stored(addProposals(freeze(emptyLedger()), proposals, VERSION, NOW));
}

function decide(ledger: Ledger, overrides: Partial<JevApprovalDecision> = {}): JevApprovalDecision {
  const [card] = projectLedger(ledger, NOW).approvals;

  return {
    action: "decide-approval",
    id: card.id,
    idempotencyKey: card.idempotencyKey,
    version: card.version,
    snapshotVersion: VERSION,
    approved: true,
    ...overrides,
  };
}

function claimed() {
  const ledger = open();
  const decision = decide(ledger);
  const result = claimDecision(ledger, decision, NOW);

  expect(result.kind).toBe("claimed");

  return { ledger: stored(result.ledger), decision, key: decision.idempotencyKey };
}

function executing() {
  const claim = claimed();

  return {
    ...claim,
    ledger: stored(transitionAttempt(claim.ledger, claim.key, "executing", "", NOW)),
  };
}

describe("Jev Stage ledger proposals", () => {
  test("mints one key per proposal and projects only public fields", () => {
    const ledger = open([proposal(), proposal({ id: "approval-2" })]);
    const view = projectLedger(ledger, NOW);

    expect(view.attempts).toEqual([]);
    expect(view.approvals.map(({ id }) => id)).toEqual(["approval-1", "approval-2"]);
    expect(new Set(view.approvals.map((card) => card.idempotencyKey)).size).toBe(2);
    expect(Object.keys(view.approvals[0]).sort()).toEqual([
      "detail",
      "estimatedUsd",
      "id",
      "idempotencyKey",
      "reason",
      "requestId",
      "title",
      "version",
    ]);
    expect(view.approvals[0].version).toBe(VERSION);
    expect(JSON.stringify(view)).not.toContain(SECRET);
  });

  test("adding the same proposal again keeps its key, version and expiry", () => {
    const ledger = open();
    const reordered = proposal({ input: { nested: { body: SECRET }, id: "SAMPLE-1" } });

    expect(addProposals(ledger, [proposal(), reordered], VERSION + 1, NOW + 1)).toBe(ledger);
  });

  test("rejects a reused ID with other content, adding nothing", () => {
    const ledger = open();
    const changed = proposal({ input: { id: "SAMPLE-2" } });

    expect(() =>
      addProposals(ledger, [proposal({ id: "approval-2" }), changed], VERSION, NOW)
    ).toThrow(ApprovalLedgerError);
    expect(() => addProposals(emptyLedger(), [proposal(), changed], VERSION, NOW)).toThrow(
      ApprovalLedgerError
    );
    expect(projectLedger(ledger, NOW).approvals).toHaveLength(1);
    // Still detected once the claim has dropped the proposal.
    expect(() => addProposals(claimed().ledger, [changed], VERSION, NOW)).toThrow(
      ApprovalLedgerError
    );
  });

  test("a stored proposal does not follow later changes to the caller's object", () => {
    const source = proposal({ input: { id: "SAMPLE-1" } });
    const ledger = addProposals(emptyLedger(), [source], VERSION, NOW);

    (source.input as { id: string }).id = "SAMPLE-2";
    expect(claimDecision(ledger, decide(ledger), NOW).proposal?.input).toEqual({ id: "SAMPLE-1" });
  });

  test("filters by request", () => {
    const ledger = open([proposal(), proposal({ id: "approval-2", requestId: "request-2" })]);

    expect(projectLedger(ledger, NOW, "request-2").approvals.map(({ id }) => id)).toEqual([
      "approval-2",
    ]);
    expect(projectLedger(ledger, NOW, "request-3").approvals).toEqual([]);
  });

  test("a later unrelated save removes expired arguments but keeps the ID reserved", () => {
    const ledger = open();
    const decision = decide(ledger);
    const compact = dropExpiredInputs(ledger, NOW + APPROVAL_TTL_MS);

    expect(JSON.stringify(compact)).not.toContain(SECRET);
    expect(claimDecision(compact, decision, NOW).kind).toBe("conflict");
    expect(addProposals(compact, [proposal()], VERSION + 1, NOW)).toBe(compact);
  });

  test("expires at 15 minutes and then drops the private input", () => {
    const ledger = open();
    const decision = decide(ledger);
    const expiry = NOW + APPROVAL_TTL_MS;

    expect(projectLedger(ledger, expiry - 1).approvals).toHaveLength(1);
    expect(claimDecision(ledger, decision, expiry - 1).kind).toBe("claimed");
    expect(projectLedger(ledger, expiry)).toEqual({ approvals: [], attempts: [] });
    expect(claimDecision(ledger, decision, expiry)).toEqual({ ledger, kind: "conflict" });

    const other = proposal({ id: "approval-2", input: null, request: "", model: "" });
    const swept = addProposals(
      ledger,
      [{ ...other, toolName: "sample", toolCallId: "sample" }],
      VERSION,
      expiry
    );

    expect(JSON.stringify(swept)).not.toContain(SECRET);
    expect(claimDecision(swept, decision, NOW).kind).toBe("conflict");
    expect(addProposals(swept, [proposal()], VERSION, expiry)).toBe(swept);
  });
});

describe("Jev Stage ledger decisions", () => {
  test("approval hands over the proposal once and removes it from the ledger", () => {
    const ledger = open();
    const result = claimDecision(ledger, decide(ledger), NOW);

    expect(result.kind).toBe("claimed");
    expect(result.proposal).toEqual(proposal());
    expect(result.attempt?.status).toBe("claimed");
    expect(JSON.stringify(result.ledger)).not.toContain(SECRET);
    expect(projectLedger(result.ledger, NOW)).toEqual({
      approvals: [],
      attempts: [result.attempt!],
    });
  });

  test("decline is final and never hands over the proposal", () => {
    const ledger = open();
    const decision = decide(ledger, { approved: false, note: "Not now" });
    const result = claimDecision(ledger, decision, NOW);

    expect(result.kind).toBe("declined");
    expect(result.proposal).toBeUndefined();
    expect(result.attempt).toMatchObject({ status: "declined", reply: APPROVAL_DECLINED_REPLY });

    const saved = stored(result.ledger);

    expect(claimDecision(saved, decision, NOW)).toEqual({
      ledger: saved,
      kind: "replay",
      attempt: result.attempt,
    });
    expect(claimDecision(saved, { ...decision, approved: true }, NOW).kind).toBe("conflict");
    expect(() => transitionAttempt(saved, decision.idempotencyKey, "executing", "", NOW)).toThrow(
      ApprovalLedgerError
    );
  });

  test.each([
    ["id", { id: "approval-9" }],
    ["prototype id", { id: "__proto__" }],
    ["key", { idempotencyKey: "00000000-0000-4000-8000-000000000000" }],
    ["older version", { version: VERSION - 1 }],
    ["newer version", { version: VERSION + 1 }],
  ])("a mismatched %s conflicts without using up the proposal", (_name, overrides) => {
    const ledger = open();
    const result = claimDecision(ledger, decide(ledger, overrides), NOW);

    expect(result).toEqual({ ledger, kind: "conflict" });
    expect(result.ledger).toBe(ledger);
    expect(claimDecision(result.ledger, decide(ledger), NOW).kind).toBe("claimed");
  });

  test("a key from one proposal cannot decide another", () => {
    const ledger = open([proposal(), proposal({ id: "approval-2" })]);

    expect(claimDecision(ledger, decide(ledger, { id: "approval-2" }), NOW).kind).toBe("conflict");
  });

  test("the first of two saved decisions wins", () => {
    const { ledger, decision } = claimed();

    const same = claimDecision(ledger, decision, NOW);

    expect(same.kind).toBe("replay");
    expect(same.proposal).toBeUndefined();
    expect(same.ledger).toBe(ledger);
    expect(claimDecision(ledger, { ...decision, approved: false }, NOW).kind).toBe("conflict");
    expect(claimDecision(ledger, { ...decision, note: "Changed" }, NOW).kind).toBe("conflict");
  });

  test("a blank note equals no note", () => {
    const { ledger, decision } = claimed();

    expect(claimDecision(ledger, { ...decision, note: "  " }, NOW).kind).toBe("replay");
  });

  test("deciding one proposal leaves the others open", () => {
    const ledger = open([proposal(), proposal({ id: "approval-2" })]);
    const result = claimDecision(ledger, decide(ledger), NOW);

    expect(projectLedger(result.ledger, NOW).approvals.map(({ id }) => id)).toEqual(["approval-2"]);
  });
});

describe("Jev Stage ledger attempts", () => {
  test.each(["succeeded", "failed", "unknown"] as const)(
    "replays %s after expiry without executing again",
    (status) => {
      const { ledger, decision, key } = executing();
      const done = stored(transitionAttempt(ledger, key, status, "Result.", NOW + 1));
      const result = claimDecision(done, decision, NOW + APPROVAL_TTL_MS * 2);

      expect(result.kind).toBe("replay");
      expect(result.attempt).toMatchObject({ status, reply: "Result." });
      expect(result.proposal).toBeUndefined();
      expect(() => transitionAttempt(done, key, "executing", "", NOW + 2)).toThrow(
        ApprovalLedgerError
      );
      // A retried save is harmless and the first reply stands.
      expect(transitionAttempt(done, key, status, "Other.", NOW + 2)).toBe(done);
    }
  );

  test("only claimed attempts start, and only once", () => {
    const pending = open();
    const { ledger, key } = executing();

    expect(() =>
      transitionAttempt(pending, decide(pending).idempotencyKey, "executing", "", NOW)
    ).toThrow(ApprovalLedgerError);
    expect(() => transitionAttempt(pending, "missing", "executing", "", NOW)).toThrow(
      ApprovalLedgerError
    );
    expect(() => transitionAttempt(ledger, key, "executing", "", NOW)).toThrow(ApprovalLedgerError);
  });

  test("a claimed attempt can fail but cannot skip to another result", () => {
    const { ledger, key } = claimed();
    const failed = transitionAttempt(ledger, key, "failed", "Tool unavailable.", NOW);

    expect(projectLedger(failed, NOW).attempts[0]).toMatchObject({
      status: "failed",
      reply: "Tool unavailable.",
    });
    for (const status of ["succeeded", "unknown"] as const)
      expect(() => transitionAttempt(ledger, key, status, "", NOW)).toThrow(ApprovalLedgerError);
    expect(() => transitionAttempt(failed, key, "succeeded", "", NOW)).toThrow(ApprovalLedgerError);
  });

  test("a crash before starting shows a failure that can no longer start", () => {
    const { ledger, decision, key } = claimed();
    const late = NOW + APPROVAL_ABANDONED_MS + 1;

    expect(APPROVAL_START_WINDOW_MS).toBeLessThan(APPROVAL_ABANDONED_MS);
    expect(() =>
      transitionAttempt(ledger, key, "executing", "", NOW + APPROVAL_START_WINDOW_MS)
    ).not.toThrow();
    // Refused before the failure is shown, so the two can never contradict each other.
    const refused = NOW + APPROVAL_START_WINDOW_MS + 1;

    expect(projectLedger(ledger, refused).attempts[0].status).toBe("claimed");
    expect(() => transitionAttempt(ledger, key, "executing", "", refused)).toThrow(
      ApprovalLedgerError
    );
    expect(projectLedger(ledger, late).attempts[0]).toMatchObject({
      status: "failed",
      reply: APPROVAL_NOT_STARTED_REPLY,
    });
    expect(claimDecision(ledger, decision, late)).toMatchObject({
      kind: "replay",
      attempt: { status: "failed" },
    });
    expect(() => transitionAttempt(ledger, key, "executing", "", late)).toThrow(
      ApprovalLedgerError
    );
  });

  test("a crash while executing becomes unknown and stays there", () => {
    const { ledger, decision, key } = executing();
    const limit = NOW + APPROVAL_EXECUTION_TIMEOUT_MS;

    expect(projectLedger(ledger, limit).attempts[0].status).toBe("executing");
    expect(projectLedger(ledger, limit + 1).attempts[0]).toMatchObject({
      status: "unknown",
      reply: APPROVAL_UNKNOWN_REPLY,
    });
    expect(claimDecision(ledger, decision, limit + 1)).toMatchObject({
      kind: "replay",
      attempt: { status: "unknown" },
    });
    for (const status of ["executing", "succeeded", "failed"] as const)
      expect(() => transitionAttempt(ledger, key, status, "", limit + 1)).toThrow(
        ApprovalLedgerError
      );
  });
});

describe("Jev Stage ledger reset", () => {
  test("withdraws open proposals for good", () => {
    const ledger = open();
    const decision = decide(ledger);
    const reset = stored(resetLedger(ledger));

    expect(projectLedger(reset, NOW)).toEqual({ approvals: [], attempts: [] });
    expect(JSON.stringify(reset)).not.toContain(SECRET);
    expect(claimDecision(reset, decision, NOW).kind).toBe("conflict");
    expect(addProposals(reset, [proposal()], VERSION + 1, NOW)).toBe(reset);
    expect(resetLedger(reset)).toBe(reset);
  });

  test("hides finished attempts and still replays them", () => {
    const { ledger, decision, key } = executing();
    const reset = stored(resetLedger(transitionAttempt(ledger, key, "succeeded", "Done.", NOW)));

    expect(projectLedger(reset, NOW).attempts).toEqual([]);
    expect(claimDecision(reset, decision, NOW)).toMatchObject({
      kind: "replay",
      attempt: { status: "succeeded", reply: "Done." },
    });
    expect(claimDecision(reset, { ...decision, approved: false }, NOW).kind).toBe("conflict");
  });

  test("cancels a claimed action before it starts", () => {
    const { ledger, decision, key } = claimed();
    const reset = stored(resetLedger(ledger));

    expect(() => transitionAttempt(reset, key, "executing", "", NOW)).toThrow(ApprovalLedgerError);
    expect(claimDecision(reset, decision, NOW)).toMatchObject({
      kind: "replay",
      attempt: { status: "failed", reply: APPROVAL_NOT_STARTED_REPLY },
    });
  });

  test("lets an executing action settle while hidden", () => {
    const { ledger, decision, key } = executing();
    const reset = stored(resetLedger(ledger));
    const done = transitionAttempt(reset, key, "succeeded", "Done.", NOW + 1);

    expect(projectLedger(done, NOW + 1).attempts).toEqual([]);
    expect(claimDecision(done, decision, NOW + 1).attempt?.status).toBe("succeeded");
  });

  test("new proposals work after a reset", () => {
    const reset = resetLedger(claimed().ledger);
    const next = addProposals(reset, [proposal({ id: "approval-2" })], VERSION + 1, NOW);

    expect(projectLedger(next, NOW).approvals).toHaveLength(1);
    expect(claimDecision(next, decide(next), NOW).kind).toBe("claimed");
  });
});
