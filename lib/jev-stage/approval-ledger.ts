import { createHash } from "node:crypto";

import type { JevApprovalAttempt, JevApprovalCard, JevApprovalDecision } from "./approval-schema";

/**
 * Pure approval state, stored privately inside the encrypted Stage head. Every function returns
 * a new ledger, or the same reference when nothing changed. The caller must save each result
 * atomically before acting on it; at-most-once execution depends on that save.
 */

/** How long a proposal can be decided. */
export const APPROVAL_TTL_MS = 15 * 60_000;
/** A claimed action must start within this window. */
export const APPROVAL_START_WINDOW_MS = 30_000;
/** Longer than the start window, so an action shown as unstarted can no longer start. */
export const APPROVAL_ABANDONED_MS = 60_000;
/** Longer than the Stage route's 300 s `maxDuration`, so the executor is gone by then. */
export const APPROVAL_EXECUTION_TIMEOUT_MS = 330_000;

export const APPROVAL_DECLINED_REPLY = "I declined the proposed action.";
export const APPROVAL_NOT_STARTED_REPLY = "The approved action did not start. Nothing was changed.";
export const APPROVAL_UNKNOWN_REPLY =
  "The approved action could not be confirmed. Check the target before retrying.";

export type Proposal = Omit<JevApprovalCard, "version" | "idempotencyKey"> & {
  requestId: string;
  toolName: string;
  toolCallId: string;
  input: unknown;
  model: string;
  request: string;
};

type AttemptStatus = JevApprovalAttempt["status"];

type EntryToken = {
  readonly id: string;
  readonly key: string;
  readonly version: number;
  readonly requestId: string;
  readonly title: string;
  /** Detects a reused ID after the proposal itself has been dropped. */
  readonly fingerprint: string;
};

type PendingEntry = EntryToken & {
  readonly state: "pending";
  readonly expiresAt: number;
  readonly proposal: Readonly<Proposal>;
};

/** Expired or reset before a decision. It can never be claimed. */
type ClosedEntry = EntryToken & { readonly state: "closed" };

type DecidedEntry = EntryToken & {
  readonly state: "decided";
  readonly snapshotVersion: number;
  readonly approved: boolean;
  readonly noteHash: string;
  readonly status: AttemptStatus;
  readonly reply: string;
  /** When `status` was last set. */
  readonly at: number;
  /** Reset hides an attempt but keeps it for safe retries. */
  readonly hidden: boolean;
};

type Entry = PendingEntry | ClosedEntry | DecidedEntry;

/** An array, because an ID such as `__proto__` is valid and unsafe as an object key. */
export type Ledger = { readonly entries: readonly Entry[] };

export type ClaimResult = {
  ledger: Ledger;
  kind: "claimed" | "replay" | "conflict" | "declined";
  attempt?: JevApprovalAttempt;
  /** Present only for `claimed`: the one time the caller may execute this action. */
  proposal?: Proposal;
};

/** The requested change is not allowed. Never run the action after catching this. */
export class ApprovalLedgerError extends Error {
  override name = "ApprovalLedgerError";
}

