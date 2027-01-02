"use client";

import type { EvalDetail, EvalEntry, EvalPage } from "@/lib/admin/memory-evals/contracts";
import type { MemoryEvalMode } from "@/lib/evals/memory/types";

import { useEffect, useRef, useState } from "react";
import { Download, FlaskConical, Play, RefreshCw } from "lucide-react";
import useSWR, { SWRConfig } from "swr";
import useSWRInfinite from "swr/infinite";

import { AccessLost, entryLabel, requestEvaluation } from "./eval-client";
import { MethodComparison, RunMetadata } from "./MethodComparison";
import { CaseInspector } from "./CaseInspector";
import { RunChat } from "./RunChat";

import { ChoicePicker } from "@/components/design-system/choice-picker";
import { Button } from "@/components/third-party/ui/button";
import { EVAL_PAGE_SIZE, EVAL_ROUTE } from "@/lib/admin/memory-evals/contracts";

const RUN_REFRESH_MS = 5000;
const hasResult = (r: EvalEntry) => r.status !== "running" && r.status !== "failed";
const runOptions = (entries: EvalEntry[]) =>
  entries.map((entry) => ({
    value: entry.id,
    label: entryLabel(entry),
    description: entry.id,
    disabled: !hasResult(entry),
  }));

type OnDenied = { onDenied: () => void };

export function EvaluationLab() {
  const [denied, setDenied] = useState(false);
  const onDenied = () => setDenied(true);

  if (denied) return <p role="alert">Admin access is required. Sign in and reload.</p>;

  return (
    <SWRConfig
      value={{
        // Prevent reuse between accounts or after leaving this lab.
        provider: () => new Map(),
        shouldRetryOnError: false,
        fetcher: (path: string) => requestEvaluation(path),
        onError: (error) => {
          if (error instanceof AccessLost) onDenied();
        },
      }}
    >
      <RunHistory onDenied={onDenied} />
    </SWRConfig>
  );
}

function RunHistory({ onDenied }: OnDenied) {
  const [mode, setMode] = useState<MemoryEvalMode>("offline");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState<string>();
  const [selected, setSelected] = useState("");
  const [comparison, setComparison] = useState("");
  const history = useSWRInfinite<EvalPage>(
    (page, previous) =>
      previous && !previous.hasMore ? null : `${EVAL_ROUTE}?offset=${page * EVAL_PAGE_SIZE}`,
    {
      refreshInterval: (pages: EvalPage[] | undefined) =>
        pages?.some((page) => page.entries.some((r) => r.status === "running"))
          ? RUN_REFRESH_MS
          : 0,
    }
  );
  const entries = (history.data ?? []).flatMap((page) => page.entries);
  const active =
    entries.find((entry) => entry.id === selected && hasResult(entry)) ?? entries.find(hasResult);
  const other = comparison === active?.id ? "" : comparison;
  const running = entries.filter((entry) => entry.status === "running");

  useEffect(() => () => inFlight.current?.abort(), []);

  async function launch() {
    if (inFlight.current) return;
    const requestId = retry ?? crypto.randomUUID();
    const controller = new AbortController();

    inFlight.current = controller;
    setBusy(true);
    setError("");
    try {
      const record = await requestEvaluation<EvalEntry>(
        EVAL_ROUTE,
        { requestId, mode },
        controller.signal
      );

      setRetry(undefined);
      if (hasResult(record)) setSelected(record.id);
      if (record.status === "failed")
        setError("The earlier run failed. Start a new run to try again.");
    } catch (reason) {
      if (reason instanceof AccessLost) return onDenied();
      setRetry(requestId);
      setError(
        controller.signal.aborted
          ? "Stopped waiting. The server may still save the run. Check history before retrying."
          : reason instanceof Error
            ? reason.message
            : "Run unavailable. Check history before retrying."
      );
    } finally {
      inFlight.current = null;
      setBusy(false);
      void history.mutate();
    }
  }

  return (
    <div className="space-y-stack-2xl">
      <header className="flex flex-wrap items-start justify-between gap-inline-lg">
        <div className="max-w-xl space-y-stack-xs">
          <p className="flex items-center gap-inline-sm text-xs font-medium text-muted-foreground">
            <FlaskConical className="size-4" aria-hidden /> Fictional histories only
          </p>
          <h1 className="font-commissioner text-2xl font-medium tracking-tight">
            Memory evaluations
          </h1>
          <p className="text-sm text-muted-foreground">
            Compare four ways of reviewing the same evidence. Nothing here reads or changes personal
            memory.
          </p>
        </div>
        <div className="flex flex-wrap items-stretch gap-inline-sm">
          <ChoicePicker
            label="Run mode"
            value={mode}
            options={[
              {
                value: "offline",
                label: "Simulation",
                description: "Local model substitutes. No provider calls.",
              },
              {
                value: "gateway",
                label: "Gateway models",
                description: "Send fictional histories to the providers. Uses the admin plan.",
              },
            ]}
            disabled={busy}
            onValueChange={(value) => {
              setMode(value === "gateway" ? "gateway" : "offline");
              setRetry(undefined);
              setError("");
            }}
          />
          <Button
            className="h-auto min-h-11"
            type="button"
            disabled={
              busy || !!history.error || history.isLoading || running.some((r) => r.mode === mode)
            }
            onClick={() => void launch()}
          >
            <Play aria-hidden />
            {busy
              ? "Running…"
              : retry
                ? "Retry request"
                : mode === "offline"
                  ? "Run simulation"
                  : "Run paid evaluation"}
          </Button>
          {busy && (
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11"
              onClick={() => inFlight.current?.abort()}
            >
              Stop waiting
            </Button>
          )}
        </div>
      </header>
      {mode === "gateway" && (
        <p className="text-sm">
          Gateway runs use paid model calls with zero data retention requested. They can take up to
          two minutes. If a route cannot be confirmed, the lab reports missing results.
        </p>
      )}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <section aria-label="Run history" className="space-y-stack-sm">
        <div className="flex items-center justify-between gap-inline-md">
          <h2 className="text-base font-medium">Run history</h2>
          <Button
            className="min-h-11"
            variant="ghost"
            type="button"
            disabled={history.isValidating}
            onClick={() => void history.mutate()}
          >
            <RefreshCw aria-hidden />
            Refresh
          </Button>
        </div>
        {history.error ? (
          <p role="alert">History is unavailable. Check the evaluation migration and retry.</p>
        ) : history.isLoading ? (
          <p role="status">Loading runs…</p>
        ) : entries.length ? (
          <>
            {running.map((entry) => (
              <p key={entry.id} role="status" className="text-sm">
                {entryLabel(entry)}
              </p>
            ))}
            {entries[0].status === "failed" && (
              <p role="status" className="text-sm">
                The latest run was interrupted. No results were saved for it.
              </p>
            )}
            <div className="grid gap-inline-md sm:grid-cols-2">
              <ChoicePicker
                label="Selected run"
                value={active?.id ?? ""}
                options={runOptions(entries)}
                onValueChange={setSelected}
              />
              <ChoicePicker
                label="Compare with"
                value={other}
                options={[
                  { label: "No comparison", value: "" },
                  ...runOptions(entries.filter((entry) => entry.id !== active?.id)),
                ]}
                onValueChange={setComparison}
              />
            </div>
            {history.data?.at(-1)?.hasMore && (
              <Button
                type="button"
                className="min-h-11"
                variant="ghost"
                disabled={history.isValidating}
                onClick={() => void history.setSize(history.size + 1)}
              >
                Load older runs
              </Button>
            )}
          </>
        ) : (
          <p className="rounded-2xl border border-dashed border-border p-inset-xl text-sm text-muted-foreground">
            No saved runs. Start with a simulation to inspect the fictional cases, proposals and
            checks.
          </p>
        )}
      </section>
      {!history.error && active && (
        <SelectedRun key={active.id} id={active.id} comparison={other} onDenied={onDenied} />
      )}
    </div>
  );
}

