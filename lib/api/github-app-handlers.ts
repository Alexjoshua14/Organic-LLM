import "server-only";

import type { GithubAppServiceDeps } from "@/lib/github/app/service";
import type { GithubConnectionStore } from "@/lib/github/app/types";

import { GithubAppError } from "@/lib/github/app/api";
import { githubInstallUrl } from "@/lib/github/app/config";
import {
  createGithubConnectState,
  GITHUB_CONNECT_COOKIE,
  GITHUB_CONNECT_TTL_SECONDS,
  githubAuthorizeUrl,
  openGithubConnectState,
  sealGithubConnectState,
  type GithubConnectState,
} from "@/lib/github/app/connect-state";
import {
  assertNoGithubSecrets,
  completeGithubAuthorization,
  disconnectGithub,
  githubConnectionStatus,
  markGithubOrgRequest,
} from "@/lib/github/app/service";

export type GithubCookieJar = {
  get(name: string): string | undefined;
  set(name: string, value: string, options: { maxAge: number }): void;
  delete(name: string): void;
};

export type GithubRouteDeps = {
  /** The signed-in Organic profile, or a ready error response. */
  actor: () => Promise<{ owner: string } | { error: Response }>;
  service: () => GithubAppServiceDeps | null;
  store: GithubConnectionStore;
  limit: (owner: string) => Promise<{ success: boolean }>;
  cookies: () => Promise<GithubCookieJar>;
  callbackUrl: (req: Request) => string;
  settingsUrl: (result: string) => string;
  now?: () => number;
};

const noStore = { "Cache-Control": "private, no-store", Vary: "Cookie" };

function redirect(url: URL | string): Response {
  return new Response(null, { status: 303, headers: { Location: String(url), ...noStore } });
}

function sameOrigin(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");

  if (site && site !== "same-origin") return false;
  const origin = req.headers.get("origin");

  if (!origin) return false;
  const url = new URL(req.url);
  const host =
    req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    req.headers.get("host") ||
    url.host;

  return (
    origin === "https://" + host ||
    (url.protocol === "http:" && /^localhost(?::\d+)?$/.test(host) && origin === "http://" + host)
  );
}

