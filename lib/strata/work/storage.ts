import { WorkDocumentSchema } from "./document";

type Metadata = Record<string, unknown> | null;

/**
 * Protect the new field separately. Other Strata metadata (including generated
 * titles) keeps its existing representation. Never downgrade an unreadable
 * document into a blank editable page that could overwrite the original.
 */
export function encodeWork(meta: Metadata, seal: (text: string) => string): Metadata {
  if (!meta || !Object.hasOwn(meta, "work")) return meta;

  return { ...meta, work: seal(serializeWork(meta.work)) };
}

export function serializeWork(value: unknown) {
  const parsed = WorkDocumentSchema.safeParse(value);

  if (!parsed.success) throw new Error("Invalid Strata work");

  return JSON.stringify(parsed.data);
}

export function storedWork(meta: Metadata): string | undefined {
  if (!meta || !Object.hasOwn(meta, "work")) return;
  if (typeof meta.work !== "string" || !meta.work.startsWith("enc:")) {
    throw new Error("Invalid protected work");
  }

  return meta.work;
}

export function decodeWork(meta: Metadata, open: (text: string) => string): Metadata {
  const stored = storedWork(meta);

  return stored === undefined ? meta : { ...meta, work: parseWork(open(stored)) };
}

export function parseWork(text: string) {
  try {
    return WorkDocumentSchema.parse(JSON.parse(text));
  } catch {
    throw new Error("Invalid Strata work");
  }
}
