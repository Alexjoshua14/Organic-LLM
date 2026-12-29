import type { PerfSummaryRow } from "@/lib/perf/summary-core";

// Synthetic timings only. No records or browser exports from an actual session.
export const sampleNow = Date.parse("2026-12-29T19:15:00Z");
export const sampleRows: PerfSummaryRow[] = [];
function add(phase: string, p75: number, fields: Partial<PerfSummaryRow> = {}) {
  sampleRows.push({
    journey: "thread-switch",
    route: "/arcadia/[id]",
    device: "desktop",
    kind: "phase",
    phase,
    samples: 1240,
    p50: Math.round(p75 * 0.73),
    p75,
    p95: Math.round(p75 * 1.54),
    p99: Math.round(p75 * 2.31),
    withinBudget: 0.92,
    ...fields,
  });
}
for (const device of ["desktop", "mobile"] as const) {
  const factor = device === "desktop" ? 1 : 1.5;
  const fields = { device, samples: device === "desktop" ? 1240 : 322 };
  const action = { ...fields, kind: "journey" as const };
  add("chat:usable", 184 * factor, {
    ...action,
    withinBudget: device === "desktop" ? 0.914 : 0.673,
  });
  add("chat:ready", 126 * factor, { ...action, samples: 430, withinBudget: 0.978 });
  add("chat:usable", 146 * factor, {
    ...action,
    route: "/chat/[id]",
    samples: 630,
    withinBudget: 0.961,
  });
  add("chat:usable", 368 * factor, { ...action, journey: "load", withinBudget: 0.431 });
  add("home:composer-ready", 524 * factor, {
    ...action,
    route: "/",
    journey: "load",
    withinBudget: 0.17,
  });
  add("launcher:ready", 49 * factor, { ...action, journey: "launcher-open", withinBudget: 0.993 });
  for (const [phase, ms] of Object.entries({
    "seg:input": 12,
    "seg:server": 58,
    "seg:download": 31,
    "seg:commit": 18,
    "seg:render": 65,
    "srv:query": 39,
    "srv:auth": 18,
    "srv:decrypt": 4,
    "api:stream-resume": 42,
    "main:blocking": 21,
    "chat:mounted": 129,
    "chat:visible": 156,
    "chat:editor": 163,
    "chat:unlocked": 174,
    "chat:wait-after-view": 28,
    "history:fetch": 82,
    "history:render": 27,
    "history:ready": 109,
    "history:error": 362,
  }))
    add(phase, Math.round(ms * factor), {
      ...fields,
      ...(phase.startsWith("history:") ? { samples: phase === "history:error" ? 3 : 144 } : {}),
    });
  add("vital:cls", device === "desktop" ? 0.042 : 0.100001, {
    ...fields,
    journey: "load",
    samples: 714,
    p50: 0,
    p95: 0.142,
    p99: 0.314,
    withinBudget: device === "desktop" ? 0.921 : 0.743,
  });
  for (const [phase, ms] of Object.entries({
    "vital:ttfb": 421,
    "vital:fcp": 1130,
    "vital:lcp": 1760,
    "vital:inp": 114,
    "load:download": 142,
    "res:font": 84,
    "load:server": 264,
  }))
    add(phase, Math.round(ms * factor), {
      ...fields,
      journey: "load",
      samples: phase === "vital:inp" ? 195 : 714,
    });
}
export const sampleDaily = (["thread-switch", "load", "launcher-open"] as const).flatMap(
  (journey, i) =>
    [292, 316, 310, 326, 286, 302, 274, 281].map((p95, day) => ({
      journey,
      day: `2026-12-${day + 22}`,
      samples: 110,
      p95: Math.round(p95 * [1, 3, 0.4][i]!),
      p50: 120,
    }))
);
