import { describe, expect, test } from "bun:test";

import { reviewChangedMemories, type DreamInput, type DreamMemory } from "@/lib/memory/dream";

const entry: DreamMemory = {
  id: "a",
  ownerId: "fiction",
  status: "active",
  revision: 3,
  text: "Flyer copy uses sentence case.",
  source: { kind: "explicit", speaker: "user", threadId: "thread", messageId: "first" },
  subject: "Alex",
  scope: "flyers",
  kind: "preference",
};

function review(records: Partial<DreamMemory>[], params: Partial<DreamInput> = {}) {
  return reviewChangedMemories({
    ownerId: entry.ownerId,
    enabled: true,
    changedIds: [entry.id],
    asOf: "2026-05-01",
    memories: [entry, ...records.map((row) => ({ ...entry, id: "b", ...row }))],
    ...params,
  });
}

describe("Read-only personal memory reviews", () => {
  test("a changed fact is compared to older neighbors without reviewing unrelated groups", () => {
    const memories = [entry, { ...entry, id: "b" }, { ...entry, id: "c" }];
    const saved = structuredClone(memories);
    const output = review([], { memories });

    expect(output.proposals.map((proposal) => proposal.memoryIds)).toEqual([
      ["a", "b"],
      ["a", "c"],
    ]);
    expect(output.proposals[0]).toMatchObject({
      type: "duplicate",
      scope: "flyers",
      subject: "Alex",
      disposition: "suggest",
      evidence: [
        { id: "a", revision: 3, source: entry.source },
        { id: "b", revision: 3, source: entry.source },
      ],
    });
    expect(memories).toEqual(saved);
    expect(JSON.stringify(output)).not.toContain(entry.text);
    expect(review([], { memories: [...memories].reverse() })).toEqual(output);
  });

  test("no consent, no identity and no changes do not inspect evidence", () => {
    const unreadable = {
      get memories() {
        throw new Error("unexpected read");
      },
    };

    for (const overrides of [{ enabled: false }, { changedIds: [] }, { ownerId: "" }]) {
      const input = { enabled: true, ownerId: "owner", changedIds: ["a"], ...overrides };
      const output = reviewChangedMemories(Object.assign(Object.create(unreadable), input));

      expect(output).toEqual({ groupsConsidered: 0, omittedGroups: 0, proposals: [] });
    }
  });

  test("foreign, inactive, ambiguous and different-context records stay outside the packet", () => {
    for (const row of [
      { ownerId: "someone-else" },
      { status: "archived" },
      { status: "erased" },
      { status: "erasing" },
      { status: "superseded" },
      { scope: "other" },
      { subject: "Jo" },
      { kind: "idea" },
    ] as Partial<DreamMemory>[]) {
      expect(review([row]).groupsConsidered).toBe(0);
    }
    expect(
      review([{ id: "a", revision: 4, status: "archived" }, { id: "b" }]).groupsConsidered
    ).toBe(0);
    expect(review([{ id: "b" }, { id: "a", ownerId: "someone-else" }]).groupsConsidered).toBe(1);
  });

  test("independent confirmation is preserved and legacy provenance is never invented", () => {
    const independent = review([{ source: { ...entry.source, messageId: "second" } }]);
    const unknown = review([
      { source: { kind: "legacy", speaker: "unknown" }, scope: undefined, subject: undefined },
    ]);

    expect(independent.proposals[0]?.type).toBe("consolidation");
    expect(unknown.proposals[0]).toMatchObject({
      scope: null,
      subject: null,
      disposition: "clarify",
    });
    expect(unknown.proposals[0]?.evidence[1]?.source.messageId).toBeUndefined();
    expect(unknown.proposals[0]?.evidence[1]?.source.kind).toBe("legacy");
    expect(
      review([{ source: { ...entry.source, speaker: "assistant" } }]).proposals[0]?.disposition
    ).toBe("clarify");
  });

  test("a tool call without a message ID retains the exact call provenance", () => {
    const source = {
      kind: "explicit" as const,
      speaker: "user" as const,
      callId: "call",
      channel: "command",
    };
    const a = { ...entry, source };
    const b = { ...a, id: "b" };
    const proposal = review([], { memories: [a, b] }).proposals[0]!;

    expect(proposal.type).toBe("duplicate");
    expect(proposal.evidence[0]!.source.callId).toBe("call");
    expect(proposal.evidence[0]!.source.messageId).toBeUndefined();
    expect(
      review([], { memories: [a, { ...b, source: { ...source, callId: "other" } }] }).proposals[0]
        ?.type
    ).toBe("consolidation");
  });

  test("short linked exceptions bypass lexical overlap and conflicts are never resolved by age", () => {
    const linked = review([{ text: "That was just for the conference.", relatedIds: ["a"] }]);

    expect(linked.proposals[0]).toMatchObject({ type: "conflict", disposition: "clarify" });
    const rows = [
      { ...entry, attribute: "format" },
      { ...entry, id: "b", attribute: "format", text: "UPPERCASE", recordedAt: "2026-04-05" },
    ];

    expect(review([], { memories: rows }).proposals[0]?.type).toBe("conflict");
    expect(review([], { memories: [{ ...entry, recordedAt: "2009-01-01" }] }).proposals).toEqual(
      []
    );
  });

  test("nonoverlapping periods remain distinct, expiry is evaluated at the date boundary", () => {
    const memories = [
      { ...entry, validUntil: "2026-05-01" },
      { ...entry, id: "b", validFrom: "2026-05-01" },
    ];
    const before = review([], { memories, asOf: "2026-04-30T23:59:59Z" });

    expect(before.proposals).toEqual([]);
    expect(review([], { memories }).proposals).toMatchObject([{ type: "stale", memoryIds: ["a"] }]);
  });

  test("partial review is explicit and independent of input order", () => {
    const many = Array.from({ length: 205 }, (_, i) => ({ id: "neighbor-" + i }));
    const result = review(many);

    expect(result.groupsConsidered).toBeGreaterThan(0);
    expect(result.omittedGroups).toBeGreaterThan(0);
    expect(result.groupsConsidered + result.omittedGroups).toBe(many.length);
    expect(review(many.reverse())).toEqual(result);
  });

  test("date boundaries reject ambiguous or inverted validity metadata", () => {
    for (const interval of [
      { validUntil: "123" },
      { validUntil: "2026-02-31" },
      { validFrom: "2026-04-01", validUntil: "2026-01-01" },
      { validFrom: "2026-01-01", validUntil: "2026-01-01" },
    ]) {
      expect(review([], { memories: [{ ...entry, ...interval }] }).proposals).toEqual([]);
      expect(review([interval]).proposals[0]?.disposition).toBe("clarify");
    }
    const memories = [{ ...entry, validUntil: "2026-05-01T01:00:00+01:00" }];

    expect(review([], { memories }).proposals[0]?.type).toBe("stale");
    expect(review([], { memories, asOf: "yesterday" }).proposals).toEqual([]);
  });

  test("different numeric claims require clarification and inferred and direct statements cannot silently replace each other", () => {
    const memories = [
      { ...entry, text: "Workshop starts at 08:30." },
      { ...entry, id: "b", text: "Workshop starts at 08:45." },
    ];
    expect(review([], { memories }).proposals[0]).toMatchObject({
      type: "conflict",
      disposition: "clarify",
    });
    expect(review([{ source: { ...entry.source, kind: "inferred" } }]).proposals[0]).toMatchObject({
      type: "consolidation",
      disposition: "clarify",
    });
    const anonymous = {
      ...entry,
      source: { kind: "legacy" as const, speaker: "unknown" as const },
      subject: undefined,
      scope: undefined,
    };
    const proposal = review([], { memories: [anonymous, { ...anonymous, id: "b" }] }).proposals[0]!;

    expect(proposal).toMatchObject({
      scope: null,
      subject: null,
      disposition: "clarify",
      memoryIds: ["a", "b"],
    });
    expect(proposal.evidence.map((e) => e.source.kind)).toEqual(["legacy", "legacy"]);
  });

  test("a dense snapshot stays bounded, reports all skipped pairs and visits sparse changes in either direction", () => {
    const memories = Array.from({ length: 3000 }, (_, i) => ({ ...entry, id: "row-" + i }));
    const dense = review([], { memories, changedIds: memories.map(({ id }) => id) });

    expect(dense.groupsConsidered).toBe(128);
    expect(dense.omittedGroups + dense.groupsConsidered).toBe(
      (memories.length * (memories.length - 1)) / 2
    );
    const sparse = memories.map((item, i) => ({ ...item, text: "Unique" + i }));
    const a = sparse.at(-1)!;

    a.text = sparse[0]!.text;
    expect(
      review([], { memories: sparse, changedIds: [a.id] }).proposals.map((p) => p.memoryIds)
    ).toEqual([[a.id, sparse[0]!.id]]);
  });
});
