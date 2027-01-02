"use client";

import type { ReactNode } from "react";
import type { MemoryRecord } from "@/lib/memory/lifecycle/state";
import type { MemoryCollection, MemoryConsent, OnMemoryResult } from "./memory-management";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { announceMemoryChange, subscribeMemoryChange } from "./memory-change";
import { readMemoryView, setMemoryConsent } from "./memory-management";
import { EraseScope, memoryDate, MemoryRecordControls } from "./memory-record-controls";
import { MemoryReview } from "./memory-review";

import { PageStepper } from "@/components/design-system/page-stepper";
import { Switch } from "@/components/design-system/switch";
import {
  SettingsTabsContent,
  SettingsTabsList,
  SettingsTabsTrigger,
} from "@/components/settings/settings-shell";
import { Button } from "@/components/third-party/ui/button";
import { Input } from "@/components/third-party/ui/input";
import { Tabs } from "@/components/third-party/ui/tabs";

const PAGE_SIZE = 10;

function ArchivedMemories({
  collection,
  onResult,
}: {
  collection: MemoryCollection;
  onResult: OnMemoryResult;
}) {
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const query = filter.trim().toLowerCase();
  const rows = collection.items.filter(
    (item) =>
      item.status !== "active" &&
      (!query || (item.status === "archived" && item.text.toLowerCase().includes(query)))
  );
  const pages = Math.ceil(rows.length / PAGE_SIZE);
  const current = Math.max(0, Math.min(page, pages - 1));

  return (
    <section aria-label="Archived memories and erasures" className="space-y-stack-lg">
      <p className="text-sm leading-relaxed text-muted-foreground">
        Archived memories are excluded from future recall.{" "}
        {collection.enabled
          ? "Restore one to make it available again."
          : "Turn on saved memory to restore a memory."}
      </p>
      <EraseScope />
      <Input
        aria-label="Filter archived memories"
        placeholder="Filter archived memories"
        type="search"
        value={filter}
        onChange={(event) => {
          setFilter(event.target.value);
          setPage(0);
        }}
      />
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground" role="status">
          {query ? "No archived memories match." : "No archived memories or erasures."}
        </p>
      ) : (
        <ul className="space-y-stack-md">
          {rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((item) => (
            <li
              key={`${item.id}-${item.revision}`}
              className="space-y-stack-sm rounded-xl border border-border/50 p-inset-lg"
            >
              <p className="text-xs text-muted-foreground">
                {item.status === "archived" ? "Archived" : `Erasure · ${item.id.slice(0, 8)}`}
                {" · "}
                {memoryDate(item.updatedAt)}
              </p>
              {item.status === "archived" ? (
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                  {item.text}
                </p>
              ) : (
                <p className="text-sm leading-relaxed">
                  {item.status === "erasing"
                    ? "Erasure pending. This memory is excluded from replies. Index removal still needs confirmation."
                    : "Saved history and search entry removed."}
                </p>
              )}
              <MemoryRecordControls
                generation={collection.generation}
                enabled={collection.enabled}
                item={item}
                onResult={onResult}
              />
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <nav aria-label="Archived memory pagination">
          <PageStepper pageIndex={current} totalPages={pages} onPageIndexChange={setPage} />
        </nav>
      )}
    </section>
  );
}

const messages: Record<MemoryRecord["status"], string> = {
  archived: "Archived. Open Archived to restore this memory or erase it permanently.",
  active: "Memory updated. The previous version is in its history.",
  erasing: "Erasure pending. The memory is excluded from replies. Retry from Archived.",
  erased: "Saved history and search entry removed. Previous chats and shared feedback remain.",
};

type WorkspaceProps = {
  children: (
    collection: MemoryCollection,
    refresh: () => void,
    onResult: OnMemoryResult
  ) => ReactNode;
};

export function MemoryWorkspace({ children }: WorkspaceProps) {
  const id = useId();
  const [tab, setTab] = useState("active");
  const view = tab === "archived" ? "archived" : "active";
  const [data, setData] = useState<(MemoryCollection & { view: string }) | null>(null);
  const [consent, setConsent] = useState<MemoryConsent | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [unconfirmed, setUnconfirmed] = useState("");
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  // Remember only the cursor across views. Proposals and evidence leave with the review tab.
  const [reviewedThrough, setReviewedThrough] = useState<number>();
  const generation = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const collection = data?.view === view ? data : null;
  const reload = useCallback(() => {
    pending.current?.abort();
    setData(null);
    setConsent(null);
    setNotice("");
    setUnconfirmed("");
    setError("");
    setVersion((v) => v + 1);
  }, []);

  useEffect(() => subscribeMemoryChange(reload), [reload]);

  useEffect(() => {
    const controller = new AbortController();

    pending.current = controller;
    setData(null);
    setError("");
    // The account switch must remain usable while the vector index is slow or unavailable.
    let loadedGeneration: number | undefined;

    void readMemoryView("consent", controller.signal)
      .then((setting) => {
        if (controller.signal.aborted || setting.generation < generation.current) return;
        generation.current = setting.generation;
        if (!setting.enabled) setReviewedThrough(undefined);
        setConsent(setting);
        if (loadedGeneration !== undefined && setting.generation > loadedGeneration) {
          setData(null);
          setError("Your memories changed. Refresh the list.");
        }
      })
      .catch(() => {
        // A complete list also contains the authoritative setting.
      });

    async function load() {
      try {
        const result = await readMemoryView(view, controller.signal);

        if (controller.signal.aborted) return;
        if (result.generation < generation.current) {
          throw new Error("Memory snapshot unavailable");
        }
        loadedGeneration = result.generation;
        generation.current = result.generation;
        if (!result.enabled) setReviewedThrough(undefined);
        setData({ ...result, view });
        setConsent({ enabled: result.enabled, generation: result.generation });
      } catch {
        if (controller.signal.aborted) return;
        setData(null);
        setError("Could not load memories. Please refresh the list.");
      }
    }
    void load();

    return () => controller.abort();
  }, [view, version]);

  async function toggle(enabled: boolean) {
    if (!consent || saving) return;
    pending.current?.abort();
    setSaving(true);
    setNotice("");
    try {
      const next = await setMemoryConsent({ enabled, generation: consent.generation });

      if (next.generation < generation.current) throw new Error("Stale memory setting");
      generation.current = next.generation;
      if (!next.enabled) setReviewedThrough(undefined);
      announceMemoryChange();
      setNotice(
        next.enabled ? "Saved memory is on." : "Saved memory is off. Your memories are still saved."
      );
    } catch {
      announceMemoryChange();
      setUnconfirmed(
        "The setting could not be confirmed. Check its current value before trying again."
      );
    } finally {
      setSaving(false);
    }
  }

  const onResult: OnMemoryResult = (update) => {
    if ("error" in update) {
      // A failed acknowledgement can follow a successful revocation. Discard stale views.
      announceMemoryChange();
      setUnconfirmed(update.error);

      return;
    }
    generation.current = Math.max(generation.current, update.generation);
    announceMemoryChange();
    if (update.generation === generation.current) setNotice(messages[update.item.status]);
  };

  return (
    <div className="space-y-stack-lg">
      {consent && (
        <div className="flex items-start justify-between gap-inline-lg">
          <div className="space-y-stack-xs">
            <h3 className="text-sm font-medium">Saved memory</h3>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground" id={id}>
              Turning this off stops recall and new saves across your account. The chat control can
              pause memory for one request. Earlier chat text stays in the conversation. Requests
              already sent to a model can’t be recalled.
            </p>
          </div>
          <Switch
            aria-describedby={id}
            aria-label="Saved memory"
            isDisabled={saving}
            isSelected={consent.enabled}
            onValueChange={toggle}
          />
        </div>
      )}
      {unconfirmed && (
        <p className="text-sm text-destructive" role="alert">
          {unconfirmed}
        </p>
      )}
      {notice && (
        <p className="text-sm leading-relaxed" role="status">
          {notice}
        </p>
      )}
      <Tabs
        activationMode="manual"
        className="space-y-stack-md"
        value={tab}
        onValueChange={(value) => {
          setNotice("");
          setUnconfirmed("");
          setTab(value);
        }}
      >
        <SettingsTabsList aria-label="Memory views" className="gap-inline-sm p-0">
          <SettingsTabsTrigger className="min-h-11 data-[state=active]:bg-muted" value="active">
            Active
          </SettingsTabsTrigger>
          <SettingsTabsTrigger className="min-h-11 data-[state=active]:bg-muted" value="archived">
            Archived
          </SettingsTabsTrigger>
          <SettingsTabsTrigger className="min-h-11 data-[state=active]:bg-muted" value="review">
            Review
          </SettingsTabsTrigger>
        </SettingsTabsList>
        {error ? (
          <div className="space-y-stack-sm">
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
            <Button size="sm" type="button" variant="outline" onClick={reload}>
              Refresh list
            </Button>
          </div>
        ) : !collection || saving ? (
          <p className="text-sm text-muted-foreground" role="status">
            {saving ? "Updating saved memory…" : "Loading memories…"}
          </p>
        ) : (
          <>
            <SettingsTabsContent value="active">
              {tab === "active" && children(collection, reload, onResult)}
            </SettingsTabsContent>
            <SettingsTabsContent value="archived">
              <ArchivedMemories collection={collection} onResult={onResult} />
            </SettingsTabsContent>
            <SettingsTabsContent value="review">
              <MemoryReview
                collection={collection}
                sequence={reviewedThrough}
                onComplete={setReviewedThrough}
                onRefresh={reload}
              />
            </SettingsTabsContent>
          </>
        )}
      </Tabs>
    </div>
  );
}
