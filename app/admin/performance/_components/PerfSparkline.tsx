type TrendPoint = { day: string; p95: number | null };

const W = 120;
const H = 28;
const PAD = 3;

/**
 * Daily p95 for one journey: a single thin line, so no legend is needed (the row names it).
 * The last value is labelled directly; the table beside it is the accessible data view.
 */
export function PerfSparkline({ points: all, label }: { points: TrendPoint[]; label: string }) {
  // Days with too few samples arrive as `null` and are not drawn: a p95 from a handful of events
  // is the worst single event, not a trend point.
  const points = all.filter((p): p is { day: string; p95: number } => p.p95 !== null);

  if (points.length < 2) {
    return (
      <span className="text-2xs text-muted-foreground">Needs 2+ days with enough samples</span>
    );
  }

  const max = Math.max(...points.map((p) => p.p95), 1);
  const firstDay = Date.parse(all[0]!.day);
  const length = Date.parse(all[all.length - 1]!.day) - firstDay;
  const x = (day: string) =>
    PAD + ((Date.parse(day) - firstDay) * (W - PAD * 2)) / Math.max(length, 1);
  const y = (v: number) => H - PAD - (v / max) * (H - PAD * 2);
  const dayMs = 86_400_000;
  const path = points
    .map((p, i) => {
      const gap = !i || Date.parse(p.day) - Date.parse(points[i - 1]!.day) > dayMs;

      return `${gap ? "M" : "L"}${x(p.day).toFixed(1)} ${y(p.p95).toFixed(1)}`;
    })
    .join(" ");
  const last = points[points.length - 1];

  return (
    <span className="inline-flex items-center gap-2">
      <svg
        aria-label={`${label}: daily p95, latest ${Math.round(last.p95)} milliseconds`}
        className="text-foreground/70"
        height={H}
        role="img"
        viewBox={`0 0 ${W} ${H}`}
        width={W}
      >
        <path d={path} fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth={2} />
        {points.map((point) => (
          <circle
            key={point.day}
            cx={x(point.day)}
            cy={y(point.p95)}
            fill="currentColor"
            r={point === last ? PAD : 1.5}
          />
        ))}
      </svg>
      <span className="text-xs tabular-nums text-muted-foreground">{Math.round(last.p95)} ms</span>
    </span>
  );
}
