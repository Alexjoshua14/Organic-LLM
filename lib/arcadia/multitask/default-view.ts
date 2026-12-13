import { getSettings } from "@/lib/user-settings";
import {
  multitaskViewStorageKey,
  parseMultitaskViewStored,
} from "@/lib/arcadia/multitask/view-sync";

/**
 * Whether this browser should open Multiagent for a thread that the server still
 * has off. Respects an explicit local toggle; otherwise follows the per-user
 * Quick Settings default (`arcadiaMultiagentDefault`).
 */
export function shouldApplyArcadiaMultiagentDefault(args: {
  threadId: string;
  serverEnabled: boolean;
  /** Injected for tests; production reads live settings. */
  preference?: boolean;
  /** Injected for tests; production reads localStorage. */
  localEnabled?: boolean | null;
}): boolean {
  if (args.serverEnabled) return false;

  const preference = args.preference ?? getSettings().arcadiaMultiagentDefault;

  if (!preference) return false;

  if (args.localEnabled !== undefined) {
    return args.localEnabled === null;
  }

  if (typeof window === "undefined") return false;

  const cached = parseMultitaskViewStored(
    window.localStorage.getItem(multitaskViewStorageKey(args.threadId))
  );

  return cached == null;
}
