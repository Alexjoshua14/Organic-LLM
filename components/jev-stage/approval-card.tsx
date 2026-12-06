import { ShieldCheck } from "lucide-react";

import type { JevApprovalCard } from "@/lib/jev-stage/approval-schema";

import { RippleText } from "@/components/design-system/ripple-text";

function approvalFields(detail: string): [string, string][] {
  const data: unknown = JSON.parse(detail || "{}");

  if (!data || typeof data !== "object") return [["Action", String(data)]];

  return Object.entries(data).map(([key, value]) => [
    key.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " "),
    typeof value === "string" ? value : JSON.stringify(value, null, 2),
  ]);
}

export function JevStageApprovalCard({
  approval,
  remaining,
  onDecide,
}: {
  approval: JevApprovalCard;
  remaining: number;
  onDecide: (approved: boolean) => void;
}) {
  const titleId = `jev-approval-${approval.id}`;

  return (
    <section
      aria-labelledby={titleId}
      className="organic-lumen-attention pointer-events-auto flex max-h-full min-h-0 w-full max-w-lg flex-col gap-stack-sm rounded-2xl border border-border bg-background p-inset-md"
    >
      <div className="flex items-center gap-inline-sm">
        <ShieldCheck aria-hidden className="size-4 shrink-0" />
        <h2 id={titleId} className="font-medium">
          <RippleText rippleKey={`approval:${approval.id}`} text={approval.title} />
        </h2>
        {remaining > 0 ? (
          <span className="ml-auto text-xs text-muted-foreground">{remaining} more</span>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">{approval.reason}</p>
      {approval.estimatedUsd !== null ? (
        <p className="text-sm">Estimated read cost ${approval.estimatedUsd.toFixed(2)} USD</p>
      ) : null}
      <dl className="min-h-0 overflow-auto rounded-lg border border-border p-inset-sm text-xs">
        {approvalFields(approval.detail).map(([label, value]) => (
          <div key={label} className="flex items-baseline gap-inline-sm py-1">
            <dt className="w-24 shrink-0 capitalize text-muted-foreground">{label}</dt>
            <dd className="min-w-0 whitespace-pre-wrap break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="shrink-0 text-xs text-muted-foreground">
        Add an optional note in the message box. To change the proposed action, decline and describe
        the change.
      </p>
      <div className="flex shrink-0 flex-wrap justify-end gap-inline-sm">
        <button
          type="button"
          className="organic-focus inline-flex min-h-11 items-center rounded-lg px-inset-sm text-sm text-muted-foreground"
          onClick={() => onDecide(false)}
        >
          Decline
        </button>
        <button
          type="button"
          className="organic-focus inline-flex min-h-11 items-center rounded-lg bg-primary px-inset-sm text-sm font-medium text-primary-foreground"
          onClick={() => onDecide(true)}
        >
          Approve
        </button>
      </div>
    </section>
  );
}
