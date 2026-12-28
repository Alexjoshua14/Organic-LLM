import { expect, mock, test } from "bun:test";

import { probeThreadStream } from "@/lib/chat/stream-liveness";

const silent = async () => {
  throw new Error("Timeout waiting for ack");
};
const probe = (deps: Parameters<typeof probeThreadStream>[2]) =>
  probeThreadStream("thread", "stream", deps);

test("a producer that answers is live, whatever the lease says", async () => {
  const stream = new ReadableStream<string>();
  const hasLease = mock(async () => false);

  expect(await probe({ resume: async () => stream, hasLease })).toEqual({ kind: "live", stream });
  expect(hasLease).not.toHaveBeenCalled();
});

test("silence alone is not proof: a current lease keeps the answer unknown", async () => {
  expect(await probe({ resume: silent, hasLease: async () => true })).toEqual({ kind: "unknown" });
  expect(await probe({ resume: silent, hasLease: async () => false })).toEqual({
    kind: "abandoned",
  });
});

test("a finished or unknown stream has ended", async () => {
  for (const gone of [null, undefined])
    expect(await probe({ resume: async () => gone, hasLease: async () => true })).toEqual({
      kind: "ended",
    });
});

test("failing to ask Redis or the lease table is an error, never a death certificate", async () => {
  const down = async () => {
    throw new Error("Connection unavailable");
  };

  expect(probe({ resume: down, hasLease: async () => false })).rejects.toThrow("Connection");
  expect(probe({ resume: silent, hasLease: down })).rejects.toThrow("Connection");
});

test("a check that never settles ends, and a late answer is released", async () => {
  let answer!: (stream: ReadableStream<string>) => void;
  const cancel = mock(() => {});
  const result = await probe({
    silentAfterMs: 5,
    resume: () => new Promise((resolve) => (answer = resolve)),
    hasLease: async () => true,
  });

  expect(result).toEqual({ kind: "unknown" });
  answer(new ReadableStream<string>({ cancel }));
  await Bun.sleep(0);
  expect(cancel).toHaveBeenCalledTimes(1);
});
