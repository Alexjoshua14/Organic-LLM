import {
  STRATA_SECTION_ORDER,
  type StrataPageWithSections,
  type StrataSection,
} from "@/lib/schemas/strata";

type Document = StrataPageWithSections;
export type StrataChanges = { pageId: string; title?: string; sections: StrataSection[] };

/** Documents are immutable. A queued save always uses the latest snapshot, and a
 * late completion may only acknowledge the snapshot it actually wrote. */
export function createStrataSaveQueue(
  initial: Document,
  initialLocalOnly: boolean,
  writes: {
    device: (document: Document) => Promise<void>;
    cloud: (changes: StrataChanges) => Promise<void>;
  }
) {
  let current = initial;
  let device: Document | null = initial;
  let cloud: Document | null = initialLocalOnly ? null : initial;
  let localOnly = initialLocalOnly;
  let deviceTail = Promise.resolve();
  let cloudTail = Promise.resolve();

  function backup() {
    const write = deviceTail.then(async () => {
      const next = current;

      if (next === device) return;
      await writes.device(next);
      device = next;
    });

    deviceTail = write.catch(() => {});

    return write;
  }

  function sync() {
    const write = cloudTail.then(async () => {
      const next = current;

      if (localOnly || next === cloud) return;
      const sections = STRATA_SECTION_ORDER.filter(
        (key) => next.sections[key] !== cloud?.sections[key]
      ).map((key) => next.sections[key]);
      const title = next.page.title !== cloud?.page.title ? next.page.title : undefined;

      if (sections.length || title !== undefined) {
        await writes.cloud({ pageId: next.page.id, sections, title });
      }
      cloud = next;
    });

    cloudTail = write.catch(() => {});

    return write;
  }

  return {
    get current() {
      return current;
    },
    get localOnly() {
      return localOnly;
    },
    get devicePending() {
      return device !== current;
    },
    get cloudPending() {
      return !localOnly && cloud !== current;
    },
    setDocument(next: Document) {
      current = next;
    },
    setLocalOnly(value: boolean) {
      if (value && !localOnly) device = null;
      localOnly = value;
    },
    backup,
    sync,
  };
}
