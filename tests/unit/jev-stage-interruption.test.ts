import { expect, test } from "bun:test";

import {
  codedTurnKind,
  droppedTurnKind,
  formatJevStageElapsed,
  interruptionNeedsAction,
  interruptionPlaceholder,
  interruptionStatus,
  newJevStageInterruption,
} from "@/lib/jev-stage/interruption";

const base = { requestId: "request", message: "What is the premise?", startedAt: 0 };

test("a connection that drops before any response opened didn't reach Jev", () => {
  expect(droppedTurnKind(false)).toBe("unsent");
  expect(droppedTurnKind(true)).toBe("checking");
});

test("a coded stream error decides between checking, Send again and an ordinary error", () => {
  expect(codedTurnKind("turn_running")).toBe("checking");
  expect(codedTurnKind("stage_busy")).toBe("unsent");
  expect(codedTurnKind(undefined)).toBeNull();
});

test("each kind says what happened and what the composer is for", () => {
  const unsent = newJevStageInterruption({ ...base, kind: "unsent" });
  const checking = newJevStageInterruption({ ...base, kind: "checking" });
  const running = newJevStageInterruption({ ...base, kind: "checking", stillRunning: true });
  const expired = newJevStageInterruption({ ...base, kind: "expired" });

  expect(interruptionStatus(unsent)).toBe("Didn’t reach Jev");
  expect(interruptionStatus(checking, 42_000)).toBe("Reply is still coming · checking · 42s");
  expect(interruptionStatus(running, 65_000)).toBe(
    "Jev is still working on this · checking · 1m 05s"
  );
  expect(interruptionStatus(expired)).toBe("No reply came through");
  expect(interruptionStatus({ ...unsent, resending: true })).toBe("Sending again");

  expect(interruptionPlaceholder(unsent)).toBe("Press Send again, or type a new message…");
  expect(interruptionPlaceholder(expired)).toBe(interruptionPlaceholder(unsent));
  expect(interruptionPlaceholder(checking)).toContain("still replying");
});

test("only a turn that is not being checked or resent needs the person to act", () => {
  expect(interruptionNeedsAction(newJevStageInterruption({ ...base, kind: "unsent" }))).toBe(true);
  expect(interruptionNeedsAction(newJevStageInterruption({ ...base, kind: "expired" }))).toBe(true);
  expect(interruptionNeedsAction(newJevStageInterruption({ ...base, kind: "checking" }))).toBe(
    false
  );
  expect(
    interruptionNeedsAction({
      ...newJevStageInterruption({ ...base, kind: "unsent" }),
      resending: true,
    })
  ).toBe(false);
});

test("elapsed time reads in seconds, then minutes, and never goes negative", () => {
  expect(formatJevStageElapsed(-5)).toBe("0s");
  expect(formatJevStageElapsed(59_999)).toBe("59s");
  expect(formatJevStageElapsed(600_000)).toBe("10m 00s");
});
