"use server";

import { z } from "zod";

import { loadStrataDocument } from "../strata/load-workspace";

import { requireLabAccess } from "@/lib/admin/lab-access";
import { readJevStage } from "@/lib/jev-stage/store";
import { StrataSectionKeySchema, type StrataSectionKey } from "@/lib/schemas/strata";
import { isStrataWidget } from "@/lib/stage/schema";
import { isStrataPreviewReadOnly } from "@/lib/strata/preview-read-only";
import { findStrataSource } from "@/lib/strata/text-sources";

// A block in chat, an old snapshot or a client-provided page id grants no access.
// Resolve the *current* piece from the signed-in profile before looking up a document.
export async function openStageStrataPage(
  widgetId: string,
  section?: StrataSectionKey,
  sourceId?: string
) {
  if (!z.uuid().safeParse(widgetId).success) return null;
  if (section !== undefined && !StrataSectionKeySchema.safeParse(section).success) return null;
  if (sourceId !== undefined && (section !== "raw_text" || !z.uuid().safeParse(sourceId).success))
    return null;

  const lab = await requireLabAccess();

  if (!lab) return null;
  const { stage } = await readJevStage(lab.sbUserId);
  const piece = stage.widgets.find((widget) => widget.id === widgetId);

  if (!piece || !isStrataWidget(piece)) return null;
  const { block } = piece;
  const document = await loadStrataDocument(block.pageId);
  const page = document?.initialData.page;

  if (
    !document?.dbAvailable ||
    !page ||
    page.id !== block.pageId ||
    page.owner_id !== lab.sbUserId ||
    page.revision === undefined ||
    page.revision < block.revision
  )
    return null;

  const readOnly = isStrataPreviewReadOnly();

  // Send a reader just the requested text. Other sections, device settings and
  // source metadata only belong in a deliberately opened editor.
  if (section) {
    const selected = document.initialData.sections[section];
    const source = sourceId ? findStrataSource(selected.contentJson, sourceId) : undefined;

    if (sourceId && !source) return null;

    return {
      pageId: page.id,
      title: page.title,
      revision: page.revision,
      section,
      ...(source ? { sourceId: source.id, sourceTitle: source.title } : {}),
      content: source?.body ?? selected.content,
      readOnly,
    };
  }

  return { initialData: document.initialData, readOnly };
}
