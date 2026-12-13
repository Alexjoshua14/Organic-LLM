"use client";

import type { KeyboardEvent } from "react";

import { ChoicePicker } from "@/components/design-system/choice-picker";
import { Button } from "@/components/third-party/ui/button";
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

function focusWindowOption(index: number) {
  const options = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-heartbeat-window-option="true"]')
  );

  options[index]?.focus();
}

export function HeartbeatSelectors({
  hours,
  status,
  isValidating,
  untilLabel,
  onHoursChange,
  onStatusChange,
  onRefresh,
}: HeartbeatSelectorsProps) {
  const selectedWindow =
    HEARTBEAT_WINDOW_OPTIONS.find((option) => String(option.hours) === hours) ??
    HEARTBEAT_WINDOW_OPTIONS[1];

  function handleWindowKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const current = HEARTBEAT_WINDOW_OPTIONS.findIndex((option) => String(option.hours) === hours);

    if (current < 0) return;

    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      const next = (current + 1) % HEARTBEAT_WINDOW_OPTIONS.length;

      onHoursChange(String(HEARTBEAT_WINDOW_OPTIONS[next].hours));
      focusWindowOption(next);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      const next =
        (current - 1 + HEARTBEAT_WINDOW_OPTIONS.length) % HEARTBEAT_WINDOW_OPTIONS.length;

      onHoursChange(String(HEARTBEAT_WINDOW_OPTIONS[next].hours));
      focusWindowOption(next);
    } else if (event.key === "Home") {
      event.preventDefault();
      onHoursChange(String(HEARTBEAT_WINDOW_OPTIONS[0].hours));
      focusWindowOption(0);
    } else if (event.key === "End") {
      event.preventDefault();
      const last = HEARTBEAT_WINDOW_OPTIONS.length - 1;

      onHoursChange(String(HEARTBEAT_WINDOW_OPTIONS[last].hours));
      focusWindowOption(last);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-2">
          <p id="heartbeat-window-label" className="text-xs text-muted-foreground">
            Time window
          </p>
          <div
            role="radiogroup"
            aria-labelledby="heartbeat-window-label"
            tabIndex={-1}
            className="organic-focus-scope flex flex-wrap gap-1.5"
            onKeyDown={handleWindowKeyDown}
          >
            {HEARTBEAT_WINDOW_OPTIONS.map((option) => {
              const value = String(option.hours);
              const selected = hours === value;

              return (
                <button
                  key={option.hours}
                  type="button"
                  role="radio"
                  data-heartbeat-window-option="true"
                  aria-checked={selected}
                  aria-label={`${option.label}. ${option.description}`}
                  title={option.description}
                  tabIndex={selected ? 0 : -1}
                  disabled={isValidating}
                  onClick={() => onHoursChange(value)}
                  className={cn(
                    "organic-focus organic-lumen-interactive min-h-11 rounded-lg border px-3 py-2 text-sm transition-colors",
                    selected
                      ? "border-border bg-foreground/8 font-medium text-foreground"
                      : "border-transparent bg-muted/30 text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">{selectedWindow.description}</p>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <ChoicePicker
            label="Outcome"
            value={status}
            disabled={isValidating}
            onValueChange={onStatusChange}
            options={outcomeOptions}
            className="min-w-44 border border-border/60 bg-background/60"
          />
          <Button variant="secondary" disabled={isValidating} onClick={onRefresh}>
            Refresh
          </Button>
        </div>
      </div>
      <p role="status" className="text-xs text-muted-foreground">
        {isValidating ? "Loading heartbeats…" : untilLabel}
      </p>
    </div>
  );
}
