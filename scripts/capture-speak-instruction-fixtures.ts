/**
 * Re-captures the Speak Realtime instruction pins in `tests/fixtures/speak-realtime-instructions/`
 * from `buildSpeakRealtimeInstructions`. Changing Speak's prompt is a product decision: run this
 * only after making one on purpose, and say so in the PR. See `tests/fixtures/README.md`.
 *
 *   bun scripts/capture-speak-instruction-fixtures.ts --check <substitutions.json>
 *   bun scripts/capture-speak-instruction-fixtures.ts --check <substitutions.json> --write
 *
 * `<substitutions.json>` is an array of `[before, after]` string pairs: the exact edits the change
 * made to Speak's text. `--check` undoes them on every new output and requires each result to hash
 * to the pinned value, proving nothing else moved across all combinations. `--write` then replaces
 * the pins. Without `--check`, `--write` refuses to run.
 */
import { join } from "node:path";

import { buildSpeakRealtimeInstructions } from "@/lib/system-prompt/speak-realtime";

import {
  hashSpeakInstructions,
  SPEAK_GOLDEN_CASES,
  speakInstructionCases,
} from "../tests/helpers/speak-instruction-cases";

const FIXTURES = join(import.meta.dir, "../tests/fixtures/speak-realtime-instructions");

function argAfter(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);

  return index < 0 ? undefined : process.argv[index + 1];
}

const checkPath = argAfter("--check");
const write = process.argv.includes("--write");

if (!checkPath) {
  console.error("Pass --check <substitutions.json> so the re-capture proves what changed.");
  process.exit(1);
}

const substitutions = (await Bun.file(checkPath).json()) as Array<[string, string]>;
const pinned = (await Bun.file(join(FIXTURES, "sha256.json")).json()) as Record<string, string>;
const cases = speakInstructionCases();
const hashes: Record<string, string> = {};
const unexplained: string[] = [];
const unused = new Set(substitutions.map(([, after]) => after));

for (const { key, modalities, options } of cases) {
  const text = buildSpeakRealtimeInstructions(modalities, options);
  let restored = text;

  for (const [before, after] of substitutions) {
    if (restored.includes(after)) unused.delete(after);
    restored = restored.replaceAll(after, before);
  }
  if (hashSpeakInstructions(restored) !== pinned[key]) unexplained.push(key);
  hashes[key] = hashSpeakInstructions(text);
}

if (unexplained.length > 0) {
  console.error(`Changes beyond the listed substitutions in ${unexplained.length} case(s):`);
  for (const key of unexplained) console.error(`  ${key}`);
  process.exit(1);
}
if (unused.size > 0) {
  console.error(`Substitutions never applied: ${[...unused].map((s) => JSON.stringify(s.slice(0, 60))).join(", ")}`);
  process.exit(1);
}
console.log(`All ${cases.length} cases differ from the pins only by the listed substitutions.`);

if (!write) process.exit(0);

await Bun.write(join(FIXTURES, "sha256.json"), `${JSON.stringify(hashes, null, 2)}\n`);
for (const { file, key } of SPEAK_GOLDEN_CASES) {
  const match = cases.find((candidate) => candidate.key === key);

  if (!match) throw new Error(`Golden case is not in the matrix: ${key}`);
  await Bun.write(join(FIXTURES, file), buildSpeakRealtimeInstructions(match.modalities, match.options));
}
console.log(`Wrote sha256.json and ${SPEAK_GOLDEN_CASES.length} golden files.`);
