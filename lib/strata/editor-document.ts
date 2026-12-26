import {
  STRATA_SECTION_ORDER,
  STRATA_TEXT_SOURCE_BODY_MAX,
  type StrataGenerateResponse,
  type StrataPageWithSections,
  type StrataGenerationContext,
  isUntitledStrataTitle,
  StrataGenerationContextSchema,
} from "@/lib/schemas/strata";
import { buildGeneratedSectionUpserts } from "@/lib/strata/section-utils";
import { buildElaboratedContentJsonAfterModel } from "@/lib/strata/elaborated-tts";
import { sanitizeRawUserInput } from "@/lib/strata/input-safety";
import { webSourceGap } from "@/lib/strata/text-sources";

type Document = StrataPageWithSections;
export type EditorStart =
  | { kind: "ready"; data: Document; localOnly: boolean }
  | { kind: "different"; device: Document }
  | { kind: "unavailable"; message: string };

// JSONB key order differs from the browser's. Compare the values once when
// opening a page, including edits that only changed a block or assistant setting.
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const entries = Object.entries(a);

  return (
    entries.length === Object.keys(b).length &&
    entries.every(
      ([key, value]) =>
        Object.hasOwn(b, key) && sameJson(value, (b as Record<string, unknown>)[key])
    )
  );
}

export function resolveEditorStart(
  initial: Document,
  device: Document | null,
  dbAvailable: boolean,
  localOnly: boolean
): EditorStart {
  const ownDevice =
    device?.page.owner_id === initial.page.owner_id ||
    (initial.page.id.startsWith("local-") && device?.page.owner_id === "local-device");
  const copy = ownDevice && device?.page.id === initial.page.id ? device : null;

  if (!dbAvailable && !copy) {
    return {
      kind: "unavailable",
      message:
        "No copy of this page is available on this device. Check your connection or open it on the device where you created it.",
    };
  }
  if (copy && (!dbAvailable || localOnly)) return { kind: "ready", data: copy, localOnly: true };
  // A device backup is not authoritative for a synced page. Do not silently replace
  // a newer cloud edit or discard an unsynced local draft.
  if (
    copy &&
    ((copy.page.title !== initial.page.title && !isUntitledStrataTitle(copy.page.title)) ||
      STRATA_SECTION_ORDER.some(
        (key) =>
          copy.sections[key].content !== initial.sections[key].content ||
          !sameJson(copy.sections[key].contentJson, initial.sections[key].contentJson)
      ))
  ) {
    return { kind: "different", device: copy };
  }

  return { kind: "ready", data: initial, localOnly };
}

export function getGenerationContext(
  raw: Document["sections"]["raw_text"]
): StrataGenerationContext | undefined {
  return StrataGenerationContextSchema.safeParse(raw.contentJson?.generationContext).data;
}

export function draftNeedsRefresh(sections: Document["sections"], opened?: Document["sections"]) {
  if (!sections.refined_text.content.trim()) return false;
  const raw = sections.raw_text.content;
  const baseline = getGenerationContext(sections.raw_text)?.lastGeneratedRawText;

  return baseline === undefined
    ? !!opened && opened.raw_text.content !== raw
    : baseline !== raw.trimEnd() && baseline !== sanitizeRawUserInput(raw);
}

export function generationState(sections: Document["sections"], opened?: Document["sections"]) {
  const raw = sections.raw_text;
  const sources = raw.contentJson?.textSources;
  const hasBody =
    Array.isArray(sources) && sources.length > 0
      ? sources.some(
          (node) =>
            typeof node?.body === "string" && node.body.trim() && webSourceGap(node) !== "link"
        )
      : Boolean(raw.content.trim());

  if (!hasBody) return "empty";
  if (raw.content.length > STRATA_TEXT_SOURCE_BODY_MAX) return "long";
  if (!sections.refined_text.content.trim() || !sections.elaborated.content.trim()) return "new";

  const baseline = getGenerationContext(raw)?.lastGeneratedRawText;

  if (sections.refined_text.contentJson?.synthesisKept) return "changed";
  // Older pages can have a finished synthesis without a generation baseline.
  if (!baseline) return opened && opened.raw_text.content !== raw.content ? "changed" : "unknown";

  return draftNeedsRefresh(sections, opened) ? "changed" : "current";
}

export function generationSnapshot(sections: Document["sections"]) {
  return {
    raw_text: sanitizeRawUserInput(sections.raw_text.content),
    refined_text: sections.refined_text.content,
    elaborated: sections.elaborated.content,
    design_instructions: sections.design_instructions.content,
    ai_instructions: sections.ai_instructions.content,
  };
}

/** Apply a response to the live document. Newer source edits must survive a slow generation. */
export function applyGeneration(
  current: Document,
  response: StrataGenerateResponse,
  overwriteElaborated: boolean
): Document {
  const sections = { ...current.sections };
  const changes = buildGeneratedSectionUpserts({
    existing: sections,
    ...response,
    overwriteElaborated,
  });

  for (const { sectionKey, content, contentJson } of changes) {
    sections[sectionKey] = {
      key: sectionKey,
      content,
      contentJson:
        sectionKey === "elaborated"
          ? buildElaboratedContentJsonAfterModel(contentJson)
          : (contentJson ?? null),
    };
  }
  const kept = sections.elaborated === current.sections.elaborated;

  sections.refined_text.contentJson = { ...sections.refined_text.contentJson, synthesisKept: kept };
  if (response.rawGenerationContext) {
    sections.raw_text = {
      ...sections.raw_text,
      contentJson: {
        ...sections.raw_text.contentJson,
        generationContext: response.rawGenerationContext,
      },
    };
  }
  const page = isUntitledStrataTitle(current.page.title)
    ? { ...current.page, title: response.refinedTitle.slice(0, 255) }
    : current.page;

  return { page, sections };
}
