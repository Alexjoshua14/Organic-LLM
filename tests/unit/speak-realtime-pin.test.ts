import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { buildSpeakRealtimeInstructions } from "@/lib/system-prompt/speak-realtime";

import {
  hashSpeakInstructions,
  SPEAK_GOLDEN_CASES,
  speakInstructionCases,
} from "../helpers/speak-instruction-cases";

/**
 * Speak's Realtime instructions are a prompt-cache prefix and a tuned voice contract. Jev's voice
 * shares pieces of this builder, so a change meant for Jev must not move a byte of Speak's own
 * output. The fixtures are the deliberately captured current output (last re-captured 2026-12-09
 * for adaptive spoken length); see `tests/fixtures/README.md` for how to re-capture.
 */
const FIXTURES = join(import.meta.dir, "../fixtures/speak-realtime-instructions");

describe("Speak Realtime instructions stay byte-for-byte unchanged", () => {
  const cases = speakInstructionCases();

  test("the case matrix has no duplicate keys", () => {
    expect(new Set(cases.map(({ key }) => key)).size).toBe(cases.length);
  });

  test("the fixture covers exactly the case matrix", async () => {
    const hashes = (await Bun.file(join(FIXTURES, "sha256.json")).json()) as Record<string, string>;

    expect(Object.keys(hashes).sort()).toEqual(cases.map(({ key }) => key).sort());
  });

  test("every combination hashes to its captured output", async () => {
    const hashes = (await Bun.file(join(FIXTURES, "sha256.json")).json()) as Record<string, string>;
    const drifted = cases
      .filter(
        ({ key, modalities, options }) =>
          hashSpeakInstructions(buildSpeakRealtimeInstructions(modalities, options)) !== hashes[key]
      )
      .map(({ key }) => key);

    expect(drifted).toEqual([]);
  });

  for (const { file, key } of SPEAK_GOLDEN_CASES) {
    test(`${file} matches its captured text`, async () => {
      const matching = cases.find((candidate) => candidate.key === key);

      if (!matching) throw new Error(`Golden case is not in the matrix: ${key}`);

      const expected = await Bun.file(join(FIXTURES, file)).text();
      const actual = buildSpeakRealtimeInstructions(matching.modalities, matching.options);

      expect(actual).toBe(expected);
    });
  }
});
