import { resolveRuntimeDeployment } from "@/lib/runtime/deployment";

export const STRATA_PREVIEW_READ_ONLY_MESSAGE =
  "Strata is read-only on this preview while saved copies are checked.";

// This temporary candidate is routed only through the managed Aetherion worker.
export function isStrataPreviewReadOnly() {
  return resolveRuntimeDeployment() === "aetherion" && process.env.STRATA_READ_ONLY === "1";
}

export function assertStrataPreviewWritable() {
  if (isStrataPreviewReadOnly()) throw new Error(STRATA_PREVIEW_READ_ONLY_MESSAGE);
}

export function isPausedStrataApiRequest(method: string, pathname: string) {
  return (
    method !== "GET" &&
    method !== "HEAD" &&
    method !== "OPTIONS" &&
    (pathname === "/api/prototypes/strata" || pathname.startsWith("/api/prototypes/strata/")) &&
    isStrataPreviewReadOnly()
  );
}
