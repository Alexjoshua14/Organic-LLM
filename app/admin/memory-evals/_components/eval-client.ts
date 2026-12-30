import type { EvalEntry } from "@/lib/admin/memory-evals/contracts";
import type { MemoryEvalArm } from "@/lib/evals/memory/types";

export const methodName: Record<MemoryEvalArm, string> = {
  baseline: "Repaired baseline",
  unscreened: "Full librarian",
  deterministic: "Rules + librarian",
  jev: "Jev + librarian",
};

export const modeName = { offline: "Simulation", gateway: "Gateway" } as const;

export function entryLabel(entry: EvalEntry) {
  const time = new Date(entry.createdAt).toLocaleString(undefined, {
    dateStyle: "short",
    timeStyle: "short",
  });

  return `${modeName[entry.mode]} · ${entry.status} · ${time}`;
}

export class AccessLost extends Error {}

// The server stops model evaluation after two minutes. Leave time to save partial results.
const RUN_TIMEOUT_MS = 165_000;
const CHAT_TIMEOUT_MS = 50_000;
const READ_TIMEOUT_MS = 30_000;

/** Only our short server errors reach the UI. Never print raw infrastructure responses. */
export async function requestEvaluation<T>(
  url: string,
  body?: unknown,
  signal?: AbortSignal
): Promise<T> {
  const isRun = body !== undefined && !url.endsWith("/chat");
  const timeout = AbortSignal.timeout(
    isRun ? RUN_TIMEOUT_MS : body === undefined ? READ_TIMEOUT_MS : CHAT_TIMEOUT_MS
  );
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  }).catch((error) => {
    if (timeout.aborted)
      throw new Error(
        isRun
          ? "Request timed out. Check history before retrying."
          : "Request timed out. Try again."
      );
    throw error;
  });

  if (response.status === 403 || response.status === 401) throw new AccessLost();
  if (!response.ok) {
    const data = await response.json().catch(() => null);

    const reason = typeof data?.error === "string" ? data.error.slice(0, 200) : undefined;

    if (response.status === 429) {
      const seconds = Number(response.headers.get("Retry-After"));
      const hint =
        seconds > 0 && Number.isFinite(seconds)
          ? ` Try after ${new Date(Date.now() + seconds * 1000).toLocaleString()}.`
          : "";

      throw new Error((reason || "Request limit reached.") + hint);
    }
    throw new Error(reason || "Evaluation unavailable. Please retry.");
  }

  return response.json();
}
