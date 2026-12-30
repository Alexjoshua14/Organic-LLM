"use client";

import { setPerfConsentOn } from "./enabled";
import { clearPerfReportQueue } from "./report";
import { clearVoiceTrace } from "./voice-trace";

/**
 * The signed-in account's choice to share anonymous performance timings.
 *
 * The server holds the real record (`perf_metrics_consent`) and enforces it: the ingest route
 * drops events from any account that is not "on". This store mirrors it so the UI can show it and
 * the reporter can stop at once. A tiny per-account hint in localStorage ("on" only) lets the very
 * first page view of a visit be measured while the server answer is still in flight; it is never
 * sent anywhere, and the server answer overrides it.
 */

export type PerfConsentUiState = "loading" | "on" | "off" | "unset" | "unavailable";

const HINT_PREFIX = "ol:perf-consent:";

let state: PerfConsentUiState = "loading";
let currentUserId: string | null = null;
// A delayed GET must not undo a newer opt-out or apply to the next account.
let revision = 0;
let pendingWrite: Promise<boolean> | undefined;
const listeners = new Set<() => void>();

function apply(next: PerfConsentUiState, layout = false) {
  state = next;
  setPerfConsentOn(next === "on", { layout });
  if (next !== "on") clearPerfReportQueue();
  for (const listener of listeners) listener();
}

function writeHint(userId: string, on: boolean) {
  try {
    if (on) localStorage.setItem(HINT_PREFIX + userId, "on");
    else localStorage.removeItem(HINT_PREFIX + userId);
  } catch {
    // Private mode etc.: the hint is only an optimization.
  }
}

export function getPerfConsentState(): PerfConsentUiState {
  return state;
}

export function subscribePerfConsent(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/** Called as soon as a signed-in user is known, before the server answers. */
export function primePerfConsent(userId: string) {
  if (currentUserId === userId) return;
  clearVoiceTrace();
  revision++;
  pendingWrite = undefined;
  clearPerfReportQueue();
  currentUserId = userId;
  state = "loading";
  let hinted = false;

  try {
    hinted = localStorage.getItem(HINT_PREFIX + userId) === "on";
  } catch {
    hinted = false;
  }
  setPerfConsentOn(hinted, { confirmed: false });
}

/** Fetches the account's server-held choice. Fails closed: any error means "do not collect". */
export async function loadPerfConsent(userId: string): Promise<void> {
  primePerfConsent(userId);
  if (pendingWrite) {
    await pendingWrite;

    return;
  }
  const request = ++revision;

  try {
    const res = await fetch("/api/perf/consent", { cache: "no-store" });

    if (revision !== request) return;
    if (!res.ok) return apply("unavailable");

    const json = (await res.json()) as { state?: string; layout?: boolean };

    if (revision !== request) return;
    const next = json.state;

    if (next === "on" || next === "off" || next === "unset" || next === "unavailable") {
      if (currentUserId === userId) {
        writeHint(userId, next === "on");
        apply(next, json.layout === true);
      }

      return;
    }
    apply("unavailable");
  } catch {
    if (revision === request) apply("unavailable");
  }
}

/** Serialize writes so a slow first-visit opt-in cannot arrive after a newer opt-out. */
export async function setPerfConsent(
  enabled: boolean,
  source: "settings" | "notice" = "settings"
): Promise<boolean> {
  const initial = source === "notice";

  if (initial && (!enabled || state !== "unset" || pendingWrite)) return false;
  const request = ++revision;
  const previous = state;
  const userId = currentUserId;
  const earlier = pendingWrite;

  // Stop immediately. Do not start sharing until the server confirms the choice.
  if (!enabled) {
    if (userId) writeHint(userId, false);
    apply("off");
  }

  const send = async () => {
    if (earlier) await earlier;
    if (revision !== request || currentUserId !== userId) return false;

    try {
      const res = await fetch("/api/perf/consent", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(initial ? { enabled, initial } : { enabled }),
      });
      const json = (await res.json().catch(() => null)) as { state?: string } | null;

      if (revision !== request) return false;
      const confirmed = enabled ? "on" : "off";

      if (initial && res.ok && json?.state === "off") {
        if (userId) writeHint(userId, false);
        apply("off");

        return false;
      }
      if (res.ok && json?.state === confirmed) {
        if (userId) writeHint(userId, enabled);
        apply(confirmed);

        return true;
      }
    } catch {
      // A failed save cannot grant sharing permission.
    }
    if (revision === request) apply(previous === "off" ? "off" : "unavailable");

    return false;
  };

  const write = send();

  pendingWrite = write;
  try {
    return await write;
  } finally {
    if (pendingWrite === write) pendingWrite = undefined;
  }
}

/** Sign-out: forget everything account-specific. */
export function resetPerfConsent() {
  clearVoiceTrace();
  revision++;
  pendingWrite = undefined;
  currentUserId = null;
  apply("loading");
}
