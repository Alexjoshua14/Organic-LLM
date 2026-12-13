"use client";

import type { KeyboardEvent } from "react";

import { RefreshCw } from "lucide-react";

import { ChoicePicker } from "@/components/design-system/choice-picker";
import {
  HEARTBEAT_STATUS_LABELS,
  HEARTBEAT_STATUSES,
  HEARTBEAT_WINDOW_OPTIONS,
} from "@/lib/admin/heartbeat-telemetry";
import { cn } from "@/lib/utils";

const outcomeOptions = [
  { value: "all", label: HEARTBEAT_STATUS_LABELS.all },
  ...HEARTBEAT_STATUSES.map((status) => ({
    value: status,
    label: HEARTBEAT_STATUS_LABELS[status],
  })),
] as const;

type HeartbeatSelectorsProps = {
  hours: string;
  status: string;
  isValidating: boolean;
  untilLabel: string;
  onHoursChange: (hours: string) => void;
  onStatusChange: (status: string) => void;
  onRefresh: () => void;
};

export function HeartbeatSelectors({
  hours,
  status,
  isValidating,
  untilLabel,
  onHoursChange,
  onStatusChange,
  onRefresh,
}: HeartbeatSelectorsProps) {
  function handleWindowKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const options = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')
    );
    const current = options.findIndex((option) => option === event.target);
    const start =
      current < 0
        ? HEARTBEAT_WINDOW_OPTIONS.findIndex((option) => String(option.hours) === hours)
        : current;
    const last = options.length - 1;
    const targets: Record<string, number> = {
      ArrowRight: (start + 1) % options.length,
      ArrowDown: (start + 1) % options.length,
      ArrowLeft: (start + last) % options.length,
      ArrowUp: (start + last) % options.length,
      Home: 0,
      End: last,
    };
    const next = targets[event.key];

    if (!Number.isInteger(next) || !options[next]) return;
    event.preventDefault();
    options[next].focus();
    onHoursChange(options[next].value);
  }

  return (
    <section aria-label="Heartbeat filters" className="space-y-stack-xs">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0 space-y-stack-xs">
          <span className="text-xs font-medium text-muted-foreground">Time window</span>
          <div
            role="radiogroup"
            tabIndex={-1}
            aria-label="Time window"
            onKeyDown={handleWindowKeyDown}
            className="organic-focus-scope grid grid-cols-4 gap-1 rounded-2xl border border-border/60 bg-muted/30 p-1 backdrop-blur-md"
          >
            {HEARTBEAT_WINDOW_OPTIONS.map((option) => {
              const value = String(option.hours);
              const selected = hours === value;

              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  value={value}
                  aria-checked={selected}
                  aria-label={option.label}
                  title={option.description}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => onHoursChange(value)}
                  className={cn(
                    "organic-focus organic-lumen-interactive min-h-11 cursor-pointer rounded-xl border px-1 text-sm font-medium tabular-nums sm:px-3",
                    selected
                      ? "border-border/70 bg-background/90 text-foreground shadow-sm"
                      : "border-transparent text-muted-foreground"
                  )}
                >
                  <span className="hidden sm:inline">{option.label}</span>
                  <span className="sm:hidden">{option.short}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex min-w-0 items-end gap-2 md:min-w-72">
          <div className="min-w-0 flex-1 space-y-stack-xs">
            <span className="block text-xs font-medium text-muted-foreground">Outcome</span>
            <ChoicePicker
              label="Outcome"
              value={status}
              onValueChange={onStatusChange}
              options={outcomeOptions}
              className="organic-focus organic-lumen-interactive min-h-13 w-full cursor-pointer justify-between rounded-2xl border border-border/60 bg-background/60 backdrop-blur-md hover:bg-background/60 focus-visible:bg-background/60 focus-visible:text-foreground"
            />
          </div>
          <button
            type="button"
            aria-label="Refresh"
            title="Refresh"
            disabled={isValidating}
            onClick={onRefresh}
            className="organic-focus organic-lumen-interactive flex size-13 shrink-0 cursor-pointer items-center justify-center rounded-2xl border border-border/60 bg-background/60 backdrop-blur-md disabled:cursor-progress"
          >
            <RefreshCw
              aria-hidden
              className={cn("size-4", isValidating && "motion-safe:animate-spin")}
            />
          </button>
        </div>
      </div>
      <p role="status" className="min-h-5 text-xs leading-5 text-muted-foreground">
        {isValidating ? "Updating heartbeats…" : untilLabel}
      </p>
    </section>
  );
}
