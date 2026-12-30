import { expect, test } from "bun:test";

import {
  blankArtifact,
  studyRects,
  studySvg,
  suggestedSeconds,
  timerLabel,
} from "@/lib/strata/work/artifacts";

test("the two perceived colors and the continuous proof share a single paint value", () => {
  const a = blankArtifact("study");
  if (a.kind !== "study") throw new Error("Wrong kind");
  const study = { ...a.study, title: "<script>", notes: "private note" };
  const separate = studyRects(study);
  expect(separate[2]!.fill).toEqual(separate[3]!.fill);
  const joined = studyRects(study, true);
  expect(joined).toHaveLength(3);
  expect(joined[2]!.width).toEqual(separate[2]!.width + 100);
  expect(joined[2]!.fill).toEqual(separate[2]!.fill);
  expect(studySvg(study)).not.toContain("<script>");
  expect(studySvg(study)).not.toContain("private note");
  expect(() => studySvg({ ...study, left: "url(file:///secret)" })).toThrow();
});

test("pre-fill a single clear duration, leave ranges and ambiguous steps for the cook", () => {
  expect(suggestedSeconds("Wait 1.5 minutes.")).toBe(90);
  expect(suggestedSeconds("Poach for 40 seconds.")).toBe(40);
  expect(suggestedSeconds("Wait 2 to 3 hours")).toBeUndefined();
  expect(suggestedSeconds("Wait 3–6 mins")).toBeUndefined();
  expect(suggestedSeconds("Wait 1/2 hour")).toBeUndefined();
  expect(suggestedSeconds("Wait 1 hour 20 minutes")).toBeUndefined();
  expect(suggestedSeconds("Twirl twice.")).toBeUndefined();
  expect(timerLabel(3600100)).toBe("1:00:01");
});
