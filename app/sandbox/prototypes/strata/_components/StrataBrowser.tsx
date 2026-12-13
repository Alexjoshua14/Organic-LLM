"use client";

import type { StrataPage } from "@/lib/schemas/strata";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownAZ, Clock3, Search, Sparkles, Square } from "lucide-react";
import { useRouter } from "next/navigation";

import { StrataCreatePageForm } from "./StrataCreatePageForm";
import { StrataPageCard } from "./StrataPageCard";

import { Button } from "@/components/third-party/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/third-party/ui/dialog";
import { isUntitledStrataTitle } from "@/lib/schemas/strata";
import {
  getLocalOnlyMode,
  getLocalStrataPage,
  listLocalStrataPages,
  saveLocalStrataPage,
} from "@/lib/strata/local-store";
import { strataBrowserChrome } from "@/lib/strata/workspace-layout";
import { cn } from "@/lib/utils";

type Entry = { page: StrataPage; deviceOnly: boolean };

const PAGE_BATCH_SIZE = 32;

class StopNaming extends Error {}

async function suggestTitle({ page, deviceOnly }: Entry, signal: AbortSignal) {
  const full = deviceOnly ? await getLocalStrataPage(page.id) : null;

  if (deviceOnly && (!full || full.page.owner_id !== page.owner_id))
    throw new Error("Couldn’t open the device copy.");
  const heading = full?.sections.refined_text.contentJson?.generatedTitle;
  const sectionsSnapshot = full
    ? {
        raw_text: full.sections.raw_text.content.slice(0, 2000),
        refined_text: full.sections.refined_text.content.slice(0, 2000),
      }
    : undefined;
  // A device copy of a cloud page has the same UUID but can have a different title.
  const scope = deviceOnly && !page.id.startsWith("local-") ? `local-${page.id}` : page.id;
  const res = await fetch(`/api/prototypes/strata/${encodeURIComponent(scope)}/generate-title`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      sectionsSnapshot,
      refinedGeneratedTitle: typeof heading === "string" ? heading : undefined,
      applyToDatabase: !deviceOnly,
    }),
  }).catch(() => {
    throw new StopNaming("Check your connection and try again.");
  });
  const result = await res.json().catch(() => null);

  if (!res.ok || typeof result?.data !== "string" || !result.data.trim()) {
    const message =
      typeof result?.error === "string"
        ? result.error
        : "Couldn’t generate a title. Open the page to rename it.";

    if ([401, 403, 429].includes(res.status) || res.status >= 500) throw new StopNaming(message);
    throw new Error(message);
  }
  const title = result.data.trim();

  if (full) {
    const latest = await getLocalStrataPage(page.id);

    if (
      !latest ||
      latest.page.owner_id !== page.owner_id ||
      !isUntitledStrataTitle(latest.page.title)
    )
      throw new Error("The page changed. Reload to see the latest title.");
    if (!signal.aborted) await saveLocalStrataPage({ ...latest, page: { ...latest.page, title } });
  }

  return title;
}

