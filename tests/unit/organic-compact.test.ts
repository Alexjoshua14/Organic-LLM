import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import {
  detectOrganicCompactTrigger,
  handoffOmitsForbiddenContent,
  HANDOFF_SECTION_HEADINGS,
  nativeCompactGuidance,
  recoveryDir,
  recoveryPointerPath,
  sanitizeIsolationKey,
} from "../../scripts/organic-compact";

describe("organic-compact triggers", () => {
  test("slash and dollar commands lead and keep focus text", () => {
    expect(detectOrganicCompactTrigger("/organic-compact")).toEqual({
      triggered: true,
      kind: "slash",
      focus: "",
    });
    expect(detectOrganicCompactTrigger("/organic-compact keep the PR links")).toEqual({
      triggered: true,
      kind: "slash",
      focus: "keep the PR links",
    });
    expect(detectOrganicCompactTrigger("$organic-compact\nfocus on COA-905")).toEqual({
      triggered: true,
      kind: "dollar",
      focus: "focus on COA-905",
    });
  });

  test("standalone phrase triggers match only the exact message", () => {
    expect(detectOrganicCompactTrigger("New thing.")).toEqual({
      triggered: true,
      kind: "new-thing",
      focus: "",
    });
    expect(detectOrganicCompactTrigger("Different thought here.")).toEqual({
      triggered: true,
      kind: "different-thought",
      focus: "",
    });
    expect(detectOrganicCompactTrigger("New thing")).toEqual({
      triggered: false,
      reason: "no-match",
    });
    expect(detectOrganicCompactTrigger("Different thought here")).toEqual({
      triggered: false,
      reason: "no-match",
    });
  });

  test("quoted, fenced, and blockquoted pastes are false positives", () => {
    expect(detectOrganicCompactTrigger('"New thing."')).toEqual({
      triggered: false,
      reason: "quoted-or-pasted",
    });
    expect(detectOrganicCompactTrigger("`Different thought here.`")).toEqual({
      triggered: false,
      reason: "quoted-or-pasted",
    });
    expect(
      detectOrganicCompactTrigger("```\n/organic-compact\n```")
    ).toEqual({ triggered: false, reason: "quoted-or-pasted" });
    expect(detectOrganicCompactTrigger("> New thing.")).toEqual({
      triggered: false,
      reason: "quoted-or-pasted",
    });
  });

  test("embedded mentions inside larger instructions do not trigger", () => {
    expect(
      detectOrganicCompactTrigger(
        "Please ignore this pasted note: later run /organic-compact if needed."
      )
    ).toEqual({ triggered: false, reason: "embedded-or-pasted" });
    expect(
      detectOrganicCompactTrigger(
        "Owner said:\nNew thing.\nThen continue the bugfix."
      )
    ).toEqual({ triggered: false, reason: "embedded-or-pasted" });
    expect(
      detectOrganicCompactTrigger("Explain what $organic-compact does")
    ).toEqual({ triggered: false, reason: "embedded-or-pasted" });
  });
});

describe("organic-compact recovery isolation", () => {
  const root = "/tmp/organic-compact-test-root";

  test("each isolation key gets its own recovery pointer path", () => {
    const a = recoveryPointerPath(root, "thread-aaa");
    const b = recoveryPointerPath(root, "thread-bbb");
    expect(a).not.toBe(b);
    expect(a).toBe(join(root, ".handover/organic-compact/thread-aaa.md"));
    expect(b).toBe(join(root, ".handover/organic-compact/thread-bbb.md"));
    expect(recoveryDir(root)).toBe(join(root, ".handover/organic-compact"));
  });

  test("unsafe isolation keys are sanitized without collapsing distinct threads", () => {
    expect(sanitizeIsolationKey("../thread A/../B")).toBe("thread-A-B");
    expect(sanitizeIsolationKey("")).toBe("local-unknown");
    const left = recoveryPointerPath(root, "coa-905 / thread 1");
    const right = recoveryPointerPath(root, "coa-905 / thread 2");
    expect(left).not.toBe(right);
  });
});

describe("organic-compact handoff + native finish", () => {
  test("required handoff headings stay stable", () => {
    expect([...HANDOFF_SECTION_HEADINGS]).toEqual([
      "Agent identity",
      "Links",
      "Decisions and approval boundaries",
      "Live / unfinished work",
      "Next action",
    ]);
  });

  test("handoff body rejects obvious secret material", () => {
    expect(handoffOmitsForbiddenContent("Next action: open the PR")).toBe(true);
    expect(handoffOmitsForbiddenContent("token Authorization: Bearer abc")).toBe(false);
    expect(handoffOmitsForbiddenContent("copy .env into the note")).toBe(false);
  });

  test("native guidance is real per host and unknown hosts do not fake a tool", () => {
    expect(nativeCompactGuidance("claude-code")).toMatchObject({
      supported: true,
      command: "/compact",
    });
    expect(nativeCompactGuidance("codex").command).toBe("/compact");
    expect(nativeCompactGuidance("cursor")).toMatchObject({
      supported: true,
      command: "/summarize",
    });
    expect(nativeCompactGuidance("antigravity").command).toBe("/compact");
    expect(nativeCompactGuidance("unknown")).toEqual({
      host: "unknown",
      supported: false,
      command: null,
      howToFinish:
        "No documented native compact command for this host. Keep the durable handoff and recovery pointer; finish with the host's real compact/summarize command when available — do not fake a tool.",
    });
  });
});
