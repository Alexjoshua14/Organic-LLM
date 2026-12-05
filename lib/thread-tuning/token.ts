import "server-only";

import type { ThreadTuningKind } from "./types";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import {
  INTENT_SUMMARY_MAX_CHARS,
  INTENT_WHY_MAX_CHARS,
  PERSONA_TEXT_MAX_CHARS,
  THREAD_TUNING_TOKEN_MAX_CHARS,
} from "./types";

/**
 * Signed thread-tuning tokens. v1 keeps a thread's intent and persona in the browser, so the
 * server signs what its own intake pipeline produced and trusts only what it signed: the client
 * can carry a token, not edit one. A token is bound to one owner and one thread.
 *
 * Format: `tt1.<base64url payload>.<base64url HMAC-SHA256>`, with the MAC over a domain-separated
 * string so no other feature's signature can validate here.
 */

const PREFIX = "tt1";
const DOMAIN = "organic-llm:thread-tuning:v1";

/** Long enough for a working thread; re-tuning issues a fresh token. */
export const THREAD_TUNING_TOKEN_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

export const IntentTokenDataSchema = z.object({
  label: z.string().min(1).max(80),
  summary: z.string().max(INTENT_SUMMARY_MAX_CHARS),
  modelId: z.string().min(1).max(120),
  why: z.string().max(INTENT_WHY_MAX_CHARS),
});
export type IntentTokenData = z.infer<typeof IntentTokenDataSchema>;

export const PersonaTokenDataSchema = z.object({
  text: z.string().min(1).max(PERSONA_TEXT_MAX_CHARS),
  rev: z.number().int().min(1).max(10_000),
});
export type PersonaTokenData = z.infer<typeof PersonaTokenDataSchema>;

type DataFor<K extends ThreadTuningKind> = K extends "intent" ? IntentTokenData : PersonaTokenData;

const PayloadSchema = z.object({
  k: z.enum(["intent", "persona"]),
  tid: z.string().min(1).max(64),
  sub: z.string().length(24),
  iat: z.number().int().positive(),
  d: z.unknown(),
});

function signingSecret(): string | null {
  return (
    process.env.THREAD_TUNING_SIGNING_SECRET?.trim() || process.env.CLERK_SECRET_KEY?.trim() || null
  );
}

/** Opaque owner binding: a hash, so the token never carries the profile id itself. */
export function threadTuningSubject(ownerId: string): string {
  return createHash("sha256").update(`${DOMAIN}:owner:${ownerId}`).digest("base64url").slice(0, 24);
}

function mac(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`${DOMAIN}:${payload}`).digest("base64url");
}

export function signThreadTuningToken<K extends ThreadTuningKind>(params: {
  kind: K;
  threadId: string;
  ownerId: string;
  data: DataFor<K>;
  now?: number;
}): string | null {
  const secret = signingSecret();

  if (!secret) return null;
  const payload = Buffer.from(
    JSON.stringify({
      k: params.kind,
      tid: params.threadId,
      sub: threadTuningSubject(params.ownerId),
      iat: params.now ?? Date.now(),
      d: params.data,
    })
  ).toString("base64url");
  const token = `${PREFIX}.${payload}.${mac(payload, secret)}`;

  return token.length <= THREAD_TUNING_TOKEN_MAX_CHARS ? token : null;
}

export function verifyThreadTuningToken<K extends ThreadTuningKind>(params: {
  token: string | undefined | null;
  kind: K;
  threadId: string;
  ownerId: string;
  now?: number;
}): DataFor<K> | null {
  const { token } = params;
  const secret = signingSecret();

  if (!token || !secret || token.length > THREAD_TUNING_TOKEN_MAX_CHARS) return null;
  const [prefix, payload, signature, ...rest] = token.split(".");

  if (prefix !== PREFIX || !payload || !signature || rest.length > 0) return null;
  const expected = Uint8Array.from(Buffer.from(mac(payload, secret)));
  const actual = Uint8Array.from(Buffer.from(signature));

  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  let decoded: unknown;

  try {
    decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const parsed = PayloadSchema.safeParse(decoded);

  if (!parsed.success) return null;
  const { k, tid, sub, iat, d } = parsed.data;
  const now = params.now ?? Date.now();

  if (k !== params.kind || tid !== params.threadId) return null;
  if (sub !== threadTuningSubject(params.ownerId)) return null;
  if (iat > now + 60_000 || now - iat > THREAD_TUNING_TOKEN_MAX_AGE_MS) return null;

  const data =
    params.kind === "intent"
      ? IntentTokenDataSchema.safeParse(d)
      : PersonaTokenDataSchema.safeParse(d);

  return data.success ? (data.data as DataFor<K>) : null;
}
