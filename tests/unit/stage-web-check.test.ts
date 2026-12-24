import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import * as dns from "node:dns/promises";

mock.module("server-only", () => ({}));

const PUBLIC = "93.184.216.34";
const records = new Map<string, string[]>();

mock.module("node:dns/promises", () => ({
  ...dns,
  lookup: async (host: string) => {
    const found = records.get(host) ?? [PUBLIC];

    if (!found.length) throw new Error("ENOTFOUND");

    return found.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  },
}));

import { checkStageWeb } from "@/lib/stage/web-check";

const realFetch = globalThis.fetch;
let requests: { url: string; init?: RequestInit }[];
let answer: (url: string) => Response;
let n = 0;

/** A fresh host per call: answers are cached by URL. */
const host = () => `site-${++n}.example.com`;
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
const embeddable = async (url: string) => (await checkStageWeb(url, "organic.test")).embeddable;

beforeEach(() => {
  records.clear();
  requests = [];
  answer = () => new Response("<title>Page</title>");
  globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(input), init });

    return answer(String(input));
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("Framing check: headers", () => {
  const cases: [string, Record<string, string>, boolean][] = [
    ["no policy", {}, true],
    ["X-Frame-Options: DENY", { "x-frame-options": "DENY" }, false],
    ["X-Frame-Options: SAMEORIGIN", { "x-frame-options": "SAMEORIGIN" }, false],
    ["frame-ancestors 'none'", { "content-security-policy": "frame-ancestors 'none'" }, false],
    ["frame-ancestors 'self'", { "content-security-policy": "frame-ancestors 'self'" }, false],
    [
      "frame-ancestors naming another site",
      { "content-security-policy": "default-src *; frame-ancestors https://partner.example" },
      false,
    ],
    ["frame-ancestors *", { "content-security-policy": "frame-ancestors *" }, true],
    ["an unrelated policy", { "content-security-policy": "default-src 'self'" }, true],
  ];

  for (const [name, headers, allowed] of cases)
    test(`${name}: ${allowed ? "allowed" : "refused"}`, async () => {
      answer = () => new Response("", { headers });
      expect(await embeddable(`https://${host()}/`)).toBe(allowed);
    });

  test("an error page is not embeddable", async () => {
    answer = () => new Response("", { status: 403 });
    expect(await embeddable(`https://${host()}/`)).toBe(false);
  });
});

describe("Framing check: destinations", () => {
  for (const url of [
    "http://example.com/",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "https://user:pass@example.com/",
    "https://localhost/",
    "https://127.0.0.1/",
    "https://2130706433/",
    "https://10.0.0.5/",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::1]/",
    "https://[fd00::1]/",
    "https://metadata.google.internal/",
    "https://printer.local/",
    "https://organic.test/settings",
  ])
    test(`${url} is refused without a request`, async () => {
      expect(await embeddable(url)).toBe(false);
      expect(requests).toEqual([]);
    });

  for (const address of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"])
    test(`a public name resolving to ${address} is refused without a request`, async () => {
      const name = host();

      records.set(name, [PUBLIC, address]);
      expect(await embeddable(`https://${name}/`)).toBe(false);
      expect(requests).toEqual([]);
    });

  test("a name that doesn't resolve is refused", async () => {
    const name = host();

    records.set(name, []);
    expect(await embeddable(`https://${name}/`)).toBe(false);
  });
});

describe("Framing check: redirects", () => {
  for (const target of ["https://127.0.0.1/", "http://example.com/", "https://organic.test/", "https://rebound.example.net/"])
    test(`a redirect to ${target} is not followed`, async () => {
      records.set("rebound.example.net", ["192.168.0.10"]);
      const start = `https://${host()}/`;

      answer = () => redirect(target);
      expect(await embeddable(start)).toBe(false);
      expect(requests.map(({ url }) => url)).toEqual([start]);
      expect(requests[0]!.init?.redirect).toBe("manual");
    });

  test("the final page's policy decides, and a loop ends", async () => {
    const start = `https://${host()}/`;

    answer = (url) =>
      url === start ? redirect("/final") : new Response("", { headers: { "x-frame-options": "DENY" } });
    expect(await embeddable(start)).toBe(false);
    expect(requests).toHaveLength(2);

    requests = [];
    answer = () => redirect("/again");
    expect(await embeddable(`https://${host()}/`)).toBe(false);
    expect(requests).toHaveLength(4);
  });
});
