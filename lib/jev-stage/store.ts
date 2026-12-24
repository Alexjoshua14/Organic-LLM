import "server-only";

import { createHash } from "node:crypto";

import { JEV_STAGE_TURN_DEADLINE_MS } from "./constants";
import { emptyJevStageBundle, type JevStageBundle, type JevStageSnapshot } from "./schema";
import {
  addProposals,
  dropExpiredInputs,
  emptyLedger,
  projectLedger,
  resetLedger,
  type Ledger,
  type Proposal,
} from "./approval-ledger";

import {
  decryptFromStorage,
  encryptForStorage,
  isEncryptedPayload,
} from "@/lib/crypto/message-encryption";
import { redis } from "@/lib/redis/redis";
import { compareAndSaveStageHead, getStageHead } from "@/data/supabase/jev-stage-head";

/**
 * Own Redis namespace for the Jev Stage prototype. Real Stage keys stay untouched.
 * Promotion later would point Stage at this shape or merge namespaces explicitly.
 */
export function jevStageKeys(ownerId: string) {
  const hash = createHash("sha256").update(ownerId).digest("hex");
  const prefix = `{jev-stage:${hash}}`;

  return {
    prefix,
    active: `${prefix}:active`,
    head: `${prefix}:head`,
    requests: `${prefix}:requests`,
    turnLease: `${prefix}:turn-lease`,
    designLease: `${prefix}:design-lease`,
  };
}

// Non-expiring, encrypted and owner-scoped. The head is the sole authority for
// both the reply and its approvals. Never return a StoredHead to a client.
type StoredHead = {
  format: 2;
  version: number;
  bundle: JevStageBundle;
  ledger: Ledger;
  completed: Record<string, string>;
};

export class StaleJevHead extends Error {}

function decode(ownerId: string, value: string): StoredHead {
  if (!isEncryptedPayload(value)) throw new Error("Invalid jev-stage envelope");
  const plaintext = decryptFromStorage(value, {
    userId: ownerId,
    threadId: "jev-stage:head",
    fieldName: "jev-stage.bundle",
  });

  const saved = JSON.parse(plaintext);

  if (saved.format === 2) return saved;
  if (saved.format !== undefined || !saved.stage) throw new Error("Unsupported Jev Stage head");
  // Drain legacy 15-minute cards before deploying. Never import old executable arguments.
  return { format: 2, version: 0, bundle: saved, ledger: emptyLedger(), completed: {} };
}

function encode(ownerId: string, bundle: StoredHead) {
  return encryptForStorage(JSON.stringify(bundle), {
    userId: ownerId,
    threadId: "jev-stage:head",
    fieldName: "jev-stage.bundle",
  });
}

async function readHead(ownerId: string): Promise<StoredHead> {
  const row = await getStageHead(ownerId);
  if (row) {
    const decoded = decode(ownerId, row.ciphertext);
    if (decoded.version !== row.version) throw new Error("Invalid Jev Stage version");
    return decoded;
  }
  const raw = (await redis.get<string>(jevStageKeys(ownerId).head)) ?? "";

  return raw
    ? decode(ownerId, raw)
    : {
        format: 2,
        version: 0,
        bundle: emptyJevStageBundle(),
        ledger: emptyLedger(),
        completed: {},
      };
}

async function commit(ownerId: string, next: StoredHead) {
  if (!(await compareAndSaveStageHead(ownerId, next.version - 1, encode(ownerId, next)))) {
    throw new StaleJevHead("Stage changed before the save");
  }
}

function snapshot({ bundle, ledger, version }: StoredHead): JevStageSnapshot {
  const observedAt = Date.now();

  return { ...bundle, version, observedAt, ...projectLedger(ledger, observedAt) };
}

export async function readJevSnapshot(ownerId: string) {
  return snapshot(await readHead(ownerId));
}

export async function readJevStage(ownerId: string) {
  return (await readHead(ownerId)).bundle;
}

export async function readJevTurnBase(ownerId: string) {
  const { bundle, version } = await readHead(ownerId);
  return { bundle, version };
}

export async function savedJevRequest(ownerId: string, requestId: string) {
  const { completed } = await readHead(ownerId);
  if (Object.hasOwn(completed, requestId)) return completed[requestId];
  // Old IDs have no payload fingerprint. A retry must never start a new turn for one.
  return redis.hget<string>(jevStageKeys(ownerId).requests, requestId);
}

export async function finishJevStageRequest(
  ownerId: string,
  requestId: string,
  lease: string,
  admittedUntil: number,
  bundle: JevStageBundle,
  proposals: Proposal[],
  fingerprint: string,
  expectedVersion: number
) {
  const { active, turnLease } = jevStageKeys(ownerId);
  const current = await readHead(ownerId);
  if (current.version !== expectedVersion || Object.hasOwn(current.completed, requestId)) {
    throw new StaleJevHead("Stage changed before turn completion");
  }
  const version = current.version + 1;
  const next: StoredHead = {
    format: 2,
    version,
    bundle,
    completed: { ...current.completed, [requestId]: fingerprint },
    ledger: addProposals(current.ledger, proposals, version, Date.now()),
  };
  const saved = await redis.eval<unknown[], number>(
    `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
     if tonumber(redis.call('ZSCORE', KEYS[2], ARGV[2])) ~= tonumber(ARGV[3]) then return 0 end
     return 1`,
    [turnLease, active],
    [lease, requestId, admittedUntil]
  );
  if (!saved || Date.now() >= admittedUntil) throw new Error("Jev Stage save lease expired");
  await commit(ownerId, next);
  return snapshot(next);
}