export function StrataBrowser({
  pages,
  dbAvailable,
  ownerId,
}: {
  pages: StrataPage[];
  dbAvailable: boolean;
  ownerId: string;
}) {
  const router = useRouter();
  const [device, setDevice] = useState<StrataPage[]>([]);
  const [storageError, setStorageError] = useState(false);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_BATCH_SIZE);
  const [alphabetical, setAlphabetical] = useState(false);
  const [progress, setProgress] = useState<{ id: string; label: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState("");
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    let mounted = true;

    async function syncDevice() {
      try {
        const local = await listLocalStrataPages();
        const visible = local.filter((page) => {
          const localId = page.id.startsWith("local-");
          const owned = page.owner_id === ownerId || (localId && page.owner_id === "local-device");

          return owned && (localId || !dbAvailable || getLocalOnlyMode(page.id));
        });

        if (mounted) {
          setDevice(visible);
          setStorageError(false);
        }
      } catch {
        if (mounted) setStorageError(true);
      }
    }
    function onStorage(event: StorageEvent) {
      if (event.key === null || event.key.startsWith("strata:")) void syncDevice();
    }

    void syncDevice();
    window.addEventListener("storage", onStorage);

    return () => {
      mounted = false;
      window.removeEventListener("storage", onStorage);
      active.current?.abort();
    };
  }, [dbAvailable, ownerId]);

  const entries = useMemo(() => {
    const all = new Map<string, Entry>();

    for (const page of pages) all.set(page.id, { page, deviceOnly: false });
    for (const page of device) all.set(page.id, { page, deviceOnly: true });

    return Array.from(all.values(), (entry) => {
      const title = titles[entry.page.id];

      return title ? { ...entry, page: { ...entry.page, title } } : entry;
    }).sort((a, b) =>
      alphabetical
        ? a.page.title.localeCompare(b.page.title)
        : Date.parse(b.page.updated_at) - Date.parse(a.page.updated_at)
    );
  }, [device, pages, alphabetical, titles]);

  const visible = useMemo(() => {
    const term = query.toLocaleLowerCase().trim();

    return term
      ? entries.filter(({ page }) => page.title.toLocaleLowerCase().includes(term))
      : entries;
  }, [entries, query]);
  const untitled = useMemo(
    () => visible.filter(({ page }) => isUntitledStrataTitle(page.title)),
    [visible]
  );

  async function namePages(batch: Entry[]) {
    if (active.current) return;
    const controller = new AbortController();

    active.current = controller;
    setConfirming(false);
    setMessage("");
    let completed = 0;
    let failed = 0;
    let lastError = "";

    try {
      for (const [index, entry] of batch.entries()) {
        if (controller.signal.aborted) break;
        const id = entry.page.id;

        setProgress({ id, label: `Naming page ${index + 1} of ${batch.length}…` });
        try {
          const title = await suggestTitle(entry, controller.signal);

          if (controller.signal.aborted) break;
          setTitles((prev) => ({ ...prev, [id]: title }));
          completed++;
        } catch (err) {
          if (controller.signal.aborted) break;
          failed++;
          lastError = err instanceof Error ? err.message : "Couldn’t generate a title.";
          if (err instanceof StopNaming) {
            failed = batch.length - completed;
            break;
          }
        }
      }
      setMessage(
        controller.signal.aborted
          ? `Stopped. Updated ${completed}.`
          : batch.length === 1
            ? lastError || "Page title updated."
            : `Updated ${completed} titles.${failed ? ` Skipped ${failed}. ${lastError}` : ""}`
      );
      if (completed && !controller.signal.aborted && batch.some((entry) => !entry.deviceOnly))
        router.refresh();
    } finally {
      active.current = null;
      setProgress(null);
    }
  }

  return (
    <div className={cn(strataBrowserChrome.root, "space-y-stack-2xl sm:space-y-stack-3xl")}>
      <header className="space-y-stack-lg">
        <div className="flex flex-wrap items-end justify-between gap-inline-md gap-y-stack-sm">
          <div className="min-w-0 space-y-stack-xs">
            <h1 className="font-commissioner text-3xl leading-none font-medium tracking-tight text-foreground @3xl:text-4xl">
              Strata
            </h1>
            <p
              className={cn(
                "max-w-md text-sm leading-relaxed text-muted-foreground",
                strataBrowserChrome.hideOnShortViewport
              )}
            >
              Open a page, start a new one, or find one by title.
            </p>
          </div>
        </div>
        <StrataCreatePageForm dbAvailable={dbAvailable} ownerId={ownerId} />
      </header>

      <section aria-labelledby="strata-library" className="min-w-0 space-y-stack-md">
        {!dbAvailable && (
          <p role="status" className="text-sm leading-relaxed text-muted-foreground">
            Sync is unavailable. You can still work with pages saved on this device.
          </p>
        )}
        {storageError && (
          <p role="alert" className="text-sm text-destructive">
            Couldn’t read device pages. Check browser storage and reload.
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-inline-md gap-y-stack-sm">
          <h2
            id="strata-library"
            className="flex items-baseline gap-inline-sm text-lg font-medium tracking-tight text-foreground"
          >
            Pages
            <span className="text-sm font-normal tabular-nums text-muted-foreground">
              {visible.length}
            </span>
          </h2>
          {Boolean(entries.length) && (
            <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-inline-sm">
              {untitled.length > 1 && !progress && (
                <Dialog open={confirming} onOpenChange={setConfirming}>
                  <DialogTrigger asChild>
                    <Button
                      variant="ghost"
                      className="organic-lumen-interactive min-h-11 rounded-full text-sm"
                    >
                      <Sparkles aria-hidden />
                      Name untitled
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Name {untitled.length} untitled pages?</DialogTitle>
                      <DialogDescription>
                        Strata reuses existing headings. For pages without headings, it sends an
                        excerpt for title generation, including device pages. This uses your model
                        allowance.
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setConfirming(false)}>
                        Cancel
                      </Button>
                      <Button onClick={() => void namePages(untitled)}>Name pages</Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              )}
              <label
                className={cn(
                  "organic-focus organic-lumen-interactive",
                  "flex min-h-11 min-w-0 max-w-72 flex-1 items-center gap-inline-sm rounded-full",
                  "border border-border/60 px-inset-md"
                )}
              >
                <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <input
                  type="search"
                  aria-label="Find a page"
                  value={query}
                  onChange={(event) => {
                    setLimit(PAGE_BATCH_SIZE);
                    setQuery(event.target.value);
                  }}
                  className="organic-focus min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground @lg:text-sm"
                  placeholder="Find a page"
                />
              </label>
              <Button
                variant="ghost"
                size="icon"
                className="organic-lumen-interactive size-11 rounded-full"
                onClick={() => setAlphabetical((value) => !value)}
                aria-label={alphabetical ? "Sort by most recent" : "Sort by title"}
                title={alphabetical ? "Sort by most recent" : "Sort by title"}
              >
                {alphabetical ? <Clock3 aria-hidden /> : <ArrowDownAZ aria-hidden />}
              </Button>
            </div>
          )}
        </div>

        {progress && (
          <div
            role="status"
            className="flex flex-wrap items-center gap-inline-sm text-sm text-muted-foreground"
          >
            {progress.label}
            <Button
              className="min-h-11 rounded-full"
              variant="outline"
              onClick={() => active.current?.abort()}
            >
              <Square aria-hidden />
              Stop
            </Button>
          </div>
        )}
        {!progress && message && (
          <p role="status" className="text-sm text-muted-foreground">
            {message}
          </p>
        )}

        {visible.length ? (
          <>
            <ul className="min-w-0 rounded-xl border border-border/50 bg-background/55 px-inset-sm py-inset-xs backdrop-blur-sm dark:bg-background/40">
              {visible.slice(0, limit).map((entry) => (
                <StrataPageCard
                  key={entry.page.id}
                  {...entry}
                  isGeneratingTitle={progress?.id === entry.page.id}
                  disabled={Boolean(progress)}
                  onGenerateTitle={() => void namePages([entry])}
                />
              ))}
            </ul>
            {limit < visible.length && (
              <Button
                variant="outline"
                className="organic-lumen-interactive mx-auto flex min-h-11 rounded-full"
                onClick={() => setLimit((count) => count + PAGE_BATCH_SIZE)}
              >
                Show more pages ({visible.length - limit} remaining)
              </Button>
            )}
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-inline-sm border-t border-border/50 py-inset-xl text-sm text-muted-foreground">
            {!entries.length ? (
              "Create your first page above. You can give it a title later."
            ) : (
              <>
                No pages match your search.
                <Button
                  variant="ghost"
                  className="organic-lumen-interactive min-h-11 rounded-full"
                  onClick={() => setQuery("")}
                >
                  Clear search
                </Button>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
