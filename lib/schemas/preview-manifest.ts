import { z } from "zod";

/** Compare full revisions. Only shorten for display. */
export const PreviewRevisionSchema = z
  .string()
  .regex(/^[a-f0-9]{40}$/i)
  .transform((sha) => sha.toLowerCase());

const safePlainText = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]+$/u);

/**
 * Server-only optional preview inventory.
 * Never treat values as HTML — plain text and allowlisted paths only.
 */
export const PreviewManifestSchema = z.object({
  sha: PreviewRevisionSchema,
  deployedAt: z.iso.datetime({ offset: true }).max(40),
  prs: z
    .array(
      z.object({
        number: z.int().positive().max(999_999),
        title: safePlainText.max(256),
        sha: PreviewRevisionSchema,
        description: safePlainText.max(480).optional(),
        path: z.string().trim().min(1).max(200).optional(),
      })
    )
    .max(100)
    .refine((prs) => new Set(prs.map((pr) => pr.number)).size === prs.length, {
      message: "Duplicate PR numbers",
    }),
});

export type PreviewManifest = z.infer<typeof PreviewManifestSchema>;
export type PreviewManifestPr = PreviewManifest["prs"][number];
