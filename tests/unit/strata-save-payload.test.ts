import { expect, test } from "bun:test";

import {
  decodeStrataChanges,
  encodeStrataChanges,
  StrataSaveTooLarge,
} from "@/lib/strata/save-payload";
import type { StrataChanges } from "@/lib/strata/save-queue";

const pageId = "00000000-0000-4000-8000-000000000065";
const body = Array.from(
  { length: 6000 },
  (_, i) => `潮汐の観測 ${i}。満潮の海岸の温度を記録する。\n`
)
  .join("")
  .slice(0, 119900);
function fixture(): StrataChanges {
  return {
    pageId,
    title: "Intertidal atlas",
    sections: [
      {
        key: "raw_text",
        content: body,
        contentJson: {
          textSources: [{ body }],
          notepadBlocksByNoteId: { note: [{ type: "text", text: body }] },
          generationContext: { lastGeneratedRawText: body },
        },
      },
      { key: "elaborated", content: "A synthetic reading.", contentJson: null },
    ],
  };
}

test("small edits preserve the existing server action payload", async () => {
  const changes = { pageId, sections: [], title: "New name" };
  expect(await encodeStrataChanges(changes)).toBe(changes);
  expect(await decodeStrataChanges(changes)).toBe(changes);
});
test("large multilingual edits survive one action and keep all section fields", async () => {
  const changes = fixture();
  expect(body.length).toBeLessThanOrEqual(120_000);
  expect(new Blob([JSON.stringify(changes)]).size).toBeGreaterThan(1024 * 1024);
  const payload = await encodeStrataChanges(changes);
  expect(payload).toBeInstanceOf(Blob);
  expect((payload as Blob).size).toBeLessThan(960 * 1024);
  expect(await decodeStrataChanges(payload)).toEqual(changes);
});
test("reject corrupt and oversized changes before persistence", async () => {
  await expect(decodeStrataChanges(new Blob(["broken"]))).rejects.toThrow();
  await expect(decodeStrataChanges(new Blob([new Uint8Array(1024 * 1024)]))).rejects.toThrow(
    StrataSaveTooLarge
  );
  const changes = fixture();
  changes.sections[0].content = "a".repeat(4 * 1024 * 1024);
  await expect(encodeStrataChanges(changes)).rejects.toThrow(StrataSaveTooLarge);
  const raw = new Blob([JSON.stringify(changes)]);
  const packed = await new Response(raw.stream().pipeThrough(new CompressionStream("gzip"))).blob();
  await expect(decodeStrataChanges(packed)).rejects.toThrow(StrataSaveTooLarge);
});
