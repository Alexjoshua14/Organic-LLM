/**
 * Settings → Chats: threads one page at a time (25), filtered and sorted on the server.
 */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { ChatSettingsExpandProvider } from "./chats/chat-settings-expand-context";
import { SettingsChatTitleRow } from "./chats/settings-chat-title-row";

import { PageStepper } from "@/components/design-system/page-stepper";
import { caption } from "@/components/design-system/primitives";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/third-party/ui/select";
import {
  getChatsForSettingsForCurrentUser,
  type ChatThreadSettingsRow,
} from "@/data/supabase/chat";
import {
  clampSettingsChatsPage,
  SETTINGS_CHATS_PAGE_SIZE,
  settingsChatsPageCount,
  type SettingsChatsArchiveFilter,
  type SettingsChatsSortKey,
} from "@/lib/chat/settings-chats-query";
import { createLogger } from "@/lib/logger";
import { cn } from "@/lib/utils";

const logger = createLogger("components/settings/chatsSettings.tsx");

type ArchiveFilter = SettingsChatsArchiveFilter;

type SortKey = SettingsChatsSortKey;

export default function ChatsSettings() {
  const [threads, setThreads] = useState<ChatThreadSettingsRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [archiveFilter, setArchiveFilter] = useState<ArchiveFilter>("all");
  const [sortBy, setSortBy] = useState<SortKey>("updated_at");
  const [pageIndex, setPageIndex] = useState(0);
  /** Ignores a slow response once a newer page, filter or sort has been requested. */
  const latestRequest = useRef(0);

  const loadThreads = useCallback(async () => {
    const requestId = ++latestRequest.current;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await getChatsForSettingsForCurrentUser({
        page: pageIndex,
        archive: archiveFilter,
        sortBy,
      });

      if (requestId !== latestRequest.current) return;
      if (res.error) {
        setLoadError(res.error.message);
        setThreads([]);
        setTotal(0);
      } else {
        const nextTotal = res.data?.total ?? 0;
        const clamped = clampSettingsChatsPage(pageIndex, nextTotal);

        // Archiving or deleting the last row on the final page empties it: step back a page.
        if (clamped !== pageIndex) {
          setPageIndex(clamped);

          return;
        }
        setThreads(res.data?.rows ?? []);
        setTotal(nextTotal);
      }
    } catch (e) {
      if (requestId !== latestRequest.current) return;
      logger.error("loadThreads", e instanceof Error ? e.message : "Unknown error");
      setLoadError("Failed to load chats");
      setThreads([]);
      setTotal(0);
    } finally {
      if (requestId === latestRequest.current) setLoading(false);
    }
  }, [pageIndex, archiveFilter, sortBy]);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  const totalPages = settingsChatsPageCount(total);
  const rangeStart = pageIndex * SETTINGS_CHATS_PAGE_SIZE + 1;
  const rangeEnd = Math.min(total, rangeStart + threads.length - 1);

  return (
    <ChatSettingsExpandProvider>
      <section aria-label="Chat threads" className="flex flex-col gap-5 w-full">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end sm:gap-x-5 sm:gap-y-2 border-b border-border/15 pb-3">
          <div className="flex flex-col gap-0.5 min-w-0">
            <span
              className="text-[11px] text-muted-foreground/65 whitespace-nowrap"
              id="chats-filter-label"
            >
              Archive
            </span>
            <Select
              value={archiveFilter}
              onValueChange={(v) => {
                setArchiveFilter(v as ArchiveFilter);
                setPageIndex(0);
              }}
            >
              <SelectTrigger
                aria-labelledby="chats-filter-label"
                className={cn(
                  "h-7 gap-1.5 rounded-md px-2 text-xs shadow-none border-border/25",
                  "bg-muted/15 text-muted-foreground w-full sm:w-[9.25rem]",
                  "hover:bg-muted/25 hover:text-foreground/75"
                )}
                size="sm"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="active">Not archived</SelectItem>
                <SelectItem value="archived">Archived only</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-0.5 min-w-0">
            <span
              className="text-[11px] text-muted-foreground/65 whitespace-nowrap"
              id="chats-sort-label"
            >
              Sort by
            </span>
            <Select
              value={sortBy}
              onValueChange={(v) => {
                setSortBy(v as SortKey);
                setPageIndex(0);
              }}
            >
              <SelectTrigger
                aria-labelledby="chats-sort-label"
                className={cn(
                  "h-7 gap-1.5 rounded-md px-2 text-xs shadow-none border-border/25",
                  "bg-muted/15 text-muted-foreground w-full sm:w-[10.5rem]",
                  "hover:bg-muted/25 hover:text-foreground/75"
                )}
                size="sm"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="title">Title</SelectItem>
                <SelectItem value="created_at">Created</SelectItem>
                <SelectItem value="updated_at">Last updated</SelectItem>
                <SelectItem value="feature">Feature</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {loadError && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            {loadError}
          </div>
        )}

        {loading && threads.length === 0 ? (
          <div className="animate-pulse h-40 rounded-2xl bg-muted" />
        ) : threads.length === 0 ? (
          <p className={caption({})}>No chats match the current filters.</p>
        ) : (
          <>
            <p aria-live="polite" className="text-xs text-muted-foreground tabular-nums">
              {rangeStart}–{rangeEnd} of {total}
            </p>
            <ul
              aria-busy={loading}
              className={cn(
                "m-0 flex list-none flex-col gap-stack-md p-0 transition-opacity",
                loading && "opacity-60"
              )}
            >
              {threads.map((thread) => (
                <li key={thread.id}>
                  <SettingsChatTitleRow thread={thread} onThreadUpdated={loadThreads} />
                </li>
              ))}
            </ul>
            {totalPages > 1 ? (
              <nav
                aria-label="Chat list pagination"
                className="flex justify-center border-t border-border/15 pt-stack-md"
              >
                <PageStepper
                  disabled={loading}
                  pageIndex={pageIndex}
                  totalPages={totalPages}
                  onPageIndexChange={setPageIndex}
                />
              </nav>
            ) : null}
          </>
        )}
      </section>
    </ChatSettingsExpandProvider>
  );
}
