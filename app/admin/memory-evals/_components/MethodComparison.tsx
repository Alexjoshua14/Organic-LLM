"use client";

import type { EvalDetail } from "@/lib/admin/memory-evals/contracts";
import type { MemoryEvalMetrics, MemoryEvalSummary } from "@/lib/evals/memory/types";

import { useState } from "react";

import {
  formatDuration,
  formatNumber,
  formatRate,
  formatUsd,
} from "../../heartbeats/_components/heartbeat-format";

import { methodName, modeName } from "./eval-client";

import { ChoicePicker } from "@/components/design-system/choice-picker";

const metrics: [keyof MemoryEvalMetrics, string][] = [
  ["answerQuality", "Answer evidence"],
  ["candidateRecall", "Candidate recall"],
  ["discoveryRecall", "Discovery recall"],
  ["screeningRecall", "Screening recall"],
  ["falseMerges", "False merge proposals"],
  ["informationLoss", "Information lost"],
  ["correctionConsistency", "Corrections honored"],
  ["forgettingConsistency", "Forgetting honored"],
  ["reversalConsistency", "Reversals honored"],
  ["regressions", "Regressions"],
];
const operations: [string, (arm: MemoryEvalSummary) => string][] = [
  ["Cases with failures", ({ failedCases, totalCases }) => `${failedCases} / ${totalCases}`],
  ["Screening calls", ({ usage }) => formatNumber(usage.screenCalls)],
  ["Librarian calls", ({ usage }) => formatNumber(usage.librarianCalls)],
  ["Retries", ({ usage }) => formatNumber(usage.retries)],
  [
    "Tokens in / out",
    ({ usage }) => `${formatNumber(usage.inputTokens)} / ${formatNumber(usage.outputTokens)}`,
  ],
  ["Reported spend", ({ usage }) => formatUsd(usage.billedUsd)],
  ["Estimated component", ({ usage }) => formatUsd(usage.estimatedUsd)],
  ["Unpriced calls", ({ usage }) => formatNumber(usage.unpricedCalls)],
  ["Case latency · p95", ({ p95CaseMs }) => formatDuration(p95CaseMs)],
  ["Total case time", ({ usage }) => formatDuration(usage.durationMs)],
];

