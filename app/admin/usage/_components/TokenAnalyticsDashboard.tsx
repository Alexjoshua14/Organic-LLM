"use client";

import type { ProfileBreakdown, TokenAnalytics } from "@/lib/usage/token-analytics";

import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, RefreshCw } from "lucide-react";

import { UsageLedgerDashboard } from "./UsageLedgerDashboard";
import { UsageReport, type ReportFilters } from "./UsageReport";

import { Button } from "@/components/third-party/ui/button";
import { Input } from "@/components/third-party/ui/input";
import { UsageStatCard } from "@/components/usage/usage-stat-card";
import { spacing } from "@/lib/design-tokens/spacing";
import { formatTokenCount } from "@/lib/usage/format";
import { PROFILE_PAGE_SIZE, surfaceLabel, usageCost } from "@/lib/usage/token-analytics";
import { cn } from "@/lib/utils";

type Scope = "app" | "self" | "profiles" | "profile";
type ReportWindow = Pick<TokenAnalytics, "start" | "end">;
type ReportData = TokenAnalytics | (ReportWindow & ProfileBreakdown);
const noFilters: ReportFilters = { surface: "", model: "" };
const views = [
  ["app", "Application"],
  ["profiles", "By user"],
  ["self", "My usage"],
] as const;

function ProfileLookup({ onSelect }: { onSelect: (id: string) => void }) {
  return (
    <form
      className="flex flex-wrap items-end gap-inline-sm"
      onSubmit={(event) => {
        event.preventDefault();
        const id = new FormData(event.currentTarget).get("profileId");

        if (typeof id === "string") onSelect(id.trim());
      }}
    >
      <label
        htmlFor="usage-profile"
        className="min-w-0 flex-1 space-y-stack-xs text-xs text-muted-foreground"
      >
        Profile ID
        <Input
          id="usage-profile"
          name="profileId"
          className="mt-stack-xs min-h-11 font-mono text-xs md:min-h-9"
          autoComplete="off"
          placeholder="Paste a profile UUID"
          required
          pattern="\s*[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\s*"
          title="Enter a complete profile UUID"
        />
      </label>
      <Button variant="outline" className="min-h-11 md:min-h-9" type="submit">
        Open
      </Button>
    </form>
  );
}

function ProfileList({
  data,
  onSelect,
  offset,
  onPage,
}: {
  data: ProfileBreakdown;
  onSelect: (id: string) => void;
  offset: number;
  onPage: (offset: number) => void;
}) {
  return (
    <section className={spacing.card.block} aria-label="Usage by user">
      <div className="divide-y divide-border/50">
        {data.profiles.map(({ ownerId, input, output, calls, costMicros }) => (
          <button
            key={ownerId}
            onClick={() => onSelect(ownerId)}
            className="organic-focus organic-lumen-interactive flex min-h-11 w-full cursor-pointer flex-wrap items-center justify-between gap-inline-sm rounded-lg p-inset-md text-left"
          >
            <span className="min-w-0 space-y-stack-xs">
              <span className="block break-all font-mono text-xs">{ownerId}</span>
              <span className="block text-xs tabular-nums text-muted-foreground">
                {calls.toLocaleString()} calls · {formatTokenCount(input)} in ·{" "}
                {formatTokenCount(output)} out
              </span>
            </span>
            <span className="inline-flex items-center gap-inline-sm font-medium tabular-nums">
              {usageCost(costMicros, true)}
              <ArrowRight aria-hidden className="size-4" />
            </span>
          </button>
        ))}
        {!data.profiles.length && (
          <p role="status" className="py-inset-lg text-sm text-muted-foreground">
            No users with recorded usage for this selection.
          </p>
        )}
      </div>
      {(offset > 0 || data.hasMore) && (
        <div className="flex items-center justify-between gap-inline-sm text-xs">
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11"
            disabled={offset === 0}
            onClick={() => onPage(offset - PROFILE_PAGE_SIZE)}
          >
            Previous
          </Button>
          <span>Page {offset / PROFILE_PAGE_SIZE + 1}</span>
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11"
            disabled={!data.hasMore}
            onClick={() => onPage(offset + PROFILE_PAGE_SIZE)}
          >
            Next
          </Button>
        </div>
      )}
    </section>
  );
}

