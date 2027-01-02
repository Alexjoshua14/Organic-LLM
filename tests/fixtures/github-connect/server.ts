/**
 * The connect flow for real browsers: the production handlers, cookie options and card, over the
 * in-memory store and fake GitHub. Prints its port. Two synthetic people can sign in to Organic
 * in the same browser. Nothing here reaches GitHub or a database.
 *
 * Usage: bun --conditions react-server tests/fixtures/github-connect/server.ts <card.js> <app.css>
 */
import { createGithubAppHandlers } from "@/lib/api/github-app-handlers";
import { GITHUB_COOKIE_OPTIONS, githubCallbackUrl, settingsUrl } from "@/lib/github/app/runtime";
import { ALICE, BOB, fakeGithub, memoryStore, serviceDeps } from "@/tests/helpers/github-app-fakes";

const [script, sheet] = process.argv.slice(2);
const API = "/api/profile/connectors/github/";
const people = { alice: ALICE, bob: BOB } as Record<string, string>;
let gh = fakeGithub();
let store = memoryStore();

function reset() {
  gh = fakeGithub();
  store = memoryStore();
  gh.installations.set(11, { id: 11, login: "octo-dev", type: "User", repos: ["notes", "site"] });
  gh.installations.set(22, { id: 22, login: "acme-labs", type: "Organization", repos: ["app"] });
  gh.installations.set(33, { id: 33, login: "second-dev", type: "User", repos: ["diary"] });
  gh.users.set(7, {
    id: 7,
    login: "octo-dev",
    installations: [11, 22],
    canRead: ["octo-dev/notes", "octo-dev/site", "acme-labs/app"],
  });
  gh.users.set(8, { id: 8, login: "second-dev", installations: [33], canRead: ["second-dev/diary"] });
}
reset();

const page = (account: string, dark: boolean) => `<!doctype html>
<html class="${dark ? "dark" : ""}" lang="en"><head><meta charset="utf-8"><title>Settings</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/app.css"><style>
@font-face{font-family:Satoshi;font-weight:400;src:url(/Satoshi-Regular.woff2)}
@font-face{font-family:Satoshi;font-weight:500;src:url(/Satoshi-Medium.woff2)}
body{--font-satoshi:Satoshi}</style></head>
<body class="bg-background font-theme-satoshi text-foreground antialiased" data-account="${account}">
<div id="root"></div><script type="module" src="/card.js"></script></body></html>`;

const server = Bun.serve({
  hostname: "localhost",
  port: 0,
  async fetch(req) {
    const url = new URL(req.url);
    const jar = new Bun.CookieMap(req.headers.get("cookie") ?? "");
    const account = people[jar.get("person") ?? ""];
    const file = (path: string) => new Response(Bun.file(path));

    if (url.pathname === "/card.js") return file(script);
    if (url.pathname === "/app.css") return file(sheet);
    if (/^\/Satoshi-\w+\.woff2$/.test(url.pathname)) return file(`public/fonts${url.pathname}`);

    // Test controls, standing in for Organic's sign-in and GitHub's own pages.
    if (url.pathname === "/test/reset") return reset(), new Response("ok");
    if (url.pathname === "/test/code") return new Response(gh.code(Number(url.searchParams.get("user"))));
    if (url.pathname === "/test/fail-revoke") {
      // Every sign-in GitHub knows ends without Organic hearing about it.
      gh.endGrant(7);

      return new Response("ok");
    }
    if (url.pathname === "/test/state") {
      return Response.json({
        alice: (await store.listLinks(ALICE)).map((link) => [link.accountLogin, link.status]),
        bob: (await store.listLinks(BOB)).map((link) => [link.accountLogin, link.status]),
        live: { 7: gh.liveTokens(7), 8: gh.liveTokens(8) },
        calls: gh.calls.length,
      });
    }

    if (url.pathname.startsWith(API)) {
      const cookies: string[] = [];
      const set = (name: string, value: string, maxAge: number) =>
        cookies.push(new Bun.Cookie(name, value, { ...GITHUB_COOKIE_OPTIONS, maxAge }).serialize());
      const handlers = createGithubAppHandlers({
        actor: async () =>
          account ? { owner: account } : { error: Response.json({ ok: false }, { status: 401 }) },
        service: () => serviceDeps(gh, store),
        store,
        limit: async () => ({ success: true }),
        cookies: async () => ({
          get: (name) => jar.get(name) ?? undefined,
          set: (name, value, options) => set(name, value, options.maxAge),
          delete: (name) => set(name, "", 0),
        }),
        callbackUrl: githubCallbackUrl,
        settingsUrl,
      });
      const name = url.pathname.slice(API.length) as keyof typeof handlers;

      if (!(name in handlers)) return new Response("Not found", { status: 404 });
      const res = await handlers[name](req);
      const headers = new Headers(res.headers);

      // As in Next, the last write to a cookie wins.
      if (cookies.length) headers.append("set-cookie", cookies.at(-1)!);

      return new Response(res.body, { status: res.status, headers });
    }
    if (url.pathname === "/settings" && account) {
      return new Response(page(account, url.searchParams.has("dark")), {
        headers: { "content-type": "text/html" },
      });
    }

    return new Response("Not found", { status: 404 });
  },
});

// Not console.log: Playwright forces colour, which would wrap the number in escape codes.
process.stdout.write(`${server.port}\n`);