export function MethodComparison({ run, other }: { run: EvalDetail; other?: EvalDetail }) {
  const [split, setSplit] = useState("heldOut");
  const heldOut = split === "heldOut";
  const values = metrics.map(([key, label]): [string, (arm: MemoryEvalSummary) => string] => [
    label,
    (arm) => {
      const { numerator, denominator } = (heldOut ? arm.heldOut : arm.metrics)[key];

      return denominator
        ? `${formatRate(numerator, denominator)} · ${numerator}/${denominator}`
        : "—";
    },
  ]);
  const arms = run.summaries.map((current) => ({
    current,
    previous: other?.summaries.find((item) => item.arm === current.arm),
  }));

  return (
    <section aria-label="Method comparison" className="space-y-stack-md">
      <div className="flex flex-wrap items-center justify-between gap-inline-md">
        <div className="max-w-xl space-y-stack-xs">
          <h3 className="text-base font-medium">Method comparison</h3>
          <p className="text-sm text-muted-foreground">
            Answer checks score the evidence selected for a response. No proposals are applied. A
            dash means unmeasured. Costs and latency cover all histories.
          </p>
        </div>
        <ChoicePicker
          label="Quality sample"
          value={split}
          options={[
            { value: "heldOut", label: "Held-out histories" },
            { value: "all", label: "All histories" },
          ]}
          onValueChange={setSplit}
        />
      </div>
      {other && (
        <div className="space-y-stack-xs text-sm text-muted-foreground">
          <p>
            Each second line shows {modeName[other.mode].toLowerCase()} results from{" "}
            {new Date(other.startedAt).toLocaleString()}.
          </p>
          {(other.metadata.fixtureHash !== run.metadata.fixtureHash ||
            other.metadata.policyVersion !== run.metadata.policyVersion ||
            other.metadata.screeningModel !== run.metadata.screeningModel ||
            other.metadata.librarianModel !== run.metadata.librarianModel ||
            other.metadata.answerMethod !== run.metadata.answerMethod ||
            other.mode !== run.mode ||
            other.status !== "completed" ||
            run.status !== "completed") && (
            <p className="font-medium text-foreground">
              The datasets, policies, models or completion states differ. Read these figures
              separately.
            </p>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground md:hidden">
        Scroll horizontally to compare all four methods.
      </p>
      <div
        className="organic-focus overflow-x-auto rounded-2xl border border-border/70 bg-background/60"
        role="region"
        aria-label="Results by method"
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard scrolling for the wide comparison table.
        tabIndex={0}
      >
        <table className="w-full text-left text-sm tabular-nums">
          <caption className="sr-only">
            Selected run quality and usage by method.{" "}
            {other && "The second line in each cell is the comparison."}
          </caption>
          <thead className="border-b border-border bg-muted/50">
            <tr>
              <th scope="col" className="sticky left-0 bg-muted p-inset-md font-medium">
                Measure
              </th>
              {arms.map(({ current }) => (
                <th
                  key={current.arm}
                  scope="col"
                  className="min-w-36 p-inset-md text-right font-medium"
                >
                  {methodName[current.arm]}
                </th>
              ))}
            </tr>
          </thead>
          {[values, operations].map((rows, i) => (
            <tbody key={i}>
              <tr>
                <th
                  colSpan={5}
                  scope="rowgroup"
                  className="bg-muted/30 px-inset-md py-inset-sm text-xs font-medium uppercase tracking-wide text-muted-foreground"
                >
                  {i ? "All cases · usage" : heldOut ? "Held-out quality" : "All cases · quality"}
                </th>
              </tr>
              {rows.map(([label, format]) => (
                <tr key={label} className="border-b border-border/40 last:border-0">
                  <th
                    scope="row"
                    className="sticky left-0 min-w-36 bg-background px-inset-md py-inset-sm text-xs font-medium sm:text-sm"
                  >
                    {label}
                  </th>
                  {arms.map(({ current, previous }) => (
                    <td
                      key={current.arm}
                      className="whitespace-nowrap px-inset-md py-inset-sm text-right"
                    >
                      {format(current)}
                      {previous && (
                        <span className="block text-xs text-muted-foreground">
                          <span className="sr-only">Comparison </span>
                          {format(previous)}
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}

export function RunMetadata({
  run,
  comparison = false,
}: {
  run: EvalDetail;
  comparison?: boolean;
}) {
  const metadata = run.metadata;
  const verified = run.summaries.reduce((total, item) => total + item.usage.verifiedCalls, 0);
  const unverified = run.summaries.reduce((total, item) => total + item.usage.unverifiedCalls, 0);
  const entries = {
    "Run ID": run.id,
    Format: `v${run.schemaVersion} · ${modeName[run.mode]} · ${run.status}`,
    Started: new Date(run.startedAt).toLocaleString(),
    Finished: new Date(run.finishedAt).toLocaleString(),
    "Wall time": formatDuration(run.durationMs),
    "Fictional dataset": metadata.fixtureVersion,
    "Dataset hash": metadata.fixtureHash,
    Policy: metadata.policyVersion,
    Screening: metadata.screeningModel,
    Librarian: metadata.librarianModel,
    Answers: metadata.answerMethod,
    ...(run.mode === "gateway" && {
      "Provider and zero retention on returned calls": `${verified} confirmed · ${unverified} unconfirmed`,
    }),
  };

  return (
    <details className="rounded-xl border border-border/70 p-inset-md text-sm">
      <summary className="organic-focus cursor-pointer rounded-lg p-inset-sm font-medium">
        {comparison ? "Comparison" : "Selected run"} metadata and targets
      </summary>
      <div className="space-y-stack-lg p-inset-sm">
        <dl className="grid gap-inline-md sm:grid-cols-2">
          {Object.entries(entries).map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>
        {metadata.notes.map((note, i) => (
          <p key={i}>{note}</p>
        ))}
        <h4 className="font-medium">Targets only · no result implied</h4>
        <dl className="space-y-stack-sm">
          {run.targets.map(({ name, target }, i) => (
            <div key={i}>
              <dt className="text-muted-foreground">{name}</dt>
              <dd>{target}</dd>
            </div>
          ))}
        </dl>
      </div>
    </details>
  );
}
