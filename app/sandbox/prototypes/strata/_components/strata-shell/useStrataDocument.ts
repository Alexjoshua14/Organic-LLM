"use client";

import type { StrataPageWithSections } from "@/lib/schemas/strata";
import type { SourceSaveState } from "./strata-shell-model";

import { useCallback, useEffect, useRef, useState } from "react";

import { saveStrataChangesAction } from "../../actions";
import { useOptionalStrataAgentPanel } from "../StrataWorkspace";

import { useStrataEmbed } from "./strata-embed";

import { saveLocalStrataPage, setLocalOnlyMode } from "@/lib/strata/local-store";
import { acceptStrataRevision } from "@/lib/strata/revision";
import { createStrataSaveQueue } from "@/lib/strata/save-queue";
import { encodeStrataChanges, StrataSaveTooLarge } from "@/lib/strata/save-payload";

const DEVICE_DELAY_MS = 500;
const SYNC_DELAY_MS = 2_000;

type Document = StrataPageWithSections;
type SaveStatus = { download?: () => void; state: SourceSaveState; message: string };

function downloadDraft(draft: Document) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" })
  );
  const link = document.createElement("a");

  link.href = url;
  link.download = "strata-unsynced-draft.json";
  link.click();
  URL.revokeObjectURL(url);
}

export function useStrataDocument(initial: Document, initialLocalOnly: boolean) {
  const sample = useStrataEmbed()?.kind === "sample";
  const inScope = useOptionalStrataAgentPanel()?.inScope;
  const [queue] = useState(() => {
    const saves: ReturnType<typeof createStrataSaveQueue> = createStrataSaveQueue(
      initial,
      initialLocalOnly,
      {
        device: sample ? async () => {} : saveLocalStrataPage,
        observe: (revision) => acceptStrataRevision(initial.page, revision),
        cloud: async (changes) => {
          if (sample || saves.localOnly) throw new Error("Sync paused");
          const body = await encodeStrataChanges(changes);

          if (saves.localOnly) throw new Error("Sync paused");
          return saveStrataChangesAction(body);
        },
      }
    );

    return saves;
  });
  const [documentData, setDocumentData] = useState(initial);
  const [localOnly, setLocalOnly] = useState(initialLocalOnly);
  const [status, setStatus] = useState<SaveStatus>({ state: "idle", message: "" });
  const recoveryKey = useRef<string | null>(null);
  const backupTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const syncTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const clearTimers = useCallback(() => {
    clearTimeout(backupTimer.current);
    clearTimeout(syncTimer.current);
  }, []);

  const flush = useCallback(async () => {
    clearTimers();
    const saving = queue.current;

    if (!queue.devicePending && !queue.cloudPending) return true;

    setStatus({ state: "saving", message: "Saving…" });
    const [, sync] = await Promise.allSettled([queue.backup(), queue.sync()]);

    if (saving !== queue.current) return false;
    if (queue.conflict && !queue.localOnly) {
      let message = "Sync conflict. Keep this tab open and download your draft before reloading.";

      try {
        recoveryKey.current ??= `strata:conflict:${saving.page.id}:${crypto.randomUUID()}`;
        await saveLocalStrataPage(saving, recoveryKey.current);
        message =
          "Sync conflict. Draft backed up separately on this device. Download your draft before reloading.";
      } catch {
        // Never claim recovery succeeded if storage was unavailable.
      }
      if (saving === queue.current)
        setStatus({
          state: "error",
          message,
          download: () => downloadDraft(saving),
        });

      return false;
    }
    if (queue.devicePending || queue.cloudPending) {
      const message = queue.cloudPending
        ? queue.devicePending
          ? "Couldn’t save. Keep this page open."
          : sync.status === "rejected" && sync.reason instanceof StrataSaveTooLarge
            ? "Saved on this device. Shorten the page to sync."
            : "Saved on this device. Sync failed."
        : queue.localOnly
          ? "Device save failed. Check available storage."
          : "Synced. Device backup failed.";

      setStatus({ state: "error", message });

      return false;
    }

    setStatus({ state: "saved", message: queue.localOnly ? "Saved on device" : "Saved" });

    return true;
  }, [clearTimers, queue]);

  const edit = useCallback(
    (next: Document) => {
      if (next === queue.current) return;
      queue.setDocument(next);
      setDocumentData(next);
      clearTimers();
      setStatus({ state: "saving", message: "Saving…" });
      if (queue.localOnly) {
        backupTimer.current = setTimeout(() => void flush(), DEVICE_DELAY_MS);
      } else {
        backupTimer.current = setTimeout(() => {
          // A failed backup gets another attempt at sync. Never block a cloud save on device storage.
          void queue.backup().catch(() => {});
        }, DEVICE_DELAY_MS);
        syncTimer.current = setTimeout(() => void flush(), SYNC_DELAY_MS);
      }
    },
    [clearTimers, flush, queue]
  );

  const setSections = useCallback(
    (update: React.SetStateAction<Document["sections"]>) => {
      const current = queue.current;
      const sections = typeof update === "function" ? update(current.sections) : update;

      if (sections !== current.sections) edit({ ...current, sections });
    },
    [edit, queue]
  );

  const applyLocalOnlyMode = useCallback(
    (enabled: boolean) => {
      if (sample) return;
      try {
        setLocalOnlyMode(queue.current.page.id, enabled);
      } catch {
        setStatus({
          state: "error",
          message: "Couldn't change storage mode. Check browser storage.",
        });

        return;
      }
      queue.setLocalOnly(enabled);
      setLocalOnly(enabled);
      void flush();
    },
    [flush, queue, sample]
  );

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || (inScope && !inScope(event.target))) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void flush();
      }
    };
    const onLeave = (event: BeforeUnloadEvent) => {
      if (sample || (!queue.cloudPending && !(queue.localOnly && queue.devicePending))) return;
      event.preventDefault();
      event.returnValue = true;
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onLeave);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onLeave);
      void flush();
    };
  }, [flush, queue, inScope, sample]);

  return {
    documentData,
    queue,
    edit,
    setSections,
    localOnly,
    applyLocalOnlyMode,
    status,
    flush,
    download: () => downloadDraft(queue.current),
  };
}
