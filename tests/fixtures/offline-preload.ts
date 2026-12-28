import { mock } from "bun:test";

// Preload for external-content-sources-order.test.ts. Every host resolves to loopback, which the
// real fetch code refuses, so a bypassed mock fails the test without any DNS lookup or request.
const lookup = async () => [{ address: "127.0.0.1", family: 4 }];

mock.module("node:dns/promises", () => ({ lookup, default: { lookup } }));
globalThis.fetch = (async () => {
  throw new Error("Network access is blocked in this run");
}) as unknown as typeof fetch;
