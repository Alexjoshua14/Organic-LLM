"use client";

import type { SearchResult } from "mem0ai/oss";
import type { MemoryLensProps, SortOption } from "@/types/memory-lens";
import type { MemoryCollection, OnMemoryResult } from "./memory-management";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { MemoryLensContent } from "./MemoryLensContent";
import { MemoryWorkspace } from "./memory-workspace";
import { subscribeMemoryChange } from "./memory-change";

import { getCurrentUserMemories, getCurrentUserMemoriesBySearch } from "@/lib/memory/actions";
import { sortMemories } from "@/lib/memory/sort-memories";
import { MEMORY_LENS_PAGE_SIZE_OPTIONS } from "@/types/memory-lens";

const SEARCH_DEBOUNCE_MS = 350;
const SEARCH_LIMIT = 100;

export type { SortOption } from "@/types/memory-lens";
export type { MemoryLensProps };

export function MemoryLens(props: MemoryLensProps) {
  // A preset query in the showcase never loads the full management collection or its history.
  if (props.searchQuery !== undefined) return <ActiveMemories {...props} />;

  return (
    <MemoryWorkspace>
      {(collection, refresh, onResult) => (
        <ActiveMemories {...props} workspace={{ collection, refresh, onResult }} />
      )}
    </MemoryWorkspace>
  );
}

function ActiveMemories({
  workspace,
  variant = "inline",
  className,
  searchQuery,
  searchLimit = 5,
  hideHeading = false,
  paginate = false,
  showPageOverview = false,
}: MemoryLensProps & {
  workspace?: { collection: MemoryCollection; refresh: () => void; onResult: OnMemoryResult };
}) {
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("recently-added");
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(10);
  const requestVersion = useRef(0);
  const collection = workspace?.collection;
  const records = useMemo(
    () =>
      collection
        ? new Map(
            collection.items
              .filter((item) => item.status === "active")
              .map((item) => [item.id, item])
          )
        : null,
    [collection]
  );

  const effectiveQuery = searchQuery !== undefined ? searchQuery : debouncedSearch.trim() || null;
  const hasSearch = effectiveQuery !== null && effectiveQuery.length > 0;

  const load = useCallback(async () => {
    const version = ++requestVersion.current;

    setLoading(true);
    setError(null);
    try {
      if (records && (!hasSearch || !collection?.enabled)) {
        const query = effectiveQuery?.toLocaleLowerCase() ?? "";

        setResult({
          results: [...records.values()]
            .filter((record) => record.text.toLocaleLowerCase().includes(query))
            .map((record) => ({ id: record.id, memory: record.text, createdAt: record.createdAt })),
        });

        return;
      }

      const res = hasSearch
        ? await getCurrentUserMemoriesBySearch(
            effectiveQuery!,
            searchQuery !== undefined ? searchLimit : SEARCH_LIMIT
          )
        : await getCurrentUserMemories();

      if (version !== requestVersion.current) return;
      if (!res || typeof res !== "object") {
        setError("Memory service may be unavailable.");
        setResult(null);
      } else if (res.error) {
        setError(res.error);
        setResult(null);
      } else {
        // A stale semantic hit must never replace a correction or reveal an archived entry.
        // Use only current text and require matching revisions from the index.

        setResult(
          res.data
            ? {
                ...res.data,
                results: records
                  ? res.data.results.flatMap((hit) => {
                      const record = records.get(hit.id);

                      if (!record || record.revision !== (hit.metadata?.revision ?? 0)) return [];

                      return [{ ...hit, memory: record.text, createdAt: record.createdAt }];
                    })
                  : res.data.results,
              }
            : null
        );
      }
    } catch {
      if (version !== requestVersion.current) return;
      setError("Memory service may be unavailable.");
      setResult(null);
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [hasSearch, effectiveQuery, searchQuery, searchLimit, collection, records]);

  useEffect(() => {
    if (searchQuery !== undefined) return;
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, SEARCH_DEBOUNCE_MS);

    return () => clearTimeout(t);
  }, [searchQuery, searchInput]);

  useEffect(() => {
    void load();

    // Server actions cannot be aborted; invalidate their results on query change/unmount.
    return () => {
      requestVersion.current += 1;
    };
  }, [load]);

  useEffect(() => {
    setPageIndex(0);
  }, [effectiveQuery, sortBy]);

  useEffect(() => {
    if (collection) return;

    return subscribeMemoryChange(() => {
      setResult(null);
      void load();
    });
  }, [collection, load]);

  const memories = result?.results ?? [];
  const sortedMemories = useMemo(() => sortMemories(memories, sortBy), [memories, sortBy]);
  const isEmpty = sortedMemories.length === 0;
  const showSearchBar = searchQuery === undefined;
  const searchLimitDisplay = searchQuery !== undefined ? searchLimit : SEARCH_LIMIT;

  const maxPageIndex = useMemo(() => {
    if (sortedMemories.length === 0) return 0;

    return Math.max(0, Math.ceil(sortedMemories.length / pageSize) - 1);
  }, [sortedMemories.length, pageSize]);

  useEffect(() => {
    setPageIndex((i) => Math.min(i, maxPageIndex));
  }, [maxPageIndex]);

  const displayMemories = useMemo(() => {
    if (!paginate) return sortedMemories;

    return sortedMemories.slice(pageIndex * pageSize, pageIndex * pageSize + pageSize);
  }, [paginate, sortedMemories, pageIndex, pageSize]);

  const listStartIndex = paginate ? pageIndex * pageSize : 0;

  const paginationProps = paginate
    ? {
        pageIndex,
        pageSize,
        pageSizeOptions: MEMORY_LENS_PAGE_SIZE_OPTIONS,
        totalSortedCount: sortedMemories.length,
        onPageIndexChange: setPageIndex,
        onPageSizeChange: (size: number) => {
          setPageSize(size);
          setPageIndex(0);
        },
      }
    : undefined;

  const isInitialLoad = loading && result === null && error === null;

  return (
    <MemoryLensContent
      className={className}
      displayMemories={displayMemories}
      effectiveQuery={effectiveQuery}
      error={error}
      management={
        workspace && records
          ? {
              enabled: workspace.collection.enabled,
              generation: workspace.collection.generation,
              onResult: workspace.onResult,
              records,
            }
          : undefined
      }
      hasSearch={hasSearch}
      hideHeading={hideHeading}
      isEmpty={isEmpty}
      isInitialLoad={isInitialLoad}
      isRefreshing={loading && !isInitialLoad}
      listStartIndex={listStartIndex}
      pagination={paginationProps}
      searchInput={searchInput}
      searchLimitDisplay={searchLimitDisplay}
      setSearchInput={setSearchInput}
      setSortBy={setSortBy}
      showPageOverview={showPageOverview && Boolean(collection?.enabled)}
      showSearchBar={showSearchBar}
      sortBy={sortBy}
      totalSortedCount={sortedMemories.length}
      variant={variant}
      onRefresh={workspace?.refresh ?? load}
    />
  );
}
