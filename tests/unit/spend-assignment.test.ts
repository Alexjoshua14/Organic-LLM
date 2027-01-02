import { describe, expect, test } from "bun:test";

import { assignmentBinding, assignmentReservations } from "@/lib/spend-guard/assignments";
import { createMemorySpendStore, createSpendGuard } from "@/lib/spend-guard/guard";
import { SPEND_POLICY } from "@/lib/spend-guard/policy";

const request = {
  goalId: "synthetic-assignment",
  modelId: "openai/gpt-6.2-astra",
  estimatedInputTokens: 2000,
  maxOutputTokensPerStep: 4000,
  estimatedColdCostUsd: 0.176,
  ceilingUsd: 0.25,
};
const binding = assignmentBinding(request.goalId, request.modelId);
const single = { inputMicros: 50_000, outputMicrosPerToken: 40, maxOutputTokens: 4000 };

function setup() {
  const store = createMemorySpendStore();
  let now = 0;
  const options = { now: () => now, sleep: async () => {}, store };
  const dispatcher = createSpendGuard(options);
  const worker = createSpendGuard(options);

  return {
    dispatcher,
    worker,
    port: assignmentReservations("owner", dispatcher),
    advance: (ms: number) => {
      now += ms;
    },
    snapshot: async () => (await worker.readSpendStatus("owner")).snapshot,
  };
}

describe("spend across dispatch and provider execution", () => {
  test("only one instance can fund an assignment, without charging or pacing the queue", async () => {
    const { port, worker, snapshot } = setup();
    const choices = await Promise.all([
      port.reserve(request),
      assignmentReservations("owner", worker).reserve(request),
    ]);
    const granted = choices.filter((result) => result.ok);
    expect(granted).toHaveLength(1);
    const grant = granted[0]!;
    expect(grant.reservedUsd).toBe(0.275);
    expect(await snapshot()).toMatchObject({
      availableMicros: 4_725_000,
      rollingMicros: 0,
      heldMicros: 275_000,
    });
    const other = await worker.reserveSpend("owner", { ...single, inputMicros: 250_000 });

    await worker.settleSpend("owner", other.holdId, { kind: "released" });
    await port.release(grant.reservationId);
    await port.release(grant.reservationId);
    expect((await snapshot()).availableMicros).toBe(5_000_000);
  });

  test("a queue hold funds only its owner, goal and model, across steps, with no double debit", async () => {
    const { port, worker, snapshot } = setup();
    const reservation = await port.reserve(request);
    if (!reservation.ok) throw new Error(reservation.error);
    const { reservationId } = reservation;
    const call = { ...single, assignment: { reservationId, binding } };

    await expect(worker.reserveSpend("another", call)).rejects.toThrow("spend_limit");
    for (const wrong of [
      assignmentBinding("different", request.modelId),
      assignmentBinding(request.goalId, "typesafe-ai/jev"),
    ]) {
      await expect(
        worker.reserveSpend("owner", { ...single, assignment: { reservationId, binding: wrong } })
      ).rejects.toThrow("spend_limit");
      expect(await worker.releaseAssignment("owner", reservationId, wrong)).toBe(false);
    }
    const first = await worker.reserveSpend("owner", call);

    await expect(worker.reserveSpend("owner", call)).rejects.toThrow("spend_limit");
    expect((await snapshot()).availableMicros).toBe(4_725_000);
    await worker.settleSpend("owner", first.holdId, { kind: "completed", actualMicros: 20_000 });
    expect((await snapshot()).availableMicros).toBe(4_725_000);
    const second = await worker.reserveSpend("owner", call);
    await worker.settleSpend("owner", second.holdId, { kind: "completed", actualMicros: 30_000 });
    await worker.releaseAssignment("owner", reservationId, binding);
    expect(await snapshot()).toMatchObject({
      availableMicros: 4_950_000,
      heldMicros: 0,
      rollingMicros: 50_000,
    });
    await expect(worker.reserveSpend("owner", call)).rejects.toThrow("spend_limit");
  });

  test("unsent assignments expire, lost provider responses stay charged", async () => {
    const { port, worker, snapshot, advance } = setup();
    const reserved = await port.reserve(request);
    if (!reserved.ok) throw new Error(reserved.error);
    const second = await port.reserve({ ...request, goalId: "another" });
    expect(second.ok).toBe(true);

    const sent = await worker.reserveSpend("owner", {
      ...single,
      assignment: { reservationId: reserved.reservationId, binding },
    });
    advance(SPEND_POLICY.holdTtlMs + 1);
    expect(await snapshot()).toMatchObject({ heldMicros: 0, rollingMicros: sent.reservedMicros });
  });

  test("an impossible cold call and an unfunded queue are both refused", async () => {
    const { port, snapshot } = setup();
    expect((await port.reserve({ ...request, estimatedInputTokens: 40_000 })).ok).toBe(false);
    expect((await port.reserve({ ...request, ceilingUsd: 5.01 })).ok).toBe(false);
    expect((await snapshot()).heldMicros).toBe(0);
  });
});
