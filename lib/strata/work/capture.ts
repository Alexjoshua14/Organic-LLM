import type { UIMessage } from "ai";
import type { RecipeCardBody } from "@/lib/schemas/gen-ui/recipe-card";
import type { StrataPageWithSections } from "@/lib/schemas/strata";

import { getToolOrDynamicToolName, isToolUIPart } from "ai";

import { ClipSchema, emptyWork, makeDraft, withWork, workFromSection, type Clip } from "./document";

import { collectWebSearchSnapshotsFromParts } from "@/lib/chat/web-search-results-fold";
import { tryParseWebSearchToolOutput } from "@/lib/chat/web-search-tool-output";
import { RENDER_GEN_UI_TOOL_NAME } from "@/lib/llm/gen-ui-tool";
import { extractGenUIBlockFromToolOutput, safeParseGenUIChatBlock } from "@/lib/schemas/gen-ui";
import { RESEARCH_PUBLISH_TOOL_NAME } from "@/lib/schemas/gen-ui/research-report";
import { RecipeCardBodySchema, recipeCardToMarkdown } from "@/lib/schemas/gen-ui/recipe-card";

export type WorkCapture = {
  origin: Clip["origin"];
  title: string;
  text: string;
  links: Clip["links"];
  recipes?: RecipeCardBody[];
};

export function captureLinks(input: Clip["links"]) {
  const unique = new Map<string, Clip["links"][number]>();

  for (const { title, url } of input) {
    const link = ClipSchema.shape.links.element.safeParse({ title: title.slice(0, 512), url });

    if (!link.success || unique.has(url)) continue;
    const parsed = new URL(url);

    if (!parsed.username && !parsed.password) unique.set(url, link.data);
  }

  return [...unique.values()];
}

/** Read only rendered answers, published cards and result links. Never include
 * private tool inputs, thinking, message history or hidden search bodies. */
export function captureReply(threadId: string, message: UIMessage, text: string): WorkCapture {
  const links: Clip["links"] = [];
  const recipes: RecipeCardBody[] = [];

  for (const part of message.parts) {
    if (part.type === "source-url") links.push({ title: part.title || part.url, url: part.url });
    if (!isToolUIPart(part) || part.state !== "output-available") continue;
    const tool = getToolOrDynamicToolName(part);

    if (tool !== RENDER_GEN_UI_TOOL_NAME && tool !== RESEARCH_PUBLISH_TOOL_NAME) continue;
    const result = safeParseGenUIChatBlock(extractGenUIBlockFromToolOutput(part.output));

    if (!result.ok) continue;
    const { block } = result;

    if (block.type === "recipe-card") {
      recipes.push(RecipeCardBodySchema.parse(block));
      if (block.sourceUrl) links.push({ title: block.title, url: block.sourceUrl });
    }
    if (block.type === "research-report") links.push(...block.sources);
  }
  for (const snapshot of collectWebSearchSnapshotsFromParts(message.parts)) {
    if (snapshot.status !== "completed") continue;
    const parsed = tryParseWebSearchToolOutput(snapshot.body);

    if (parsed?.status === "success") links.push(...parsed.rows);
  }

  return {
    origin: { kind: "chat", threadId, messageId: message.id },
    title: "Chat excerpt",
    text,
    links: captureLinks(links),
    recipes,
  };
}

/** A recipe's URL is optional source material too. Omit it from both the
 * editable object and its displayed excerpt until that link is selected. */
export function selectedRecipe(recipe: RecipeCardBody | undefined, links: Clip["links"]) {
  if (!recipe?.sourceUrl || links.some(({ url }) => url === recipe.sourceUrl)) return recipe;
  const copy = { ...recipe };

  delete copy.sourceUrl;

  return copy;
}

export function recipeExcerpt(recipe: RecipeCardBody) {
  return recipeCardToMarkdown({ ...recipe, type: "recipe-card", version: 1 });
}

export class CaptureConflict extends Error {}

export function attachCapture(page: StrataPageWithSections, input: Clip, recipe?: RecipeCardBody) {
  const clip = ClipSchema.parse(input);
  const section = page.sections.refined_text;
  const work = workFromSection(section) ?? emptyWork();

  const existing = work.clips.find((c) => c.id === clip.id);
  if (existing) {
    if (
      JSON.stringify(existing) !== JSON.stringify(clip) ||
      (recipe && !work.draft?.sourceIds.includes(clip.id))
    )
      throw new CaptureConflict(
        "An earlier copy was saved. Check the page before adding a changed excerpt."
      );
    return page;
  }
  if (recipe && work.draft)
    throw new CaptureConflict(
      "This page already has a draft. Save just the excerpt or choose another page."
    );

  const next = {
    ...work,
    clips: [...work.clips, clip],
    ...(recipe && {
      draft: makeDraft(
        { kind: "recipe", recipe: RecipeCardBodySchema.parse(selectedRecipe(recipe, clip.links)) },
        [clip.id]
      ),
    }),
  };

  return { ...page, sections: { ...page.sections, refined_text: withWork(section, next) } };
}
