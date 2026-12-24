import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createServer, type AddressInfo } from "node:net";
import { Readable } from "node:stream";

import type { StageWebNetwork } from "@/lib/stage/web-check";

mock.module("server-only", () => ({}));

const { checkStageWeb, network: realNetwork } = await import("@/lib/stage/web-check");

const PUBLIC = "93.184.216.34";
const records = new Map<string, string[]>();
let lookups: string[];
let requests: { url: string; addresses: string[] }[];
let answer: (url: string) => Response;
let n = 0;

const network: StageWebNetwork = {
  lookup: async (host) => {
    lookups.push(host);
    const found = records.get(host) ?? [PUBLIC];

    if (!found.length) throw new Error("ENOTFOUND");

    return found.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  },
  get: async (url, addresses) => {
    requests.push({ url, addresses: addresses.map(({ address }) => address) });
    const response = answer(url);

    return Object.assign(Readable.from([Buffer.from(await response.text())]), {
      statusCode: response.status,
      headers: Object.fromEntries(response.headers),
    }) as unknown as Awaited<ReturnType<StageWebNetwork["get"]>>;
  },
};

/** A fresh host per call: answers are cached by URL. */
const host = () => `site-${++n}.example.com`;
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
const check = (url: string) => checkStageWeb(url, "organic.test", network);
const embeddable = async (url: string) => (await check(url)).embeddable;

beforeEach(() => {
  records.clear();
  requests = [];
  answer = () => new Response("<title>Page</title>");
  lookups = [];
});

describe("Framing check: headers", () => {
  test("reads the title", async () => {
    expect(await check(`https://${host()}/`)).toMatchObject({ embeddable: true, title: "Page" });
  });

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
    [
      "a refusal followed by another policy that names https:",
      { "content-security-policy": "frame-ancestors 'self', default-src https:" },
      false,
    ],
    [
      "a second policy that refuses",
      { "content-security-policy": "frame-ancestors *; img-src *, frame-ancestors 'none'" },
      false,
    ],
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
    "https://organic.test./settings",
    "https://example.com:8443/",
  ])
    test(`${url} is refused without a request`, async () => {
      expect(await embeddable(url)).toBe(false);
      expect(requests).toEqual([]);
    });

  for (const address of [
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:10.0.0.1",
    "febf::1",
    "fec0::1",
    "ff02::1",
    "::",
    "64:ff9b::a00:1",
    "2002:a00:1::",
    "2001::1",
    "2001:db8::1",
    "192.0.0.1",
    "198.18.0.1",
    "203.0.113.9",
    "255.255.255.255",
  ])
    test(`a public name resolving to ${address} is refused without a request`, async () => {
      const name = host();

      records.set(name, [PUBLIC, address]);
      expect(await embeddable(`https://${name}/`)).toBe(false);
      expect(requests).toEqual([]);
    });

  test("ordinary public IPv4 and IPv6 addresses are still checked", async () => {
    const name = host();

    records.set(name, [PUBLIC, "2606:4700::6810:84e5", "2a00:1450:4001:81b::200e"]);
    expect(await embeddable(`https://${name}/`)).toBe(true);
  });

  test("connects only to the addresses it vetted, looked up once per hop", async () => {
    const [first, second] = [host(), host()];

    records.set(first, ["93.184.216.34"]);
    records.set(second, ["151.101.1.69"]);
    answer = (url) => {
      // Both names turn private as soon as they have been checked.
      records.set(first, ["127.0.0.1"]);
      if (!url.includes(first)) records.set(second, ["10.0.0.1"]);

      return url.includes(first) ? redirect(`https://${second}/`) : new Response("");
    };
    expect(await embeddable(`https://${first}/`)).toBe(true);
    expect(lookups).toEqual([first, second]);
    expect(requests.map(({ addresses }) => addresses)).toEqual([
      ["93.184.216.34"],
      ["151.101.1.69"],
    ]);
  });

  test("a redirect back to a name that has turned private is refused", async () => {
    const name = host();

    answer = () => {
      records.set(name, ["127.0.0.1"]);

      return redirect(`https://${name}/again`);
    };
    expect(await embeddable(`https://${name}/`)).toBe(false);
    expect(requests).toHaveLength(1);
  });

  test("a failed connection is only a refusal", async () => {
    answer = () => {
      throw new TypeError("fetch failed");
    };
    expect(await check(`https://${host()}/`)).toMatchObject({
      embeddable: false,
      title: null,
    });
  });

  test("a name that doesn't resolve is refused", async () => {
    const name = host();

    records.set(name, []);
    expect(await embeddable(`https://${name}/`)).toBe(false);
  });
});

describe("Framing check: redirects", () => {
  for (const target of [
    "https://127.0.0.1/",
    "http://example.com/",
    "https://organic.test/",
    "https://organic.test./",
    "https://example.com:22/",
    "https://rebound.example.net/",
  ])
    test(`a redirect to ${target} is not followed`, async () => {
      records.set("rebound.example.net", ["192.168.0.10"]);
      const start = `https://${host()}/`;

      answer = () => redirect(target);
      expect(await embeddable(start)).toBe(false);
      expect(requests.map(({ url }) => url)).toEqual([start]);
    });

  test("the final page's policy decides, and a loop ends", async () => {
    const start = `https://${host()}/`;

    answer = (url) =>
      url === start
        ? redirect("/final")
        : new Response("", { headers: { "x-frame-options": "DENY" } });
    expect(await embeddable(start)).toBe(false);
    expect(requests).toHaveLength(2);

    requests = [];
    answer = () => redirect("/again");
    expect(await embeddable(`https://${host()}/`)).toBe(false);
    expect(requests).toHaveLength(4);
  });
});

test("the real request goes to the address given, for a name DNS doesn't know", async () => {
  let connections = 0;
  const server = createServer((socket) => {
    connections++;
    socket.destroy();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  try {
    await expect(
      realNetwork.get(
        `https://pinned.invalid:${port}/`,
        [{ address: "127.0.0.1", family: 4 }],
        AbortSignal.timeout(3_000)
      )
    ).rejects.toThrow();
    expect(connections).toBe(1);
  } finally {
    server.close();
  }
});
