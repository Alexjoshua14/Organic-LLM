"use client";

import type { TokenTotals } from "@/lib/usage/token-analytics";

import { memo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/third-party/ui/button";
import { spacing } from "@/lib/design-tokens/spacing";
import { cacheRate, usageCost } from "@/lib/usage/token-analytics";
import { cn } from "@/lib/utils";

type Day = TokenTotals & { key: string };
const metrics = {
  costMicros: "Cost",
  input: "Input",
  output: "Output",
  calls: "Calls",
  cache: "Cache rate",
};

type Metric = keyof typeof metrics;

export const percent = (value: number | null) =>
  value === null ? "N/A" : (value * 100).toFixed(1) + "%";
export const inputFills = ["bg-lumen", "bg-foreground/45", "bg-muted-foreground/20"];
const dayLabel = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

function amount(row: Day, key: Metric) {
  return key === "cache" ? cacheRate(row) : row[key];
}
function display(row: Day, key: Metric) {
  if (key === "costMicros") return usageCost(row.costMicros, true);
  if (key === "cache") return percent(cacheRate(row));

  return row[key].toLocaleString();
}

const DailyTable = memo(function DailyTable({ days, hasCost }: { days: Day[]; hasCost: boolean }) {
  return (
    <details className="min-w-0 text-xs">
      <summary className="organic-focus organic-lumen-interactive w-fit cursor-pointer rounded-md py-inset-sm text-muted-foreground">
        Daily values
      </summary>
      <div
        className="organic-focus max-h-80 overflow-auto rounded-lg"
        role="region"
        aria-label="Daily usage"
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard scrolling for the wide daily table.
        tabIndex={0}
      >
        <table className="w-full text-right whitespace-nowrap tabular-nums">
          <caption className="sr-only">Daily usage and gross cost in USD</caption>
          <thead className="sticky top-0 bg-background">
            <tr>
              {[
                "UTC day",
                "Cost",
                "Calls",
                "Input",
                "Cached",
                "Uncached",
                "Unknown",
                "Cache rate",
                "Output",
                "Reasoning",
              ].map((label) => (
                <th key={label} className="p-inset-sm font-medium first:text-left">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <tr key={day.key} className="border-b border-border/50">
                <th className="p-inset-sm text-left font-normal">{day.key}</th>
                <td className="p-inset-sm">
                  {hasCost ? usageCost(day.costMicros, true) : "Unavailable"}
                </td>
                {(["calls", "input", "cached", "uncached", "unknown"] as const).map((key) => (
                  <td className="p-inset-sm" key={key}>
                    {day[key].toLocaleString()}
                  </td>
                ))}
                <td className="p-inset-sm">{percent(cacheRate(day))}</td>
                <td className="p-inset-sm">{day.output.toLocaleString()}</td>
                <td className="p-inset-sm">
                  {hasCost ? (day.reasoning?.toLocaleString() ?? "Unavailable") : "Unavailable"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
});

export function UsageTrend({ days, hasCost }: { days: Day[]; hasCost: boolean }) {
  const [metric, setMetric] = useState<Metric>(hasCost ? "costMicros" : "input");
  const [selected, setSelected] = useState(days.length - 1);
  const day = days[selected];
  const values = days.map((row) => amount(row, metric) ?? 0);
  const peak = Math.max(...values);
  const maximum = metric === "cache" ? 1 : peak || 1;
  const peakDay = days[values.indexOf(peak)];
  const describe =
    dayLabel.format(Date.parse(day.key)) +
    " UTC · " +
    display(day, metric) +
    (metric === "costMicros" ? "" : " " + metrics[metric].toLowerCase());
  const choose = (next: number) => setSelected(Math.min(days.length - 1, Math.max(0, next)));

  return (
    <section className={cn("min-w-0", spacing.card.blockItems)} aria-label="Daily trend">
      <div className="flex flex-wrap items-center justify-between gap-inline-sm">
        <h3 className="text-sm font-medium">Daily activity</h3>
        <select
          aria-label="Chart metric"
          className="organic-focus organic-lumen-interactive min-h-11 rounded-lg border border-border/60 bg-background/50 px-inset-sm text-xs md:min-h-9"
          value={metric}
          onChange={(event) => setMetric(event.target.value as Metric)}
        >
          {Object.entries(metrics).map(([key, label]) =>
            key !== "costMicros" || hasCost ? (
              <option key={key} value={key}>
                {label}
              </option>
            ) : null
          )}
        </select>
      </div>
      <div
        className="organic-focus flex h-40 w-full touch-pan-y cursor-crosshair items-end gap-px overflow-hidden rounded-lg border-b border-border/60 bg-muted/10 select-none"
        role="slider"
        tabIndex={0}
        aria-label="Inspect daily usage"
        aria-valuemin={1}
        aria-valuemax={days.length}
        aria-valuenow={selected + 1}
        aria-valuetext={describe}
        onKeyDown={(event) => {
          const steps: Record<string, number> = {
            ArrowRight: selected + 1,
            ArrowUp: selected + 1,
            ArrowLeft: selected - 1,
            ArrowDown: selected - 1,
            Home: 0,
            End: days.length - 1,
            PageUp: selected + 7,
            PageDown: selected - 7,
          };

          if (Object.hasOwn(steps, event.key)) {
            event.preventDefault();
            choose(steps[event.key]);
          }
        }}
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();

          choose(Math.floor(((event.clientX - rect.left) / rect.width) * days.length));
        }}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();

          choose(Math.floor(((event.clientX - rect.left) / rect.width) * days.length));
        }}
      >
        {days.map((row, i) => (
          <div
            aria-hidden
            key={row.key}
            className={cn(
              "flex h-full min-w-0 flex-1 items-end justify-center",
              i === selected && "bg-lumen/15"
            )}
          >
            <span
              className={cn(
                "flex w-full max-w-14 flex-col-reverse overflow-hidden rounded-t-sm",
                i !== selected && "opacity-75",
                metric !== "input" && "bg-foreground/70 dark:bg-lumen"
              )}
              style={{ height: (values[i] / maximum) * 100 + "%" }}
            >
              {metric === "input" &&
                row.input > 0 &&
                [row.cached, row.uncached, row.unknown].map((value, index) => (
                  <span
                    key={inputFills[index]}
                    className={inputFills[index]}
                    style={{ height: (value / row.input) * 100 + "%" }}
                  />
                ))}
            </span>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap justify-between gap-inline-sm text-xs tabular-nums text-muted-foreground">
        <span>{dayLabel.format(Date.parse(days[0].key))}</span>
        {peak > 0 && <span>Peak {display(peakDay, metric)}</span>}
        <span>{dayLabel.format(Date.parse(days[days.length - 1].key))}</span>
      </div>
      <div className="flex items-center justify-between gap-inline-sm">
        <Button
          size="icon"
          variant="ghost"
          className="size-11"
          aria-label="Previous day"
          onClick={() => choose(selected - 1)}
          disabled={selected === 0}
        >
          <ChevronLeft />
        </Button>
        <div className="min-w-0 text-center tabular-nums">
          <p className="text-sm font-medium">{describe}</p>
          <p className="text-xs text-muted-foreground">
            {day.calls.toLocaleString()} calls · {day.input.toLocaleString()} in ·{" "}
            {day.output.toLocaleString()} out
          </p>
        </div>
        <Button
          size="icon"
          variant="ghost"
          className="size-11"
          aria-label="Next day"
          onClick={() => choose(selected + 1)}
          disabled={selected === days.length - 1}
        >
          <ChevronRight />
        </Button>
      </div>
      <DailyTable days={days} hasCost={hasCost} />
    </section>
  );
}
