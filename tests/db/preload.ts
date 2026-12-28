/** For tests/db only: the real store and service, talking to the PostgREST the script started. */
import { mock } from "bun:test";

mock.module("server-only", () => ({}));

const base = process.env.NEXT_PUBLIC_SUPABASE_URL;

// Never a real project: the script always points at its own container on this machine.
if (!base?.startsWith("http://127.0.0.1:")) {
  throw new Error("Run these through scripts/test-github-connections-db.sh");
}

// Supabase serves PostgREST under /rest/v1; here it is served bare.
const realFetch = globalThis.fetch;

globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  const prefix = `${base}/rest/v1`;

  return url.startsWith(prefix)
    ? realFetch(base + url.slice(prefix.length), init)
    : realFetch(input, init);
}) as typeof fetch;