function SelectedRun({ id, comparison, onDenied }: OnDenied & { id: string; comparison: string }) {
  const selected = useSWR<EvalDetail>(`${EVAL_ROUTE}/${id}`);
  const other = useSWR<EvalDetail>(comparison ? `${EVAL_ROUTE}/${comparison}` : null);
  const [chat, setChat] = useState<{ index?: number } | null>(null);
  const run = selected.data;

  if (selected.error)
    return (
      <div className="flex flex-wrap items-center gap-inline-md">
        <p role="alert">Could not load the selected run.</p>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={() => void selected.mutate()}
        >
          Retry run
        </Button>
      </div>
    );
  if (!run) return <p role="status">Loading results…</p>;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-inline-md">
        <div className="space-y-stack-xs">
          <h2 className="text-lg font-medium">Run results</h2>
          <p className="text-sm text-muted-foreground">
            {run.metadata.simulated
              ? "Simulated decisions and estimated costs. No provider calls."
              : "Gateway decisions. Costs use reported charges where available."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-inline-sm">
          <Button variant="outline" className="min-h-11" asChild>
            <a download href={`${EVAL_ROUTE}/${id}/export`}>
              <Download aria-hidden />
              Export JSON
            </a>
          </Button>
          <RunChat run={run} focus={chat} onChange={setChat} onDenied={onDenied} />
        </div>
      </div>
      {run.status !== "completed" && (
        <div role="status" className="space-y-stack-xs text-sm">
          <p>This run is {run.status}. Missing measurements are not passes.</p>
          {run.interruptions.map(({ reason, count }) => (
            <p className="text-muted-foreground" key={reason}>
              {reason} · {count} unavailable {count === 1 ? "review" : "reviews"}
            </p>
          ))}
        </div>
      )}
      {other.error ? (
        <p role="alert">The comparison run is unavailable.</p>
      ) : other.isLoading ? (
        <p role="status">Loading comparison…</p>
      ) : null}
      <MethodComparison run={run} other={other.error ? undefined : other.data} />
      <RunMetadata run={run} />
      {other.data && !other.error && <RunMetadata run={other.data} comparison />}
      <CaseInspector run={run} onAsk={(index) => setChat({ index })} />
    </>
  );
}
