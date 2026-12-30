"use client";

import {
  buildDefaultStrataSections,
  buildStrataPageDefaults,
  STRATA_DEFAULT_UNTITLED_TITLE,
  type StrataPage,
  type StrataPageWithSections,
  type StrataSectionKey,
  STRATA_SECTION_ORDER,
} from "@/lib/schemas/strata";
import {
  decryptStrataSectionFromLocalStorage,
  encryptStrataSectionForLocalStorage,
} from "@/lib/crypto/strata-local-encryption";
import { activeSession, titleOf } from "@/lib/strata/work/document";
import { parseWork, serializeWork, storedWork } from "@/lib/strata/work/storage";

const LOCAL_PAGES_KEY = "strata:pages:v1";
const LOCAL_PAGE_DATA_PREFIX = "strata:page-data:v1:";
const LOCAL_ZDR_MODE_PREFIX = "strata:zdr-mode:v1:";

type LocalPageData = {
  page: StrataPage;
  sections: Record<
    StrataSectionKey,
    { content: string; contentJson: Record<string, unknown> | null }
  >;
};

function safeParse<T>(value: string | null): T | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function readLocalPagesIndex(): StrataPage[] {
  const pages = safeParse<StrataPage[]>(globalThis.localStorage.getItem(LOCAL_PAGES_KEY));

  return Array.isArray(pages)
    ? pages.filter(
        (page) =>
          typeof page?.id === "string" &&
          typeof page.title === "string" &&
          typeof page.updated_at === "string"
      )
    : [];
}

function writeLocalPagesIndex(pages: StrataPage[]) {
  globalThis.localStorage.setItem(LOCAL_PAGES_KEY, JSON.stringify(pages));
}

function pageStorageKey(pageId: string): string {
  return `${LOCAL_PAGE_DATA_PREFIX}${pageId}`;
}

