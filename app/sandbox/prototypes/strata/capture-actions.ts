"use server";

import { z } from "zod";
import { revalidateTag } from "next/cache";

import { requireLabAccess } from "@/lib/admin/lab-access";
import { assertStrataPreviewWritable } from "@/lib/strata/preview-read-only";
import { buildStrataPageDefaults } from "@/lib/schemas/strata";
import { createStrataPage, getStrataPageById, listStrataPages } from "@/data/supabase/strata";

export async function captureTargetsAction() {
  assertStrataPreviewWritable();
  const access = await requireLabAccess();

  if (!access) return null;
  const ownerId = access.sbUserId;
  const pages = await listStrataPages({ ownerId, wholeLibrary: true }).catch(() => null);

  return {
    ownerId,
    synced: pages !== null,
    pages: (pages ?? []).map(({ id, title }) => ({ id, title })),
  };
}

/** Invoked only after the person chooses a destination. The existing save
 * queue writes the changed section with this exact snapshot's revision. */
export async function openCaptureTargetAction(input: unknown) {
  assertStrataPreviewWritable();
  const { ownerId, id, title } = z
    .object({
      ownerId: z.uuid(),
      id: z.uuid().optional(),
      title: z.string().trim().max(255),
    })
    .parse(input);
  const access = await requireLabAccess();

  if (!access || access.sbUserId !== ownerId) return null;
  if (id) {
    const page = await getStrataPageById(id);

    return page?.page.owner_id === ownerId ? page : null;
  }
  const page = await createStrataPage({ title });

  if (page.owner_id !== ownerId) return null;
  revalidateTag(`strata-pages:${ownerId}`, "max");

  return { ...buildStrataPageDefaults(page.id, page.title, ownerId), page };
}
