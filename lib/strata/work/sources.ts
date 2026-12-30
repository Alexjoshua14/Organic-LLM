import type { Clip, Draft, WorkDocument } from "./document";
import type { StrataPageWithSections } from "@/lib/schemas/strata";

import { httpUrl } from "@/lib/schemas/gen-ui/shared";
import { parseTextSourcesFromContentJson, webSourceGap } from "@/lib/strata/text-sources";

export type WorkSource = {
  id: string;
  title: string;
  text: string;
  type:
    | "Memory copy"
    | "Conversation"
    | "Rabbit Hole"
    | "Note"
    | "Web page"
    | "Search excerpt"
    | "Link"
    | "Strata draft";
  clip?: Clip;
  url?: string;
};

export function originHref(origin: Clip["origin"]) {
  if (origin.kind === "chat") {
    return `/chat/${encodeURIComponent(origin.threadId)}#message-${encodeURIComponent(origin.messageId)}`;
  }

  return `/rabbitholes?${new URLSearchParams({ sessionId: origin.sessionId, nodeId: origin.nodeId })}`;
}

export function workSources(
  sections: StrataPageWithSections["sections"],
  clips: Clip[]
): WorkSource[] {
  const sources: WorkSource[] = clips.map((clip) => ({
    id: clip.id,
    title: clip.title,
    text: clip.body,
    clip,
    type:
      clip.origin.kind === "chat"
        ? clip.origin.memoryCopy
          ? "Memory copy"
          : "Conversation"
        : "Rabbit Hole",
  }));
  const raw = sections.raw_text;
  const nodes = parseTextSourcesFromContentJson(raw.contentJson);

  if (!nodes.length && raw.content.trim()) {
    sources.push({ id: "raw_text", title: "Page notes", text: raw.content, type: "Note" });
  }

  for (const node of nodes) {
    const url = httpUrl().safeParse(node.meta?.url).data;
    const gap = webSourceGap(node);

    sources.push({
      id: node.id,
      title: node.title.trim() || url || "Untitled note",
      type: gap === "link" ? "Link" : gap ? "Search excerpt" : url ? "Web page" : "Note",
      text: gap === "link" ? "" : node.body,
      url,
    });
  }
  if (sections.refined_text.content.trim()) {
    sources.push({
      id: "refined_text",
      title: "Refined",
      text: sections.refined_text.content,
      type: "Strata draft",
    });
  }
  if (sections.elaborated.content.trim()) {
    sources.push({
      id: "elaborated",
      title: "Synthesis",
      text: sections.elaborated.content,
      type: "Strata draft",
    });
  }

  return sources;
}

export function withoutSource<T extends Draft>(draft: T, sourceId: string): T {
  return {
    ...draft,
    sourceIds: draft.sourceIds.filter((id) => id !== sourceId),
    evidence: draft.evidence.filter((item) => item.sourceId !== sourceId),
  };
}

/** Explicit removal also forgets the quoted excerpts in previous versions. */
export function removeClip(doc: WorkDocument, id: string): WorkDocument {
  return {
    ...doc,
    clips: doc.clips.filter((clip) => clip.id !== id),
    ...(doc.draft && { draft: withoutSource(doc.draft, id) }),
    versions: doc.versions.map((v) => withoutSource(v, id)),
  };
}
