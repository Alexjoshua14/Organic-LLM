import { z } from "zod";

const plainText = z
  .string()
  .trim()
  .min(1)
  .regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]+$/u);

export const fragmentSchema = z.strictObject({
  title: plainText.max(80),
  detail: plainText.max(280),
  // At least one real changed path ties the copy to the diff, even after a squash.
  path: plainText.max(300),
});

export type ReleaseFragment = z.infer<typeof fragmentSchema>;

export const isNote = (path: string) => path.startsWith("release-notes/");
export const isShipped = (path: string) =>
  /^(app|components|content|data|hooks|lib|public|styles|llm|config|providers|contexts|types)\/|^(package\.json|next\.config\.js|proxy\.ts|middleware\.ts)$/.test(
    path
  );

export function readFragment(file: string, text: string, changed: Set<string>) {
  if (!/^release-notes\/[a-z0-9-]+-[0-9a-f]{8}\.json$/.test(file) || text.length > 4096) {
    throw new Error(`Invalid release note file: ${file}`);
  }
  const note = fragmentSchema.parse(JSON.parse(text));

  if (!isShipped(note.path) || !changed.has(note.path)) {
    throw new Error(`${file} must reference an app file changed in this range`);
  }

  return note;
}
