"use client";

import type { EvalDetail } from "@/lib/admin/memory-evals/contracts";
import type { MemoryEvalCase } from "@/lib/evals/memory/types";

import { useState } from "react";
import { MessageCircle } from "lucide-react";
import useSWR from "swr";

import { methodName } from "./eval-client";

import { ChoicePicker } from "@/components/design-system/choice-picker";
import { Button } from "@/components/third-party/ui/button";
import { EVAL_ROUTE } from "@/lib/admin/memory-evals/contracts";

export function CaseInspector({ run, onAsk }: { run: EvalDetail; onAsk: (index: number) => void }) {
  const [method, setMethod] = useState("all");
  const [filter, setFilter] = useState(
    run.interruptions.length
      ? "unavailable"
      : run.cases.some((c) => c.failureCount)
        ? "failures"
        : "all"
  );
  const [selection, setSelection] = useState("");
  const cases = run.cases.filter(
    (item) =>
      (method === "all" || method === item.arm) &&
      (filter === "all" || (filter === "unavailable" ? item.unavailable : item.failureCount))
  );
  const selected = cases.find((item) => String(item.index) === selection) ?? cases[0];
  const { data, error, mutate } = useSWR<{ artifact: MemoryEvalCase; id: string; index: number }>(
    selected ? `${EVAL_ROUTE}/${run.id}/artifacts/${selected.index}` : null
  );

  return (
    <section aria-label="Case inspector" className="space-y-stack-md">
      <div className="flex flex-wrap items-center justify-between gap-inline-sm">
        <h2 className="text-lg font-medium">Case inspector</h2>
        {selected && (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => onAsk(selected.index)}
          >
            <MessageCircle aria-hidden />
            Ask about this case
          </Button>
        )}
      </div>
      <div className="grid gap-inline-sm sm:grid-cols-2 lg:grid-cols-4">
        <ChoicePicker
          label="Outcome"
          value={filter}
          options={[
            { value: "failures", label: "With failures" },
            ...(run.interruptions.length
              ? [{ value: "unavailable", label: "Unavailable reviews" }]
              : []),
            { value: "all", label: "All outcomes" },
          ]}
          onValueChange={setFilter}
        />
        <ChoicePicker
          label="Method"
          value={method}
          options={[
            { value: "all", label: "All methods" },
            ...run.summaries.map(({ arm }) => ({ value: arm, label: methodName[arm] })),
          ]}
          onValueChange={setMethod}
        />
        <ChoicePicker
          label={`Case · ${cases.length} available`}
          value={selected ? String(selected.index) : ""}
          className="sm:col-span-2"
          options={cases.map((item) => ({
            value: String(item.index),
            label: `${item.title} · ${methodName[item.arm]}`,
            description: `${item.split} · ${item.failureCount} failures`,
          }))}
          onValueChange={setSelection}
        />
      </div>
      {!selected ? (
        <p role="status" className="text-sm text-muted-foreground">
          No cases match this selection.
        </p>
      ) : error ? (
        <div className="flex flex-wrap items-center gap-inline-md">
          <p role="alert">Case details unavailable.</p>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => void mutate()}
          >
            Retry case
          </Button>
        </div>
      ) : data?.id === run.id && data.index === selected.index ? (
        <CaseEvidence artifact={data.artifact} />
      ) : (
        <p role="status">Loading evidence…</p>
      )}
    </section>
  );
}

// Snapshots store context as text so older fixture versions remain readable.
function contextLine(raw: string) {
  try {
    const row = JSON.parse(raw);
    const parts = [
      row.kind,
      row.subject && `Subject ${row.subject}`,
      row.scope && `Scope ${row.scope}`,
      row.attribute,
      row.source?.kind,
      row.source?.speaker,
      row.source?.threadId,
      row.source?.messageId,
      row.revision != null && `Revision ${row.revision}`,
      row.recordedAt && `Recorded ${row.recordedAt}`,
      row.validFrom && `From ${row.validFrom}`,
      row.validUntil && `Until ${row.validUntil}`,
      row.relatedIds?.length && `Related ${row.relatedIds.join(", ")}`,
    ];

    return parts.filter(Boolean).join(" · ") || raw;
  } catch {
    return raw;
  }
}

