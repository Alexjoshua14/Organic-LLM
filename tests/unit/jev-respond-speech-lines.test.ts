import { expect, test } from "bun:test";

import { jevRespondSpeechLines } from "@/lib/jev-stage/respond";

test("a typed turn with the Speech toggle keeps the brief wording", () => {
  expect(jevRespondSpeechLines({ speechFriendly: true })).toEqual([
    "The reply will be spoken. Keep its wording brief and conversational.",
  ]);
  expect(jevRespondSpeechLines({})).toEqual([]);
});

test("a live voice turn asks for the explanation itself, not a brief line", () => {
  const [line] = jevRespondSpeechLines({ speechFriendly: true, voiceTurn: true });

  expect(line).toContain("write the explanation itself in the reply");
  expect(line).toContain("without markdown");
  expect(line).not.toContain("brief");
});