function createLocalIdSuffix(): string {
  const cryptoApi = globalThis.crypto as Crypto | undefined;

  if (cryptoApi?.randomUUID) {
    return cryptoApi.randomUUID();
  }

  if (cryptoApi?.getRandomValues) {
    const bytes = new Uint8Array(16);

    cryptoApi.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;

    const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2, 12)}`;
}

export function getLocalOnlyMode(pageId: string): boolean {
  return globalThis.localStorage.getItem(`${LOCAL_ZDR_MODE_PREFIX}${pageId}`) === "1";
}

export function setLocalOnlyMode(pageId: string, enabled: boolean): void {
  globalThis.localStorage.setItem(`${LOCAL_ZDR_MODE_PREFIX}${pageId}`, enabled ? "1" : "0");
}

export async function listLocalStrataPages(): Promise<StrataPage[]> {
  return readLocalPagesIndex().sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
}

export async function createLocalStrataPage(
  title?: string,
  ownerId?: string
): Promise<StrataPageWithSections> {
  const pageId = `local-${createLocalIdSuffix()}`;
  const pageDefaults = buildStrataPageDefaults(
    pageId,
    title?.trim() || STRATA_DEFAULT_UNTITLED_TITLE,
    ownerId
  );

  await saveLocalStrataPage(pageDefaults);

  return pageDefaults;
}

export async function getLocalStrataPage(pageId: string): Promise<StrataPageWithSections | null> {
  const storedPage = globalThis.localStorage.getItem(pageStorageKey(pageId));

  if (storedPage === null) return null;
  const raw = safeParse<LocalPageData>(storedPage);

  if (!raw?.page || raw.page.id !== pageId || !raw.sections) throw new Error("Invalid device copy");

  const sections = buildDefaultStrataSections();

  await Promise.all(
    STRATA_SECTION_ORDER.map(async (key) => {
      const stored = raw.sections[key];

      if (!stored) return;
      const decryptedContent = await decryptStrataSectionFromLocalStorage(stored.content, {
        pageId,
        sectionKey: key,
      });

      const metadata = stored.contentJson ?? null;
      const work = key === "refined_text" ? storedWork(metadata) : undefined;

      sections[key] = {
        key,
        content: decryptedContent,
        contentJson:
          work === undefined
            ? metadata
            : {
                ...metadata,
                work: parseWork(
                  await decryptStrataSectionFromLocalStorage(work, {
                    pageId: `${pageId}:work`,
                    sectionKey: key,
                  })
                ),
              },
      };
    })
  );

  return {
    page: raw.page,
    sections,
  };
}

export async function saveLocalStrataPage(
  page: StrataPageWithSections,
  recoveryKey?: string
): Promise<void> {
  const encryptedSections = {} as LocalPageData["sections"];

  await Promise.all(
    STRATA_SECTION_ORDER.map(async (key) => {
      const section = page.sections[key];

      const metadata = section.contentJson;

      encryptedSections[key] = {
        content: await encryptStrataSectionForLocalStorage(section.content, {
          pageId: page.page.id,
          sectionKey: key,
        }),
        contentJson:
          key === "refined_text" && metadata && Object.hasOwn(metadata, "work")
            ? {
                ...metadata,
                work: await encryptStrataSectionForLocalStorage(serializeWork(metadata.work), {
                  pageId: `${page.page.id}:work`,
                  sectionKey: key,
                }),
              }
            : (metadata ?? null),
      };
    })
  );

  const now = new Date().toISOString();
  const nextPage: StrataPage = {
    ...page.page,
    updated_at: now,
  };

  if (!recoveryKey) {
    const existing = globalThis.localStorage.getItem(pageStorageKey(page.page.id));

    if (existing) {
      const prior = safeParse<LocalPageData>(existing);

      if (
        !prior?.page ||
        prior.page.owner_id !== page.page.owner_id ||
        (prior.page.revision ?? 0) > (page.page.revision ?? 0)
      ) {
        throw new Error("Cannot replace a newer or unreadable device copy");
      }
      if (prior.page.revision === undefined && page.page.revision !== undefined) {
        // Preserve the original encrypted bytes before upgrading a legacy backup.
        const key = `strata:legacy:${page.page.id}`;

        if (globalThis.localStorage.getItem(key) === null)
          globalThis.localStorage.setItem(key, existing);
      }
    }
  }
  globalThis.localStorage.setItem(
    recoveryKey ?? pageStorageKey(page.page.id),
    JSON.stringify({
      page: nextPage,
      sections: encryptedSections,
    } satisfies LocalPageData)
  );

  if (recoveryKey) return;
  const pages = readLocalPagesIndex();
  const withoutCurrent = pages.filter((p) => p.id !== nextPage.id);

  writeLocalPagesIndex([nextPage, ...withoutCurrent]);
}

/** The optional library filter needs one label from an existing backup. Avoid
 * opening any other section or adding private names to the cleartext index. */
export async function localWorkLabel(pageId: string, ownerId: string): Promise<string | null> {
  const raw = safeParse<LocalPageData>(globalThis.localStorage.getItem(pageStorageKey(pageId)));

  if (!raw?.page || raw.page.id !== pageId || raw.page.owner_id !== ownerId) return null;
  const stored = storedWork(raw.sections?.refined_text?.contentJson ?? null);

  if (!stored) return null;
  const doc = parseWork(
    await decryptStrataSectionFromLocalStorage(stored, {
      pageId: `${pageId}:work`,
      sectionKey: "refined_text",
    })
  );
  const cook = activeSession(doc);

  if (cook) {
    const active = doc.versions.find((v) => v.id === cook.versionId);

    if (active?.artifact.kind === "recipe") {
      const recipe = active.artifact.recipe;

      return `Resume cooking · Step ${cook.step + 1} of ${recipe.steps.length} · ${recipe.title}`;
    }
  }
  const latest = doc.draft ?? doc.versions.at(-1);

  if (latest) {
    const title = titleOf(latest.artifact).trim();
    const kind = { recipe: "Recipe", study: "Color study", note: "Note" }[latest.artifact.kind];

    return [doc.draft ? "Draft" : `Version ${doc.versions.length}`, kind, title]
      .filter(Boolean)
      .join(" · ");
  }
  if (doc.clips.length)
    return doc.clips.length === 1 ? "1 saved excerpt" : `${doc.clips.length} saved excerpts`;

  return doc.direction.trim() ? "Page preference" : null;
}
