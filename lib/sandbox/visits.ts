import { getPrototypeHref, prototypes } from "@/app/sandbox/prototypes/_config/prototypes";
import { sandboxGatewayEntries } from "@/lib/sandbox/gateway";

const DAY_MS = 24 * 60 * 60 * 1000;
const VISIT_COOLDOWN_MS = 5 * 60 * 1000;
const RECENT_ACTIVITY_MS = 30 * DAY_MS;
const USAGE_HALF_LIFE_MS = 7 * DAY_MS;
const GALLERY_HREF = "/sandbox/prototypes";

export const SANDBOX_VISIT_VISIBLE_MS = 1000;
export const SANDBOX_VISITS_CHANGED = "organic:sandbox-visits-changed";
export const prototypeVisitHrefs = prototypes.map(({ slug }) => getPrototypeHref(slug));

export type SandboxVisit = {
  count: number;
  lastViewedAt: number;
  weight: number;
};

export type SandboxVisits = ReadonlyMap<string, SandboxVisit>;

const destinations = [
  ...prototypeVisitHrefs,
  ...sandboxGatewayEntries.map(({ href }) => href),
].sort((a, b) => b.length - a.length);

/** Attribute deep links to the most specific listed destination. The gallery itself is exact. */
export function getSandboxVisitHref(pathname: string): string | undefined {
  const path = pathname.replace(/\/+$/, "");

  if (path === "/sandbox/background") return getPrototypeHref("background");

  return destinations.find(
    (href) => path === href || (href !== GALLERY_HREF && path.startsWith(`${href}/`))
  );
}

export function sandboxVisitStorageKey(userId: string, href: string): string {
  return `organic:sandbox-visits:v1:${userId}:${href}`;
}

export function parseSandboxVisit(raw: string | null): SandboxVisit | undefined {
  if (!raw) return;

  try {
    const visit = JSON.parse(raw) as SandboxVisit | null;

    if (
      visit &&
      Number.isSafeInteger(visit.count) &&
      visit.count > 0 &&
      Number.isSafeInteger(visit.lastViewedAt) &&
      visit.lastViewedAt > 0 &&
      Number.isFinite(visit.weight) &&
      visit.weight > 0
    ) {
      return visit;
    }
  } catch {
    // A corrupt entry falls back to the catalog order.
  }
}

function decayedWeight(visit: SandboxVisit, now: number): number {
  const age = Math.max(0, now - visit.lastViewedAt);

  return visit.weight * 2 ** (-age / USAGE_HALF_LIFE_MS);
}

export function recordSandboxVisit(
  storage: Pick<Storage, "getItem" | "setItem">,
  userId: string,
  href: string,
  now = Date.now()
): boolean {
  const key = sandboxVisitStorageKey(userId, href);

  try {
    const previous = parseSandboxVisit(storage.getItem(key));
    const elapsed = previous ? now - previous.lastViewedAt : Infinity;

    if (elapsed >= 0 && elapsed < VISIT_COOLDOWN_MS) return false;

    const visit: SandboxVisit = {
      count: (previous?.count ?? 0) + 1,
      lastViewedAt: now,
      // Bound frequency so a burst of visits cannot keep an old favorite at the top.
      weight: Math.min(4, 1 + (previous ? decayedWeight(previous, now) : 0)),
    };

    storage.setItem(key, JSON.stringify(visit));

    return true;
  } catch {
    return false;
  }
}

export function orderBySandboxVisits<T>(
  entries: readonly T[],
  getHref: (entry: T) => string,
  visits: SandboxVisits,
  now = Date.now()
): T[] {
  const ranked = entries.map((entry, position) => {
    const visit = visits.get(getHref(entry));
    const lastViewedAt = visit?.lastViewedAt ?? 0;
    const active = visit !== undefined && now - lastViewedAt < RECENT_ACTIVITY_MS;

    return {
      entry,
      position,
      lastViewedAt,
      group: active ? 0 : visit ? 2 : 1,
      score: active ? decayedWeight(visit, now) : 0,
    };
  });

  return ranked
    .sort(
      (a, b) =>
        a.group - b.group ||
        b.score - a.score ||
        b.lastViewedAt - a.lastViewedAt ||
        a.position - b.position
    )
    .map(({ entry }) => entry);
}
