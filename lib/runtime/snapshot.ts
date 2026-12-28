/**
 * Per-turn server runtime snapshot (COA-431).
 * Pure builders — no I/O. Call sites supply memory availability and env.
 */

import { APP_VERSION } from "@/lib/app-version";
import {
  resolveRuntimeDeployment,
  resolveRuntimeShortSha,
  type EnvLike,
  type RuntimeDeployment,
} from "@/lib/runtime/deployment";
export type MemoryAvailability = "available" | "unavailable" | "unknown";

export type CoarseViewport = "narrow" | "medium" | "wide";
export type CoarseInput = "touch" | "pointer";

/** Optional coarse client surface — only server-validated enums, never raw pixels or UA. */
export type CoarseClientSurface = {
  viewport?: CoarseViewport;
  input?: CoarseInput;
};

export type RuntimeSnapshot = {
  deployment: RuntimeDeployment;
  sha: string;
  version: string;
  modelRoute: string;
  memory: MemoryAvailability;
  /** Same hour stamp as the date line, so the tail stays stable within the hour when else equal. */
  timeHourUtc: string;
  client?: CoarseClientSurface;
};

export type BuildRuntimeSnapshotInput = {
  /** Server-resolved model id for this turn — never a raw client claim. */
  modelRoute: string;
  memory: MemoryAvailability;
  now?: Date;
  env?: EnvLike;
  /** App version override (tests); defaults to build-injected APP_VERSION. */
  version?: string;
  client?: CoarseClientSurface;
};

const VIEWPORTS = new Set<string>(["narrow", "medium", "wide"]);
const INPUTS = new Set<string>(["touch", "pointer"]);

/** Feature flag: off only when explicitly `"false"`. */
export function isRuntimeSnapshotEnabled(env: EnvLike = process.env): boolean {
  return env.ORGANIC_RUNTIME_SNAPSHOT_ENABLED !== "false";
}

export function hourStampUtc(now: Date = new Date()): string {
  return `${now.toISOString().slice(0, 13)}:00Z`;
}

/**
 * Map a validated Delphi device tier to coarse viewport/input.
 * Returns undefined when nothing safe is known.
 */
export function coarseSurfaceFromDeviceTier(
  tier: "mobile" | "tablet" | "desktop" | undefined
): CoarseClientSurface | undefined {
  if (tier === "mobile") return { viewport: "narrow", input: "touch" };
  if (tier === "tablet") return { viewport: "medium", input: "touch" };
  if (tier === "desktop") return { viewport: "wide", input: "pointer" };

  return undefined;
}

/** Drop anything that isn't an allowlisted coarse enum. */
export function sanitizeCoarseClientSurface(value: unknown): CoarseClientSurface | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const viewport =
    typeof raw.viewport === "string" && VIEWPORTS.has(raw.viewport)
      ? (raw.viewport as CoarseViewport)
      : undefined;
  const input =
    typeof raw.input === "string" && INPUTS.has(raw.input) ? (raw.input as CoarseInput) : undefined;

  if (!viewport && !input) return undefined;

  return { ...(viewport ? { viewport } : {}), ...(input ? { input } : {}) };
}

export function buildRuntimeSnapshot(input: BuildRuntimeSnapshotInput): RuntimeSnapshot {
  const now = input.now ?? new Date();
  const env = input.env ?? process.env;
  const modelRoute = sanitizeModelRoute(input.modelRoute);
  const client = sanitizeCoarseClientSurface(input.client);

  return {
    deployment: resolveRuntimeDeployment(env),
    sha: resolveRuntimeShortSha(env),
    version: sanitizeVersion(input.version ?? env.NEXT_PUBLIC_APP_VERSION ?? APP_VERSION),
    modelRoute,
    memory: sanitizeMemory(input.memory),
    timeHourUtc: hourStampUtc(now),
    ...(client ? { client } : {}),
  };
}

/**
 * One compact line for the system-prompt tail (~60 tokens).
 * No hostnames, IPs, secrets, or admin identifiers.
 */
export function formatRuntimeSnapshotLine(snapshot: RuntimeSnapshot): string {
  const parts = [
    `instance=${snapshot.deployment}`,
    `sha=${snapshot.sha}`,
    `version=${snapshot.version}`,
    `model=${snapshot.modelRoute}`,
    `memory=${snapshot.memory}`,
    `time=${snapshot.timeHourUtc}`,
  ];

  if (snapshot.client?.viewport) parts.push(`viewport=${snapshot.client.viewport}`);
  if (snapshot.client?.input) parts.push(`input=${snapshot.client.input}`);

  return `Runtime: ${parts.join(" ")}`;
}

function sanitizeModelRoute(raw: string): string {
  const trimmed = raw.trim();

  // Keep provider/model ids printable and short; reject control chars / spoofed multiline.
  if (!trimmed || trimmed.length > 120 || /[\r\n\0]/.test(trimmed)) return "unknown";

  return trimmed;
}

function sanitizeVersion(raw: string): string {
  const trimmed = raw.trim();

  if (!trimmed || trimmed.length > 32 || /[\r\n\0]/.test(trimmed)) return "unknown";

  return trimmed;
}

function sanitizeMemory(value: MemoryAvailability): MemoryAvailability {
  if (value === "available" || value === "unavailable" || value === "unknown") return value;

  return "unknown";
}
