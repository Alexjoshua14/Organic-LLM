"use client";

import { useState } from "react";
import useSWR from "swr";

import { HeartbeatSelectors } from "./HeartbeatSelectors";
import { HeartbeatSummary } from "./HeartbeatSummary";
import { formatDuration as ms, formatNumber as number, formatUsd as usd } from "./heartbeat-format";

import { Button } from "@/components/third-party/ui/button";
import {
  HEARTBEAT_PAGE_SIZE,
  type HeartbeatDashboardResponse,
} from "@/lib/admin/heartbeat-telemetry";

async function fetchTelemetry(url: string): Promise<HeartbeatDashboardResponse> {
  const response = await fetch(url, { cache: "no-store", credentials: "same-origin" });

  if (!response.ok)
    throw new Error(
      response.status === 403
        ? "Admin access is required."
        : "Heartbeat telemetry unavailable. Check the telemetry migrations and retry."
    );

  return response.json();
}

export function HeartbeatDashboard() {
  const [query, setQuery] = useState({ hours: "24", status: "all", offset: 0, until: "" });
  const params = new URLSearchParams({
    hours: query.hours,
    status: query.status,
    offset: String(query.offset),
  });

  if (query.until) params.set("until", query.until);
  const { data, error, isValidating, mutate } = useSWR<HeartbeatDashboardResponse>(
    `/api/admin/heartbeats?${params}`,
    fetchTelemetry,
    { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false }
  );
  const refresh = () => {
    if (query.offset || query.until) setQuery({ ...query, offset: 0, until: "" });
    else void mutate();
  };
  const setHours = (hours: string) => setQuery({ ...query, hours, offset: 0, until: "" });
  const setStatus = (status: string) => setQuery({ ...query, status, offset: 0, until: "" });

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-lg font-medium">Multiagent heartbeats</h2>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Observed heartbeat polls across all accounts. Best-effort telemetry; snapshot contents and
          account identifiers are excluded. All time covers every retained raw poll; summaries use
          the full filtered window even while the poll list pages.
        </p>
      </div>
      <HeartbeatSelectors
        hours={query.hours}
        status={query.status}
        isValidating={isValidating}
        untilLabel={data ? `Window ending ${new Date(data.until).toLocaleString()}` : ""}
        onHoursChange={setHours}
        onStatusChange={setStatus}
        onRefresh={refresh}
      />
      {error ? (
        <p role="alert" className="text-sm">
          {error.message}
        </p>
      ) : null}
      {data ? (
        <>
          <HeartbeatSummary data={data} />
          <section aria-labelledby="runs-heading" className="space-y-3">
            <h3 id="runs-heading" className="text-sm font-medium">
              Individual polls
            </h3>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left text-xs">
                <caption className="sr-only">
                  Recent heartbeat polls, newest first. Working and total agent counts are measured
                  per poll. Totals above include the whole window, not only this page.
                </caption>
                <thead className="border-b border-border text-muted-foreground">
                  <tr>
                    {[
                      "Recorded",
                      "Outcome",
                      "Agents working / total",
                      "Input / output tokens",
                      "Heartbeat / Jev",
                      "Reported cost",
                      "Details",
                    ].map((label) => (
                      <th scope="col" key={label} className="px-3 py-2 font-medium">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.runs.map((run) => (
                    <tr key={run.id} className="border-b border-border/40 align-top last:border-0">
                      <td className="whitespace-nowrap px-3 py-2">
                        {new Date(run.started_at).toLocaleString()}
                      </td>
                      <td className="px-3 py-2">{run.status}</td>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                        {number(run.working_subagent_count)} / {number(run.subagent_count)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                        {number(run.input_tokens)} / {number(run.output_tokens)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                        {ms(run.duration_ms)} / {ms(run.evaluation_duration_ms)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                        {usd(run.cost_usd)}
                      </td>
                      <td className="min-w-48 px-3 py-2">
                        <details>
                          <summary className="organic-focus cursor-pointer rounded-sm">
                            {run.event_count} events · {run.stage}
                          </summary>
                          <dl className="mt-2 space-y-1 text-muted-foreground">
                            <div>
                              <dt className="inline">Model: </dt>
                              <dd className="inline">{run.model_id ?? "—"}</dd>
                            </div>
                            <div>
                              <dt className="inline">Provider: </dt>
                              <dd className="inline">{run.provider ?? "—"}</dd>
                            </div>
                            <div>
                              <dt className="inline">Snapshot: </dt>
                              <dd className="inline">
                                {number(run.snapshot_chars)} chars · {ms(run.snapshot_duration_ms)}
                              </dd>
                            </div>
                            <div>
                              <dt className="inline">Error: </dt>
                              <dd className="inline">{run.error_code ?? "—"}</dd>
                            </div>
                          </dl>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!data.runs.length ? (
                <p className="p-4 text-sm text-muted-foreground">
                  No polls on this page. Try a wider window or another outcome.
                </p>
              ) : null}
            </div>
            <div className="flex items-center gap-3">
              <Button
                size="sm"
                variant="ghost"
                disabled={isValidating || query.offset === 0}
                onClick={() =>
                  setQuery({
                    ...query,
                    until: data.until,
                    offset: Math.max(0, query.offset - HEARTBEAT_PAGE_SIZE),
                  })
                }
              >
                Newer
              </Button>
              <span className="text-xs tabular-nums text-muted-foreground">
                {data.runs.length ? `${query.offset + 1}–${query.offset + data.runs.length}` : "0"}{" "}
                of {number(data.summary.runs)}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={
                  isValidating ||
                  query.offset + HEARTBEAT_PAGE_SIZE >= data.summary.runs ||
                  query.offset >= 10_000
                }
                onClick={() =>
                  setQuery({
                    ...query,
                    until: data.until,
                    offset: query.offset + HEARTBEAT_PAGE_SIZE,
                  })
                }
              >
                Older
              </Button>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
