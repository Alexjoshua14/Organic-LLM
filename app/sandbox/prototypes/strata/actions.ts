"use server";

import type { StrataChanges } from "@/lib/strata/save-queue";

import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { revalidateTag } from "next/cache";

import { getSupabaseUserId } from "@/data/supabase/profiles";
import { ensureStrataAgentThread } from "@/data/supabase/strata-agent";
import { decodeStrataChanges } from "@/lib/strata/save-payload";
import {
  assertStrataPreviewWritable,
  isStrataPreviewReadOnly,
  STRATA_PREVIEW_READ_ONLY_MESSAGE,
} from "@/lib/strata/preview-read-only";
import {
  createStrataPage,
  ownsStrataPage,
  saveStrataDocument,
  upsertStrataSection,
} from "@/data/supabase/strata";
import {
  STRATA_DEFAULT_UNTITLED_TITLE,
  STRATA_TEXT_SOURCE_BODY_MAX,
  StrataSectionKeySchema,
} from "@/lib/schemas/strata";

/** Only an explicit open should create a thread or read its history. */
export async function openStrataAssistantAction(pageId?: string) {
  if (isStrataPreviewReadOnly()) return null;
  if (pageId !== undefined && !z.uuid().safeParse(pageId).success) return null;

  try {
    const { userId } = await auth();

    if (!userId) return null;
    const { data: ownerId, error } = await getSupabaseUserId(userId);

    if (!ownerId || error) return null;
    if (pageId && !(await ownsStrataPage(pageId, ownerId))) return null;

    const [threadId, { loadChat }] = await Promise.all([
      ensureStrataAgentThread(ownerId, pageId ? { kind: "page", pageId } : { kind: "hub" }),
      import("@/lib/chat/chat-store"),
    ]);
    const result = await loadChat(threadId);

    return result.error ? null : result.data;
  } catch {
    return null;
  }
}

export async function createAndOpenStrataPageAction(formData: FormData) {
  if (isStrataPreviewReadOnly()) return { error: STRATA_PREVIEW_READ_ONLY_MESSAGE };
  const title = String(formData.get("title") ?? "")
    .trim()
    .slice(0, 255);

  try {
    const page = await createStrataPage({ title: title || undefined });

    revalidateTag(`strata-pages:${page.owner_id}`, "max");

    return { pageId: page.id };
  } catch {
    return { error: "Couldn't create this page. Check your connection and try again." };
  }
}

/** Client-invoked: create page, save raw_text from homepage capture, return id (no redirect). */
export async function createStrataPageWithRawTextAction(rawText: string) {
  assertStrataPreviewWritable();
  const text = String(rawText ?? "").slice(0, STRATA_TEXT_SOURCE_BODY_MAX);
  const page = await createStrataPage();

  await upsertStrataSection({
    pageId: page.id,
    ownerId: page.owner_id,
    baseRevision: page.revision,
    sectionKey: "raw_text",
    content: text,
  });

  revalidateTag(`strata-pages:${page.owner_id}`, "max");
  revalidateTag(`strata-page:${page.id}`, "max");

  return { pageId: page.id };
}

const Changes = z.object({
  pageId: z.uuid(),
  baseRevision: z.number().int().nonnegative(),
  writeId: z.uuid(),
  title: z.string().trim().max(255).optional(),
  sections: z
    .array(
      z.object({
        key: StrataSectionKeySchema,
        content: z.string(),
        contentJson: z.record(z.string(), z.unknown()).nullable(),
      })
    )
    .max(5),
});

export async function saveStrataChangesAction(input: StrataChanges | Blob) {
  assertStrataPreviewWritable();
  const { userId } = await auth();

  if (!userId) throw new Error("Sign in to save.");
  const { data: ownerId, error } = await getSupabaseUserId(userId);

  if (!ownerId || error) throw new Error("Profile unavailable.");

  const { pageId, sections, title, baseRevision, writeId } = Changes.parse(
    await decodeStrataChanges(input)
  );

  const receipt = await saveStrataDocument(
    pageId,
    ownerId,
    sections,
    baseRevision,
    writeId,
    title === undefined ? undefined : title || STRATA_DEFAULT_UNTITLED_TITLE
  );

  if (!receipt.conflict) {
    revalidateTag(`strata-pages:${ownerId}`, "max");
    revalidateTag(`strata-page:${pageId}`, "max");
  }

  return receipt;
}
