import "server-only";

/**
 * Final system-prompt tail for each actual turn: current date (hour) then the runtime snapshot.
 * Sits after the stable prefix per docs/architecture/decisions/20260912-current-date-last-in-system-prompt.md.
 */

import type { EnvLike } from "@/lib/runtime/deployment";

import { getMemoryAvailabilityCached } from "@/lib/runtime/memory-availability";
import {
  buildRuntimeSnapshot,
  formatRuntimeSnapshotLine,
  isRuntimeSnapshotEnabled,
  type CoarseClientSurface,
  type RuntimeSnapshot,
} from "@/lib/runtime/snapshot";
import { appendCurrentDate } from "@/lib/system-prompt/current-date";

export type AppendTurnSystemTailOptions = {
  /** Server-resolved model id for this turn. */
  modelRoute: string;
  now?: Date;
  env?: EnvLike;
  client?: CoarseClientSurface;
  /** Override memory status (tests); default is the cached probe. */
  memory?: RuntimeSnapshot["memory"];
};

export type TurnSystemTail = {
  prompt: string;
  /** Null when the feature flag is off. */
  snapshot: RuntimeSnapshot | null;
};

/**
 * Append date + runtime snapshot at the end of the system string.
 * Never writes a chat message; providers see this only as system instructions.
 */
export function appendTurnSystemTail(
  systemPrompt: string,
  options: AppendTurnSystemTailOptions
): TurnSystemTail {
  const now = options.now ?? new Date();
  const env = options.env ?? process.env;
  const withDate = appendCurrentDate(systemPrompt, now);

  if (!isRuntimeSnapshotEnabled(env)) {
    return { prompt: withDate, snapshot: null };
  }

  const snapshot = buildRuntimeSnapshot({
    modelRoute: options.modelRoute,
    memory: options.memory ?? getMemoryAvailabilityCached(now.getTime()),
    now,
    env,
    client: options.client,
  });

  return {
    prompt: `${withDate}\n${formatRuntimeSnapshotLine(snapshot)}`,
    snapshot,
  };
}