function fingerprint(proposal: Proposal) {
  const canonical = JSON.stringify(proposal, (_key, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value
  );

  return createHash("sha256").update(canonical).digest("hex");
}

function token(entry: Entry): EntryToken {
  const { id, key, version, requestId, title, fingerprint } = entry;

  return { id, key, version, requestId, title, fingerprint };
}

function close(entry: PendingEntry): ClosedEntry {
  return { ...token(entry), state: "closed" };
}

function isLive(entry: PendingEntry, now: number) {
  return now < entry.expiresAt;
}

function replaceEntry(ledger: Ledger, next: Entry): Ledger {
  return { entries: ledger.entries.map((entry) => (entry.id === next.id ? next : entry)) };
}

/** What a stored attempt means now, after accounting for a crashed worker. */
function outcome(entry: DecidedEntry, now: number): Pick<DecidedEntry, "status" | "reply"> {
  const elapsed = now - entry.at;

  if (entry.status === "claimed" && elapsed > APPROVAL_ABANDONED_MS)
    return { status: "failed", reply: APPROVAL_NOT_STARTED_REPLY };
  if (entry.status === "executing" && elapsed > APPROVAL_EXECUTION_TIMEOUT_MS)
    return { status: "unknown", reply: APPROVAL_UNKNOWN_REPLY };

  return { status: entry.status, reply: entry.reply };
}

function toAttempt(entry: DecidedEntry, now: number): JevApprovalAttempt {
  const { status, reply } = outcome(entry, now);

  return {
    id: entry.id,
    idempotencyKey: entry.key,
    version: entry.version,
    title: entry.title,
    status,
    reply,
  };
}

export function emptyLedger(): Ledger {
  return { entries: [] };
}

/** Reclaim expired arguments on the next write, even if no new card was added.
 * Reads only project expiry and cannot cause a database write. */
export function dropExpiredInputs(ledger: Ledger, now: number): Ledger {
  if (!ledger.entries.some((entry) => entry.state === "pending" && !isLive(entry, now))) {
    return ledger;
  }

  return {
    entries: ledger.entries.map((entry) =>
      entry.state === "pending" && !isLive(entry, now) ? close(entry) : entry
    ),
  };
}

/**
 * Adds each proposal once. Adding the same proposal again changes nothing, even after it was
 * decided, expired or reset. Throws, adding nothing, when an ID is reused for other content.
 */
export function addProposals(
  ledger: Ledger,
  proposals: readonly Proposal[],
  version: number,
  now: number
): Ledger {
  const known = new Map(ledger.entries.map((entry) => [entry.id, entry.fingerprint]));
  const added: PendingEntry[] = [];

  for (const source of proposals) {
    // Match what storage will hold, and detach from the caller's object.
    const proposal = JSON.parse(JSON.stringify(source)) as Proposal;
    const print = fingerprint(proposal);
    const existing = known.get(proposal.id);

    if (existing === print) continue;
    if (existing !== undefined)
      throw new ApprovalLedgerError("Approval ID was reused for a different proposal");
    known.set(proposal.id, print);
    added.push({
      id: proposal.id,
      key: crypto.randomUUID(),
      version,
      requestId: proposal.requestId,
      title: proposal.title,
      fingerprint: print,
      state: "pending",
      expiresAt: now + APPROVAL_TTL_MS,
      proposal,
    });
  }

  const retained = dropExpiredInputs(ledger, now);
  return added.length ? { entries: [...retained.entries, ...added] } : retained;
}

/** The only client-safe view of the ledger. Fields are picked explicitly, never spread. */
export function projectLedger(
  ledger: Ledger,
  now: number,
  requestId?: string
): { approvals: JevApprovalCard[]; attempts: JevApprovalAttempt[] } {
  const approvals: JevApprovalCard[] = [];
  const attempts: JevApprovalAttempt[] = [];

  for (const entry of ledger.entries) {
    if (requestId !== undefined && entry.requestId !== requestId) continue;
    if (entry.state === "pending" && isLive(entry, now)) {
      const { title, detail, reason, estimatedUsd } = entry.proposal;

      approvals.push({
        id: entry.id,
        requestId: entry.requestId,
        idempotencyKey: entry.key,
        version: entry.version,
        title,
        detail,
        reason,
        estimatedUsd,
      });
    } else if (entry.state === "decided" && !entry.hidden) {
      attempts.push(toAttempt(entry, now));
    }
  }

  return { approvals, attempts };
}

/** Records the first valid decision. Execute only when `kind` is `claimed` and the save held. */
export function claimDecision(
  ledger: Ledger,
  decision: JevApprovalDecision,
  now: number
): ClaimResult {
  const conflict: ClaimResult = { ledger, kind: "conflict" };
  const entry = ledger.entries.find(({ id }) => id === decision.id);
  const noteHash = createHash("sha256").update((decision.note ?? "").trim()).digest("hex");

  if (!entry || entry.key !== decision.idempotencyKey || entry.version !== decision.version)
    return conflict;
  // Before the expiry check: a late retry of a recorded decision still gets its status.
  if (entry.state === "decided")
    return entry.approved === decision.approved &&
      entry.noteHash === noteHash &&
      entry.snapshotVersion === decision.snapshotVersion
      ? { ledger, kind: "replay", attempt: toAttempt(entry, now) }
      : conflict;
  if (entry.state === "closed" || !isLive(entry, now)) return conflict;

  // The proposal leaves the ledger here, so no later transition can execute it again.
  const decided: DecidedEntry = {
    ...token(entry),
    state: "decided",
    snapshotVersion: decision.snapshotVersion,
    approved: decision.approved,
    noteHash,
    status: decision.approved ? "claimed" : "declined",
    reply: decision.approved ? "" : APPROVAL_DECLINED_REPLY,
    at: now,
    hidden: false,
  };
  const recorded = { ledger: replaceEntry(ledger, decided), attempt: toAttempt(decided, now) };

  return decision.approved
    ? { ...recorded, kind: "claimed", proposal: entry.proposal }
    : { ...recorded, kind: "declined" };
}

/**
 * Moves an attempt claimed -> executing -> final, or claimed -> failed. Repeating a final status
 * changes nothing and keeps the first reply. Anything else throws, including a second
 * `executing`: a silent no-op there could let two workers run the action.
 */
export function transitionAttempt(
  ledger: Ledger,
  key: string,
  status: "executing" | "succeeded" | "failed" | "unknown",
  reply: string,
  now: number
): Ledger {
  const entry = ledger.entries.find((candidate) => candidate.key === key);

  if (entry?.state !== "decided") throw new ApprovalLedgerError("No recorded attempt for this key");
  const current = outcome(entry, now).status;

  if (status !== "executing" && status === current) return ledger;
  const allowed =
    current === "claimed"
      ? status === "failed" ||
        (status === "executing" && now - entry.at <= APPROVAL_START_WINDOW_MS)
      : current === "executing" && status !== "executing";

  if (!allowed) throw new ApprovalLedgerError(`Attempt cannot move from ${current} to ${status}`);

  return replaceEntry(ledger, { ...entry, status, reply, at: now });
}

/**
 * Withdraws open proposals and hides past attempts, keeping both so old tokens stay safe. A
 * claimed action that has not started is cancelled; one already executing can still settle.
 */
export function resetLedger(ledger: Ledger): Ledger {
  if (
    ledger.entries.every(
      (entry) => entry.state === "closed" || (entry.state === "decided" && entry.hidden)
    )
  )
    return ledger;

  return {
    entries: ledger.entries.map((entry): Entry => {
      if (entry.state === "pending") return close(entry);
      if (entry.state === "closed" || entry.hidden) return entry;

      return entry.status === "claimed"
        ? { ...entry, status: "failed", reply: APPROVAL_NOT_STARTED_REPLY, hidden: true }
        : { ...entry, hidden: true };
    }),
  };
}
