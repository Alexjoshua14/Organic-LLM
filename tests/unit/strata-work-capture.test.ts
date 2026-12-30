import type { UIMessage } from "ai";

import { expect, test } from "bun:test";
import { buildStrataPageDefaults } from "@/lib/schemas/strata";
import { workFromSection, type Clip } from "@/lib/strata/work/document";
import { captureReply, attachCapture, recipeExcerpt } from "@/lib/strata/work/capture";
import { originHref, removeClip, workSources } from "@/lib/strata/work/sources";
import { generationSnapshot } from "@/lib/strata/editor-document";

const recipe = {
  title: "Noodle night",
  ingredients: [{ name: "Stock", note: "Unsalted" }],
  steps: ["Heat."],
};
const clip: Clip = {
  id: crypto.randomUUID(),
  title: "Test",
  body: "Keep only this",
  links: [],
  origin: { kind: "rabbit", sessionId: "session-1", nodeId: "branch&x=y" },
};

test("only rendered recipe data and safe result links are offered for capture", () => {
  const message: UIMessage = {
    id: "message-1",
    role: "assistant",
    parts: [
      { type: "reasoning", text: "Private reasoning" },
      {
        type: "tool-render_gen_ui",
        toolCallId: "r",
        state: "output-available",
        input: { secret: "Private input" },
        output: { block: { type: "recipe-card", version: 1, ...recipe } },
      },
      { type: "source-url", sourceId: "a", url: "https://example.org/test" },
      { type: "source-url", sourceId: "b", url: "javascript:alert(1)" },
      { type: "source-url", sourceId: "c", url: "https://user:pass@example.org/test" },
    ],
  };
  const result = captureReply("thread-1", message, "Rendered excerpt");
  expect(result.recipes).toEqual([recipe]);
  expect(recipeExcerpt(result.recipes![0]!)).toContain("Unsalted");
  expect(result.links).toHaveLength(1);
  expect(JSON.stringify(result)).not.toContain("Private");
  expect(originHref(result.origin)).toBe("/chat/thread-1#message-message-1");
});

test("linking excerpts is idempotent and never silently feeds Strata generation or replaces a draft", () => {
  const initial = buildStrataPageDefaults("id", "Page", "owner");
  const next = attachCapture(initial, clip, recipe);
  expect(attachCapture(next, clip)).toBe(next);
  expect(() => attachCapture(next, { ...clip, body: "Now changed" })).toThrow("earlier copy");
  expect(generationSnapshot(next.sections)).toEqual(generationSnapshot(initial.sections));
  expect(() => attachCapture(next, { ...clip, id: crypto.randomUUID() }, recipe)).toThrow(
    "already has a draft"
  );
  expect(workFromSection(initial.sections.refined_text)).toBeUndefined();
  const work = workFromSection(next.sections.refined_text)!;
  expect(work.draft?.sourceIds).toEqual([clip.id]);
  expect(workSources(next.sections, work.clips)[0]!.type).toBe("Rabbit Hole");
  expect(originHref(clip.origin)).toBe("/rabbitholes?sessionId=session-1&nodeId=branch%26x%3Dy");
  expect(removeClip(work, clip.id).draft?.sourceIds).toEqual([]);
});

test("a removed excerpt and its evidence cannot be restored by reopening a version", () => {
  const next = attachCapture(buildStrataPageDefaults("id", "Test"), clip, recipe);
  const work = workFromSection(next.sections.refined_text)!;
  const version = {
    ...work.draft!,
    id: crypto.randomUUID(),
    keptAt: 100,
    evidence: [{ sourceId: clip.id, quote: clip.body, note: "linked" }],
  };
  expect(JSON.stringify(removeClip({ ...work, versions: [version] }, clip.id))).not.toContain(
    clip.body
  );
});

test("copying the structured recipe alone leaves out a source URL until explicitly selected", () => {
  const url = "https://example.org/source";
  const fromWeb = { ...recipe, sourceUrl: url };
  const page = buildStrataPageDefaults("id", "Test");
  const recipeOnly = attachCapture(page, clip, fromWeb);
  expect(JSON.stringify(recipeOnly)).not.toContain(url);
  const allowed = attachCapture(page, { ...clip, links: [{ url, title: "Link" }] }, fromWeb);
  const saved = workFromSection(allowed.sections.refined_text);
  expect(saved?.draft?.artifact).toMatchObject({ kind: "recipe", recipe: { sourceUrl: url } });
});