export async function activeJevStageRequests(ownerId: string) {
  return redis.zrange<string[]>(jevStageKeys(ownerId).active, Date.now(), "+inf", {
    byScore: true,
  });
}

/** `beginJevStageRequest` result: this request ID is already running. */
export const JEV_STAGE_REQUEST_RUNNING = -1;
/** `beginJevStageRequest` result: four requests are already running. */
export const JEV_STAGE_REQUEST_FULL = -2;

/**
 * Called inside the short state lease so reset and admissions cannot race. Returns the
 * admission's expiry, `JEV_STAGE_REQUEST_RUNNING`, `JEV_STAGE_REQUEST_FULL`, or 0 when the
 * lease was lost.
 */
export async function beginJevStageRequest(ownerId: string, requestId: string, lease: string) {
  const { active, turnLease } = jevStageKeys(ownerId);
  const now = Date.now();

  return redis.eval<unknown[], number>(
    `if redis.call('GET', KEYS[2]) ~= ARGV[5] then return 0 end
     redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
     if redis.call('ZSCORE', KEYS[1], ARGV[3]) then return ${JEV_STAGE_REQUEST_RUNNING} end
     if redis.call('ZCARD', KEYS[1]) >= 4 then return ${JEV_STAGE_REQUEST_FULL} end
     redis.call('ZADD', KEYS[1], ARGV[2], ARGV[3])
     redis.call('PEXPIRE', KEYS[1], ARGV[4])
     return tonumber(ARGV[2])`,
    [active, turnLease],
    [now, now + ACTIVE_REQUEST_TTL_MS, requestId, ACTIVE_REQUEST_TTL_MS, lease]
  );
}

export async function endJevStageRequest(
  ownerId: string,
  requestId: string,
  admittedUntil: number
) {
  await redis.eval(
    `if tonumber(redis.call('ZSCORE', KEYS[1], ARGV[1])) == tonumber(ARGV[2])
       then return redis.call('ZREM', KEYS[1], ARGV[1]) end
     return 0`,
    [jevStageKeys(ownerId).active],
    [requestId, admittedUntil]
  );
}

type JevLeaseScope = "turn" | "design";

const ACTIVE_REQUEST_TTL_MS = JEV_STAGE_TURN_DEADLINE_MS + 30_000;
const STATE_LEASE_MS = 10_000;
const DESIGN_LEASE_MS = 290_000;

function leaseKey(ownerId: string, scope: JevLeaseScope) {
  const pair = jevStageKeys(ownerId);

  return scope === "design" ? pair.designLease : pair.turnLease;
}

export async function acquireJevStageLease(
  ownerId: string,
  scope: JevLeaseScope = "turn"
): Promise<string | null> {
  const token = crypto.randomUUID();
  const ok = await redis.set(leaseKey(ownerId, scope), token, {
    nx: true,
    px: scope === "design" ? DESIGN_LEASE_MS : STATE_LEASE_MS,
  });

  return ok === "OK" ? token : null;
}

export async function releaseJevStageLease(
  ownerId: string,
  token: string,
  scope: JevLeaseScope = "turn"
) {
  await redis.eval(
    "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0",
    [leaseKey(ownerId, scope)],
    [token]
  );
}

export async function waitForJevStageLease(ownerId: string, signal: AbortSignal) {
  for (;;) {
    signal.throwIfAborted();
    const lease = await acquireJevStageLease(ownerId);

    if (lease) return lease;
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
  }
}

/** No side effects inside update. The token fence rejects a worker whose lease expired. */
export async function updateJevHead<T>(
  ownerId: string,
  update: (
    head: StoredHead
  ) => Promise<{ next: StoredHead; result: T }> | { next: StoredHead; result: T },
  signal?: AbortSignal
) {
  for (;;) {
    signal?.throwIfAborted();
    const lease = await acquireJevStageLease(ownerId);

    if (lease) {
      try {
        const current = await readHead(ownerId);
        const { next, result } = await update(current);
        const savedHead =
          next === current
            ? current
            : {
                ...next,
                ledger: dropExpiredInputs(next.ledger, Date.now()),
                version: current.version + 1,
              };

        if (next !== current) {
          if ((await redis.get(jevStageKeys(ownerId).turnLease)) !== lease)
            throw new Error("Jev Stage save lease expired");
          await commit(ownerId, savedHead);
        }

        return { snapshot: snapshot(savedHead), result };
      } finally {
        await releaseJevStageLease(ownerId, lease);
      }
    }
    if (!signal) return null;
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
  }
}

/** Background edits keep the private ledger intact. Reset and invalidation commit together. */
export async function mutateJevStage(
  ownerId: string,
  update: (bundle: JevStageBundle) => JevStageBundle | Promise<JevStageBundle>,
  signal?: AbortSignal,
  reset = false
): Promise<JevStageSnapshot | null> {
  const saved = await updateJevHead(
    ownerId,
    async (head) => {
      const bundle = await update(head.bundle);
      const ledger = reset ? resetLedger(head.ledger) : head.ledger;
      return {
        next: bundle === head.bundle && !reset ? head : { ...head, bundle, ledger },
        result: null,
      };
    },
    signal
  );

  return saved?.snapshot ?? null;
}
