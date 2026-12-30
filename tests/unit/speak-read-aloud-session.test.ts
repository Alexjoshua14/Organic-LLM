import { describe, expect, test } from "bun:test";

import {
  IDLE_READ_ALOUD,
  readAloudStatusLine,
  readAloudTransition,
  type ReadAloudEvent,
  type ReadAloudSession,
} from "@/lib/speak/read-aloud-session";

function run(events: ReadAloudEvent[], from: ReadAloudSession = IDLE_READ_ALOUD) {
  const commands: unknown[] = [];
  let session = from;

  for (const event of events) {
    const step = readAloudTransition(session, event);

    session = step.session;
    if (step.command) commands.push(step.command);
  }

  return { session, commands };
}

const THREE = ["One.", "Two.", "Three."];

describe("read-aloud session", () => {
  test("start prepares the first passage and asks for it", () => {
    const { session, commands } = run([{ type: "start", passages: THREE }]);

    expect(session.phase).toBe("preparing");
    expect(session.index).toBe(0);
    expect(commands).toEqual([{ type: "speak", index: 0, text: "One." }]);
    expect(readAloudStatusLine(session)).toBe("Preparing passage 1 of 3…");
  });

  test("a second start while one is loading is ignored (no second synthesis)", () => {
    const { commands } = run([
      { type: "start", passages: THREE },
      { type: "start", passages: THREE },
    ]);

    expect(commands).toHaveLength(1);
  });

  test("empty text never starts", () => {
    const { session, commands } = run([{ type: "start", passages: ["  ", ""] }]);

    expect(session).toEqual(IDLE_READ_ALOUD);
    expect(commands).toEqual([]);
  });

  test("passages advance on ended and finish after the last", () => {
    const { session, commands } = run([
      { type: "start", passages: THREE },
      { type: "audio-playing" },
      // Browsers fire pause just before ended.
      { type: "audio-paused" },
      { type: "audio-ended" },
      { type: "audio-playing" },
      { type: "audio-ended" },
      { type: "audio-playing" },
      { type: "audio-ended" },
    ]);

    expect(commands).toEqual([
      { type: "speak", index: 0, text: "One." },
      { type: "speak", index: 1, text: "Two." },
      { type: "speak", index: 2, text: "Three." },
      { type: "halt" },
    ]);
    expect(session.phase).toBe("idle");
    expect(session.finished).toBe(true);
    expect(readAloudStatusLine(session)).toBe("Finished reading.");
  });

  test("pause and resume follow the element, with Stop available throughout", () => {
    let { session } = run([{ type: "start", passages: THREE }, { type: "audio-playing" }]);

    expect(readAloudStatusLine(session)).toBe("Reading passage 1 of 3");
    session = readAloudTransition(session, { type: "audio-paused" }).session;
    expect(session.phase).toBe("paused");
    expect(readAloudStatusLine(session)).toBe("Paused on passage 1 of 3");
    session = readAloudTransition(session, { type: "audio-playing" }).session;
    expect(session.phase).toBe("playing");
  });

  test("stop from any active phase halts and returns to idle", () => {
    for (const lead of [
      [],
      [{ type: "audio-playing" }],
      [{ type: "audio-playing" }, { type: "audio-paused" }],
      [{ type: "audio-failed", error: { kind: "network" } }],
    ] as ReadAloudEvent[][]) {
      const { session, commands } = run([
        { type: "start", passages: THREE },
        ...lead,
        { type: "stop" },
      ]);

      expect(session).toEqual(IDLE_READ_ALOUD);
      expect(commands.at(-1)).toEqual({ type: "halt" });
    }
  });

  test("audio that plays with no session is silenced, not shown as idle", () => {
    const { session, commands } = run([{ type: "audio-playing" }]);

    expect(session.phase).toBe("idle");
    expect(commands).toEqual([{ type: "silence" }]);
  });

  test("a failure on passage 2 keeps the place, and retry asks for that passage again", () => {
    const failed = run([
      { type: "start", passages: THREE },
      { type: "audio-playing" },
      { type: "audio-ended" },
      { type: "audio-failed", error: { kind: "playback" } },
      { type: "audio-failed", error: { kind: "http", httpStatus: 429 } },
    ]).session;

    expect(failed.phase).toBe("error");
    expect(failed.index).toBe(1);
    expect(failed.failure).toBe("http");
    expect(readAloudStatusLine(failed)).toBe(
      "You've reached the read-aloud limit for now. Try again later."
    );

    const retried = readAloudTransition(failed, { type: "retry" });

    expect(retried.session.phase).toBe("preparing");
    expect(retried.command).toEqual({ type: "speak", index: 1, text: "Two." });
  });

  test("a later generic element error does not overwrite a specific failure", () => {
    const { session } = run([
      { type: "start", passages: THREE },
      { type: "audio-failed", error: { kind: "network" } },
      { type: "audio-failed", error: { kind: "playback" } },
    ]);

    expect(session.failure).toBe("network");
    expect(readAloudStatusLine(session)).toBe(
      "The connection dropped while preparing passage 1 of 3. Try again."
    );
  });

  test("blocked autoplay pauses with Play offered instead of failing", () => {
    const { session } = run([
      { type: "start", passages: ["Only one."] },
      { type: "audio-failed", error: { kind: "playback-blocked" } },
    ]);

    expect(session.phase).toBe("paused");
    expect(session.blocked).toBe(true);
    expect(readAloudStatusLine(session)).toBe("Ready. Press Play to listen.");
  });

  test("a pause while preparing is not the listener pausing", () => {
    const { session } = run([{ type: "start", passages: THREE }, { type: "audio-paused" }]);

    expect(session.phase).toBe("preparing");
  });

  test("single passages use plain labels", () => {
    const { session } = run([{ type: "start", passages: ["Hello."] }, { type: "audio-playing" }]);

    expect(readAloudStatusLine(session)).toBe("Reading aloud");
  });
});