// This component is keyed by the query. A changed account, date or page never
// displays the previous request's numbers while a new response is in flight.
function AnalyticsResults({
  query,
  days,
  scope,
  filters,
  setFilters,
  offset,
  onPage,
  onSelect,
  onUsers,
  onSnapshot,
  onRefresh,
}: {
  query: string;
  days: number;
  scope: Scope;
  filters: ReportFilters;
  setFilters: (next: ReportFilters) => void;
  offset: number;
  onPage: (offset: number, end: string) => void;
  onSelect: (id: string, end: string) => void;
  onUsers: (end: string) => void;
  onSnapshot: (end: string) => void;
  onRefresh: () => void;
}) {
  const [data, setData] = useState<ReportData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await fetch("/api/admin/token-analytics?" + query, {
          signal: controller.signal,
          cache: "no-store",
        });

        if (!response.ok) {
          if (!controller.signal.aborted)
            setError(
              response.status === 403
                ? "Administrator access is required."
                : response.status === 400
                  ? "Check the profile ID or refresh this report."
                  : "Usage is unavailable. Check the analytics migration or try a shorter range."
            );

          return;
        }
        const body = await response.json();

        if (
          !Array.isArray(scope === "profiles" ? body?.profiles : body?.rows) ||
          !Number.isFinite(Date.parse(body.start)) ||
          !Number.isFinite(Date.parse(body.end))
        )
          throw new Error("Invalid report");
        if (!controller.signal.aborted) {
          const { start, end } = body;

          onSnapshot(end);
          setData(
            scope === "profiles"
              ? { start, end, profiles: body.profiles, hasMore: body.hasMore }
              : { start, end, rows: body.rows }
          );
        }
      } catch {
        if (!controller.signal.aborted)
          setError("Couldn’t load usage. Check your connection and try again.");
      }
    };

    void load();

    return () => controller.abort();
  }, [query, scope, onSnapshot]);

  if (error)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-inline-sm text-sm">
        <p>{error}</p>
        <Button variant="outline" onClick={onRefresh}>
          Try again
        </Button>
      </div>
    );
  if (!data)
    return (
      <div role="status" className={spacing.card.block}>
        <span className="text-sm text-muted-foreground">Loading usage…</span>
        <div className="grid grid-cols-2 gap-inline-sm lg:grid-cols-4">
          {["Gross cost", "Calls", "Input tokens", "Output tokens"].map((label) => (
            <UsageStatCard key={label} label={label} />
          ))}
        </div>
      </div>
    );

  if ("profiles" in data)
    return (
      <ProfileList
        data={data}
        offset={offset}
        onPage={(page) => onPage(page, data.end)}
        onSelect={(id) => onSelect(id, data.end)}
      />
    );

  return (
    <UsageReport
      data={data}
      days={days}
      filters={filters}
      setFilters={setFilters}
      onUsers={scope === "app" ? () => onUsers(data.end) : undefined}
    />
  );
}

