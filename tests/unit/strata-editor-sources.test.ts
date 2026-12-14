import { describe, expect, test } from "bun:test";

import {
  buildDefaultStrataSections,
  STRATA_TEXT_SOURCES_MAX,
  STRATA_TEXT_SOURCE_BODY_MAX,
} from "@/lib/schemas/strata";
import { blocksForSource, editSources, newSource, readSources } from "@/lib/strata/editor-sources";
import { createTextBlock } from "@/lib/strata/notepad-blocks";

const blank = buildDefaultStrataSections().raw_text;
describe("Strata source editing", () => {
  test("opens legacy plain text without creating a replacement note or losing the original", () => {
    const raw = {
      ...blank,
      content: "Capture from home",
      contentJson: { sourceComposerSettings: { toolMemory: true } },
    };
    const collection = readSources(raw);
    expect(collection.nodes.length).toBe(1);
    const source = collection.nodes[0]!;
    const block = blocksForSource(source, collection)[0];
    expect(block).toMatchObject({ type: "text", text: "Capture from home" });
    const result = editSources(raw, collection, { type: "edit", source, title: "First note" });
    if ("error" in result) throw new Error(result.error);
    expect(result.raw.content).toContain("Capture from home");
    expect(result.raw.contentJson?.sourceComposerSettings).toEqual({ toolMemory: true });
    expect(raw.content).toBe("Capture from home");
  });
  test("clipboard and typing write one consistent source, preserving whitespace in the editable block", () => {
    const source = newSource("user_text", "Journal");
    const blocks = [createTextBlock("Before"), createTextBlock("After\n")];
    const result = editSources(blank, readSources(blank), { type: "edit", source, blocks });
    if ("error" in result) throw new Error(result.error);
    const reloaded = readSources(result.raw);
    expect(reloaded.nodes).toHaveLength(1);
    expect(reloaded.nodes[0]?.body).toBe("Before\n\nAfter");
    expect(result.raw.content).toContain("Before\n\nAfter");
    expect(blocksForSource(reloaded.nodes[0]!, reloaded)).toEqual(blocks);
    const renamed = editSources(result.raw, result.collection, {
      type: "edit",
      source,
      title: "Renamed",
    });
    if ("error" in renamed) throw new Error(renamed.error);
    expect(renamed.raw.content).toContain("After");
    const removed = editSources(renamed.raw, renamed.collection, { type: "remove", id: source.id });
    if ("error" in removed) throw new Error(removed.error);
    expect(removed.raw.content).toBe("");
    expect(readSources(removed.raw)).toEqual({ nodes: [], blocks: {} });
  });
  test("moving a source changes the generation order without changing the other blocks", () => {
    const nodes = [newSource("file", "First", "a"), newSource("url", "Second", "b")];
    const added = editSources(blank, readSources(blank), { type: "append", nodes });
    if ("error" in added) throw new Error(added.error);
    const moved = editSources(added.raw, added.collection, {
      type: "move",
      id: nodes[1]!.id,
      offset: -1,
    });
    if ("error" in moved) throw new Error(moved.error);
    expect(moved.raw.content.startsWith("--- Source 1: Second")).toBe(true);
    expect(added.raw.content.startsWith("--- Source 1: First")).toBe(true);
    expect(moved.collection.nodes[0]).toBe(nodes[1]!);
  });
  test("rejects overflow instead of silently clipping content or dropping sources", () => {
    const current = readSources(blank);
    const long = newSource("file", "Too long", "x".repeat(STRATA_TEXT_SOURCE_BODY_MAX));
    expect(editSources(blank, current, { type: "append", nodes: [long] })).toHaveProperty("error");
    expect(
      editSources(blank, current, {
        type: "append",
        nodes: Array.from({ length: STRATA_TEXT_SOURCES_MAX + 1 }, () =>
          newSource("clipboard", "test", "ok")
        ),
      })
    ).toHaveProperty("error");
    expect(current.nodes).toHaveLength(0);
  });
  test("stale blocks never replace newer plain-text edits", () => {
    const node = newSource("user_text", "First", "changed");
    const blocks = { [node.id]: [createTextBlock("stale")] };
    expect(blocksForSource(node, { nodes: [node], blocks })[0]).toMatchObject({ text: "changed" });
  });
});
