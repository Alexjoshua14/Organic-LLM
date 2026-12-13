"use server";

import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { revalidateTag } from "next/cache";

import { getSupabaseUserId } from "@/data/supabase/profiles";
import {
  createStrataPage,
  renameStrataPage,
  upsertStrataSections,
  upsertStrataSection,
} from "@/data/supabase/strata";
import {
  STRATA_DEFAULT_UNTITLED_TITLE,
  STRATA_TEXT_SOURCE_BODY_MAX,
  StrataSectionKeySchema,
  type StrataSection,
} from "@/lib/schemas/strata";

export async function createAndOpenStrataPageAction(formData: FormData) {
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
  const text = String(rawText ?? "").slice(0, STRATA_TEXT_SOURCE_BODY_MAX);
  const page = await createStrataPage();

  await upsertStrataSection({
    pageId: page.id,
    ownerId: page.owner_id,
    sectionKey: "raw_text",
    content: text,
  });

  revalidateTag(`strata-pages:${page.owner_id}`, "max");
  revalidateTag(`strata-page:${page.id}`, "max");

  return { pageId: page.id };
}

const Changes = z.object({
  pageId: z.uuid(),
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

export async function saveStrataChangesAction(input: {
  pageId: string;
  sections: StrataSection[];
  title?: string;
}) {
  const { userId } = await auth();

  if (!userId) throw new Error("Sign in to save.");
  const { data: ownerId, error } = await getSupabaseUserId(userId);

  if (!ownerId || error) throw new Error("Profile unavailable.");

  const { pageId, sections, title } = Changes.parse(input);

  // The request-bound Supabase client enforces page ownership through RLS.
  await upsertStrataSections(pageId, ownerId, sections);
  if (title !== undefined) await renameStrataPage(pageId, title || STRATA_DEFAULT_UNTITLED_TITLE);
  revalidateTag(`strata-pages:${ownerId}`, "max");
  revalidateTag(`strata-page:${pageId}`, "max");
}