export function TokenAnalyticsDashboard({ ownerId }: { ownerId: string }) {
  const [ledger, setLedger] = useState(false);
  const [scope, setScope] = useState<Scope>("app");
  const [profile, setProfile] = useState("");
  const [days, setDays] = useState(30);
  const [filters, setFilters] = useState(noFilters);
  const [offset, setOffset] = useState(0);
  const [until, setUntil] = useState("");
  const [snapshot, setSnapshot] = useState("");
  const [revision, setRevision] = useState(0);

  function refresh() {
    setOffset(0);
    setUntil("");
    setSnapshot("");
    setRevision((n) => n + 1);
  }
  function openUsers(end: string) {
    setScope("profiles");
    setUntil(end);
    setOffset(0);
  }
  function openProfile(id: string, end: string) {
    setProfile(id);
    setUntil(end);
    setScope("profile");
  }
  const query = new URLSearchParams({ days: String(days), scope });

  if (until) query.set("until", until);
  if (scope === "profile") query.set("ownerId", profile);
  if (scope === "profiles") {
    query.set("offset", String(offset));
    if (filters.surface) query.set("surface", filters.surface);
    if (filters.model) query.set("model", filters.model);
  }
  const filtered = Boolean(filters.surface || filters.model);

  return (
    <div className={spacing.card.section}>
      <div className="flex flex-wrap items-center justify-between gap-inline-sm">
        <h2 className="font-commissioner text-2xl font-light tracking-tight">Usage &amp; costs</h2>
        <div className="flex gap-inline-xs" role="group" aria-label="Usage views">
          <Button
            className="min-h-11 md:min-h-9"
            variant={!ledger ? "secondary" : "ghost"}
            aria-pressed={!ledger}
            onClick={() => setLedger(false)}
          >
            Analytics
          </Button>
          <Button
            className="min-h-11 md:min-h-9"
            variant={ledger ? "secondary" : "ghost"}
            aria-pressed={ledger}
            onClick={() => setLedger(true)}
          >
            Ledger
          </Button>
        </div>
      </div>
      {ledger ? (
        <UsageLedgerDashboard initialOwnerId={scope === "profile" ? profile : ownerId} />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-inline-sm">
            <div
              role="group"
              aria-label="Report scope"
              className="flex flex-wrap items-center gap-inline-xs max-sm:w-full"
            >
              {views.map(([key, label]) => {
                const active = key === scope || (key === "profiles" && scope === "profile");

                return (
                  <Button
                    key={key}
                    size="sm"
                    aria-pressed={active}
                    variant={active ? "secondary" : "ghost"}
                    className={cn(
                      "min-h-11 px-inset-sm text-xs max-sm:flex-1 sm:px-inset-md sm:text-sm md:min-h-9",
                      active && "font-semibold text-foreground dark:text-lumen"
                    )}
                    onClick={() => {
                      if (scope === key) return;
                      setScope(key);
                      setOffset(0);
                      setUntil(snapshot);
                    }}
                  >
                    {label}
                  </Button>
                );
              })}
            </div>
            <div className="flex items-center justify-between gap-inline-sm max-sm:w-full">
              <select
                className="organic-focus organic-lumen-interactive min-h-11 rounded-lg border border-border/60 bg-background/50 px-inset-md text-sm md:min-h-9"
                aria-label="Range"
                value={days}
                onChange={(e) => {
                  setDays(Number(e.target.value));
                  refresh();
                }}
              >
                {[7, 30, 90].map((n) => (
                  <option key={n} value={n}>
                    {n} days
                  </option>
                ))}
              </select>
              <Button variant="ghost" className="min-h-11 md:min-h-9" size="sm" onClick={refresh}>
                <RefreshCw aria-hidden />
                Refresh
              </Button>
            </div>
          </div>
          {scope === "profiles" && (
            <>
              <ProfileLookup onSelect={(id) => openProfile(id, snapshot)} />
              <div className="flex flex-wrap items-center justify-between gap-inline-sm text-sm text-muted-foreground">
                <p className="min-w-0 break-all">
                  Highest cost first ·{" "}
                  {filters.surface ? surfaceLabel(filters.surface) : "All surfaces"} ·{" "}
                  {filters.model || "All models"}
                </p>
                {filtered && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setOffset(0);
                      setFilters(noFilters);
                    }}
                  >
                    Clear filters
                  </Button>
                )}
              </div>
            </>
          )}
          {scope === "profile" && (
            <div className="flex flex-wrap items-center gap-inline-sm">
              <Button variant="ghost" size="sm" onClick={() => setScope("profiles")}>
                <ArrowLeft aria-hidden />
                Back to users
              </Button>
              <span className="min-w-0 break-all font-mono text-xs">{profile}</span>
            </div>
          )}
          <AnalyticsResults
            key={query.toString() + ":" + revision}
            query={query.toString()}
            days={days}
            scope={scope}
            filters={filters}
            setFilters={(next) => {
              setOffset(0);
              setFilters(next);
            }}
            offset={offset}
            onPage={(next, end) => {
              setOffset(next);
              setUntil(end);
            }}
            onSelect={openProfile}
            onUsers={openUsers}
            onSnapshot={setSnapshot}
            onRefresh={refresh}
          />
        </>
      )}
    </div>
  );
}
