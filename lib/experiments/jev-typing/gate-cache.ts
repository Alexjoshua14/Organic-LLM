/**
 * Short-lived memo of "this account may spend on lab experiments". The full check (two Supabase
 * reads plus the plan budget) costs more than a Jev call, and the experiment makes up to ~10
 * calls a second, so a pass is reused for `ttlMs`. Denials are never cached.
 */

export const GATE_TTL_MS = 30_000;

export class GateCache {
  private passes = new Map<string, { sbUserId: string; expiresAt: number }>();

  constructor(
    private readonly ttlMs = GATE_TTL_MS,
    private readonly now: () => number = Date.now
  ) {}

  get(clerkUserId: string): string | null {
    const hit = this.passes.get(clerkUserId);

    if (!hit) return null;
    if (hit.expiresAt <= this.now()) {
      this.passes.delete(clerkUserId);

      return null;
    }

    return hit.sbUserId;
  }

  set(clerkUserId: string, sbUserId: string): void {
    this.passes.set(clerkUserId, { sbUserId, expiresAt: this.now() + this.ttlMs });
  }
}
