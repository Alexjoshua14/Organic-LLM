import "server-only";

import type { SpendStore } from "./guard";

import { redis } from "@/lib/redis/redis";

/**
 * Compare-and-set in one Redis script, so the check and the write are atomic across every
 * server instance. An empty expected value means "only if the key is absent".
 */
const CAS_SCRIPT = `local current = redis.call('GET', KEYS[1])
if ARGV[1] == '' then
  if current then return 0 end
elseif current ~= ARGV[1] then
  return 0
end
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
return 1`;

/** Values start with "sg1:", so Upstash returns them as raw strings rather than parsed JSON. */
export const redisSpendStore: SpendStore = {
  read: async (key) => {
    const value = await redis.get<string>(key);

    if (value !== null && typeof value !== "string") throw new Error("Invalid spend ledger value");

    return value;
  },
  cas: async (key, expected, next, ttlMs) =>
    (await redis.eval(CAS_SCRIPT, [key], [expected ?? "", next, String(ttlMs)])) === 1,
};