export function createGithubAppHandlers(deps: GithubRouteDeps) {
  const now = () => (deps.now ?? Date.now)();

  async function startStage(
    req: Request,
    owner: string,
    service: GithubAppServiceDeps,
    stage: GithubConnectState["stage"],
    explicit: boolean
  ): Promise<Response> {
    const state = createGithubConnectState(owner, stage, deps.callbackUrl(req), now(), explicit);
    const jar = await deps.cookies();

    jar.set(GITHUB_CONNECT_COOKIE, sealGithubConnectState(state), {
      maxAge: GITHUB_CONNECT_TTL_SECONDS,
    });

    return redirect(
      stage === "install"
        ? githubInstallUrl(service.config.slug, state.state)
        : githubAuthorizeUrl(service.config.clientId, state)
    );
  }

  /**
   * GET …/connect — "Connect GitHub" and "Reconnect" sign in with the App's user OAuth, which
   * returns at once when Organic is still authorized. `?intent=add-org` opens GitHub's install
   * screen instead, where the user picks an organization and its repos.
   */
  async function connect(req: Request): Promise<Response> {
    const who = await deps.actor();

    if ("error" in who) return who.error;
    const service = deps.service();

    if (!service) return redirect(deps.settingsUrl("unconfigured"));
    if (!(await deps.limit(who.owner)).success) {
      return redirect(deps.settingsUrl("rate-limited"));
    }
    const intent = new URL(req.url).searchParams.get("intent");

    try {
      return await startStage(
        req,
        who.owner,
        service,
        intent === "add-org" ? "install" : "authorize",
        true
      );
    } catch {
      return redirect(deps.settingsUrl("error"));
    }
  }

  /**
   * GET …/callback — both the OAuth callback and the App's Setup URL.
   * - `code`: finish sign-in, link every installation in /user/installations, and open the
   *   install screen only when there are none.
   * - `setup_action=request`: an organization owner must approve; mark it waiting.
   * - Any other setup return (install, update, with or without state): its installation_id is
   *   never trusted. It restarts sign-in, and the installation is linked only if GitHub lists it
   *   for this user.
   */
  async function callback(req: Request): Promise<Response> {
    const who = await deps.actor();

    if ("error" in who) return who.error;
    const service = deps.service();

    if (!service) return redirect(deps.settingsUrl("unconfigured"));
    const params = new URL(req.url).searchParams;
    const jar = await deps.cookies();
    const cookie = jar.get(GITHUB_CONNECT_COOKIE);

    if (params.has("error")) {
      jar.delete(GITHUB_CONNECT_COOKIE);

      return redirect(deps.settingsUrl("denied"));
    }

    const code = params.get("code");

    if (code) {
      const pending = openGithubConnectState(
        cookie,
        who.owner,
        params.get("state"),
        "authorize",
        now()
      );

      jar.delete(GITHUB_CONNECT_COOKIE);
      if (!pending) return redirect(deps.settingsUrl("error"));
      if (!(await deps.limit(who.owner)).success) {
        return redirect(deps.settingsUrl("rate-limited"));
      }

      try {
        const result = await completeGithubAuthorization(service, who.owner, {
          code,
          redirectUri: pending.redirectUri,
          verifier: pending.verifier,
          explicit: pending.explicit,
        });

        if (result.needsInstall) {
          return await startStage(req, who.owner, service, "install", pending.explicit);
        }

        return redirect(deps.settingsUrl("connected"));
      } catch (error) {
        return redirect(
          deps.settingsUrl(
            error instanceof GithubAppError && error.code === "rate_limited"
              ? "rate-limited"
              : "error"
          )
        );
      }
    }

    const setup = params.get("setup_action");

    if (setup === "request") {
      jar.delete(GITHUB_CONNECT_COOKIE);
      await markGithubOrgRequest(service, who.owner).catch(() => undefined);

      return redirect(deps.settingsUrl("pending"));
    }

    if (setup || params.has("installation_id")) {
      // Back from an install Organic started (Connect with no installation, or Add organization):
      // that click was explicit. Any other return, such as saving "Change repos" on GitHub,
      // relinks nothing the user disconnected.
      const started = openGithubConnectState(
        cookie,
        who.owner,
        params.get("state"),
        "install",
        now()
      );

      try {
        return await startStage(req, who.owner, service, "authorize", started?.explicit === true);
      } catch {
        return redirect(deps.settingsUrl("error"));
      }
    }

    jar.delete(GITHUB_CONNECT_COOKIE);

    return redirect(deps.settingsUrl("error"));
  }

  /** GET …/status — the card's background check; reconciles with GitHub on every call. */
  async function status(_req: Request): Promise<Response> {
    const who = await deps.actor();

    if ("error" in who) return who.error;
    const service = deps.service();

    if (!service) {
      return Response.json(
        {
          ok: true,
          status: {
            state: "unconfigured",
            login: null,
            legacy: false,
            pendingOrgRequest: false,
            accounts: [],
          },
        },
        { headers: noStore }
      );
    }
    if (!(await deps.limit(who.owner)).success) {
      return Response.json({ ok: false, code: "rate_limited" }, { status: 429, headers: noStore });
    }

    try {
      const body = { ok: true, status: await githubConnectionStatus(service, who.owner) };

      assertNoGithubSecrets(body);

      return Response.json(body, { headers: noStore });
    } catch {
      return Response.json({ ok: false, code: "unavailable" }, { status: 503, headers: noStore });
    }
  }

  /**
   * POST …/disconnect — `{ installationId }` unlinks one account in Organic; `{}` revokes the
   * user's grant on GitHub and deletes everything stored. Never rate limited: revocation must
   * stay available.
   */
  async function disconnect(req: Request): Promise<Response> {
    if (req.method !== "POST" || !sameOrigin(req)) {
      return Response.json({ ok: false, code: "not_permitted" }, { status: 403, headers: noStore });
    }
    const who = await deps.actor();

    if ("error" in who) return who.error;
    const service = deps.service();
    let installationId: number | undefined;

    try {
      const raw = await req.text();
      const body = raw ? (JSON.parse(raw) as { installationId?: unknown }) : {};

      if (body.installationId !== undefined) {
        if (!Number.isSafeInteger(body.installationId) || (body.installationId as number) <= 0) {
          throw new Error("invalid");
        }
        installationId = body.installationId as number;
      }
    } catch {
      return Response.json({ ok: false, code: "invalid" }, { status: 400, headers: noStore });
    }

    try {
      // Without an App there is nothing to revoke, but stored rows must still be deletable.
      if (!service) {
        if (installationId !== undefined) throw new Error("unconfigured");
        await deps.store.removeLinks(who.owner);
        await deps.store.removeConnection(who.owner);

        return Response.json({ ok: true, revoked: false }, { headers: noStore });
      }
      const result = await disconnectGithub(service, who.owner, installationId);

      if (!result.ok) return Response.json(result, { status: 404, headers: noStore });

      return Response.json(
        { ...result, status: await githubConnectionStatus(service, who.owner) },
        {
          headers: noStore,
        }
      );
    } catch {
      return Response.json({ ok: false, code: "unavailable" }, { status: 503, headers: noStore });
    }
  }

  return { connect, callback, status, disconnect };
}
