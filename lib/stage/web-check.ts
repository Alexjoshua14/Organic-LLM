import "server-only";

import type { LookupAddress } from "node:dns";
import type { IncomingMessage } from "node:http";

import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

import { isEmbeddableStageUrl } from "./web-url";

export type StageWebCheck = { embeddable: boolean; host: string; title: string | null };

const TIMEOUT_MS = 4_000;
const MAX_REDIRECTS = 3;
const MAX_BODY_BYTES = 32_768;
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 200;
const cache = new Map<string, { at: number; result: StageWebCheck }>();

const NOT_PUBLIC = new BlockList();

for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  NOT_PUBLIC.addSubnet(network, prefix, "ipv4");

// IPv6 is the other way round: only global unicast is public, less the parts of it that are
// documentation or that carry an IPv4 address inside (Teredo, 6to4).
const GLOBAL_V6 = new BlockList();

GLOBAL_V6.addSubnet("2000::", 3, "ipv6");
for (const [network, prefix] of [
  ["2001::", 32],
  ["2001:db8::", 32],
  ["2002::", 16],
] as const)
  NOT_PUBLIC.addSubnet(network, prefix, "ipv6");

function privateAddress(address: string): boolean {
  if (isIP(address) === 6)
    return !GLOBAL_V6.check(address, "ipv6") || NOT_PUBLIC.check(address, "ipv6");

  return isIP(address) !== 4 || NOT_PUBLIC.check(address, "ipv4");
}

/** `organic.test.` is the same host as `organic.test`. */
function sameHost(a: string, b: string | null): boolean {
  return b !== null && a.replace(/\.$/, "") === b.replace(/\.$/, "");
}

export type StageWebNetwork = {
  lookup: (hostname: string) => Promise<LookupAddress[]>;
  get: (url: string, addresses: LookupAddress[], signal: AbortSignal) => Promise<IncomingMessage>;
};

/** Node also asks for a single address, which its types leave out. */
type OneAddress = (error: null, address: string, family: number) => void;

/** Exported for tests. */
export const network: StageWebNetwork = {
  lookup: (hostname) => lookup(hostname, { all: true }),
  // Connects only to the addresses given. Asking DNS again here (as `fetch` would) could return a
  // different, private one. The certificate is still checked against the hostname, and
  // `agent: false` keeps connections and TLS sessions from outliving the request.
  get: (url, addresses, signal) =>
    new Promise((resolve, reject) => {
      request(url, {
        agent: false,
        signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; StageEmbedCheck)",
          Accept: "text/html,*/*",
          "Accept-Encoding": "identity",
        },
        lookup: (_hostname, options: { all?: boolean }, done) => {
          if (options.all) done(null, addresses);
          else (done as unknown as OneAddress)(null, addresses[0]!.address, addresses[0]!.family);
        },
      })
        .on("response", resolve)
        .on("error", reject)
        // Some replies (101) close without either; this does nothing once there is a response.
        .on("close", () => reject(new Error("Closed without a response")))
        .end();
    }),
};

/** The public addresses `url` may be requested from, or null when it may not be. */
async function vetted(
  url: string,
  ownHost: string | null,
  resolve: StageWebNetwork["lookup"]
): Promise<LookupAddress[] | null> {
  if (!isEmbeddableStageUrl(url)) return null;
  const { hostname, port } = new URL(url);

  // The standard port only, so a link can't aim this server at other services.
  if (port || sameHost(hostname, ownHost)) return null;
  const addresses = await resolve(hostname);

  return addresses.length && !addresses.some(({ address }) => privateAddress(address))
    ? addresses
    : null;
}

/** True when the page's own headers allow a third-party frame. Their policy, not ours, decides. */
function framingAllowed(headers: IncomingMessage["headers"]): boolean {
  const xfo = String(headers["x-frame-options"] ?? "").toLowerCase();

  if (xfo && (xfo.includes("deny") || xfo.includes("sameorigin") || xfo.includes("allow-from")))
    return false;

  // Repeated headers arrive joined by commas, and a browser enforces every policy.
  return String(headers["content-security-policy"] ?? "")
    .split(",")
    .every((policy) => {
      const ancestors = /frame-ancestors([^;]*)/i.exec(policy);

      return !ancestors || /(^|\s)(\*|https:)(\s|$)/.test(ancestors[1]);
    });
}

async function readTitle(response: IncomingMessage): Promise<string | null> {
  let html = "";
  let bytes = 0;
  const decoder = new TextDecoder();

  for await (const chunk of response as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    html += decoder.decode(chunk, { stream: true });
    if (bytes >= MAX_BODY_BYTES || /<\/title>/i.test(html)) break;
  }
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);

  return match ? match[1].replace(/\s+/g, " ").trim().slice(0, 120) || null : null;
}

/** Never throws. Anything unreachable or unsafe counts as not embeddable. */
export async function checkStageWeb(
  url: string,
  ownHost: string | null,
  { lookup: resolve, get }: StageWebNetwork = network
): Promise<StageWebCheck> {
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return "";
    }
  })();
  const refused: StageWebCheck = { embeddable: false, host, title: null };
  const cached = cache.get(url);

  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.result;

  let current = url;
  let result = refused;

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      // Each hop is vetted, so a redirect can't carry the request into a private network.
      const addresses = await vetted(current, ownHost, resolve);

      if (!addresses) break;
      const response = await get(current, addresses, AbortSignal.timeout(TIMEOUT_MS));
      const status = response.statusCode ?? 0;
      const { location } = response.headers;

      if (status >= 300 && status < 400 && location) {
        response.destroy();
        current = new URL(location, current).toString();
        continue;
      }
      result = {
        embeddable: status >= 200 && status < 300 && framingAllowed(response.headers),
        host,
        title: await readTitle(response),
      };
      break;
    }
  } catch {
    result = refused;
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(url, { at: Date.now(), result });

  return result;
}