function CaseEvidence({ artifact }: { artifact: MemoryEvalCase }) {
  const unavailable = artifact.groups.some((group) => group.route === "unavailable");

  return (
    <article className="space-y-stack-lg break-words rounded-2xl border border-border/70 bg-background/60 p-inset-lg text-sm">
      <div className="space-y-stack-xs">
        <p className="text-xs text-muted-foreground">
          {artifact.split} · {methodName[artifact.arm]} · {artifact.historyId}
        </p>
        <h3 className="font-medium">{artifact.title}</h3>
      </div>
      {artifact.failures.length ? (
        <ul className="space-y-stack-xs border-l-2 border-destructive pl-inset-md">
          {artifact.failures.map((message, i) => (
            <li key={i}>{message}</li>
          ))}
        </ul>
      ) : (
        <p>No recorded failures for this case.</p>
      )}
      <div className="space-y-stack-sm">
        <h4 className="font-medium">Checks and answers</h4>
        {artifact.probes.map((probe, i) => (
          <div key={i} className="space-y-stack-xs rounded-lg bg-muted/35 p-inset-md">
            <p className="text-xs text-muted-foreground">
              {probe.kind} ·{" "}
              {probe.kind === "answer" && unavailable
                ? "Unmeasured"
                : probe.passed
                  ? "Passed"
                  : "Failed"}
            </p>
            <p>{probe.question}</p>
            <dl className="grid gap-inline-md sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">Expected</dt>
                <dd className="break-words">{probe.expected || "No answer"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Observed</dt>
                <dd className="break-words">{probe.actual || "No answer"}</dd>
              </div>
            </dl>
          </div>
        ))}
      </div>
      <div className="space-y-stack-sm">
        <h4 className="font-medium">Fictional evidence</h4>
        {artifact.evidence.map((item) => (
          <div className="space-y-stack-xs" key={item.id}>
            <p className="flex flex-wrap items-baseline gap-inline-sm">
              <code className="text-xs">{item.id}</code>
              {item.text}
            </p>
            {item.context && (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {contextLine(item.context)}
              </p>
            )}
          </div>
        ))}
      </div>
      <div className="space-y-stack-sm">
        <h4 className="font-medium">Expected candidates</h4>
        <p>
          {artifact.expected
            .map((item) => `${item.type} (${item.memoryIds.join(", ")})`)
            .join(" · ") || "None"}
        </p>
        <h4 className="font-medium">Routing and proposals</h4>
        {!artifact.groups.length && <p>No groups reviewed.</p>}
        {artifact.groups.map(({ memoryIds, route, reason, proposal }, i) => (
          <details key={i} className="rounded-lg border border-border/70">
            <summary className="organic-focus cursor-pointer rounded-lg p-inset-md">
              {memoryIds.join(" + ")} · {route} · {proposal?.type ?? "No proposal"}
            </summary>
            <div className="space-y-stack-xs p-inset-md pt-0">
              <p>{reason}</p>
              {proposal && (
                <>
                  <p>
                    {proposal.disposition} · {proposal.subject ?? "Unknown subject"} ·{" "}
                    {proposal.scope ?? "Unknown scope"}
                  </p>
                  <p>{proposal.reason}</p>
                  {proposal.evidence.map((item) => (
                    <p key={item.id} className="break-words text-xs text-muted-foreground">
                      {[
                        item.id,
                        `revision ${item.revision}`,
                        item.source.kind,
                        item.source.speaker,
                        item.source.threadId,
                        item.source.messageId,
                        item.recordedAt && `Recorded ${item.recordedAt}`,
                        item.validFrom && `From ${item.validFrom}`,
                        item.validUntil && `Until ${item.validUntil}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  ))}
                </>
              )}
            </div>
          </details>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {artifact.usage.screenCalls} screens · {artifact.usage.librarianCalls} librarian calls ·{" "}
        {artifact.usage.retries} retries · {Math.round(artifact.usage.durationMs)} ms
      </p>
    </article>
  );
}
