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
  relinkGithubInstallation,
  unconfiguredGithubStatus,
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

/** A safe positive integer, or null. */
function installationIdFrom(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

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

function reply(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: noStore });
}

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const raw = await req.text();
    const body = raw ? (JSON.parse(raw) as unknown) : {};

    return body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function createGithubAppHandlers(deps: GithubRouteDeps) {
  const now = () => (deps.now ?? Date.now)();

  /** Seals a new state cookie and returns the GitHub page to open. */
  async function startStage(
    req: Request,
    owner: string,
    service: GithubAppServiceDeps,
    stage: GithubConnectState["stage"],
    from: { epoch: number; unlinks: number; relink?: number }
  ): Promise<string> {
    // An unreadable old connection must not block signing in again.
    const stored =
      stage === "authorize" ? await service.store.load(owner).catch(() => null) : null;
    const login =
      stored?.kind === "app"
        ? stored.authorization.login
        : stored?.kind === "pat"
          ? stored.legacy.record.login
          : null;
    const state = createGithubConnectState(owner, stage, deps.callbackUrl(req), {
      ...from,
      now: now(),
    });
    const jar = await deps.cookies();

    jar.set(GITHUB_CONNECT_COOKIE, sealGithubConnectState(state), {
      maxAge: GITHUB_CONNECT_TTL_SECONDS,
    });

    return stage === "install"
      ? githubInstallUrl(service.config.slug, state.state)
      : githubAuthorizeUrl(service.config.clientId, state, login);
  }

  /**
   * POST …/connect — same-origin only, so no other site can start it. The body's `intent`:
   * - `connect` (default): answers `{ url }` for the App's user sign-in.
   * - `add-org`: answers `{ url }` for GitHub's install screen.
   * - `relink` with `installationId`: reconnects one account the user had disconnected, without
   *   leaving Settings, and answers the new status.
   */
  async function connect(req: Request): Promise<Response> {
    if (req.method !== "POST" || !sameOrigin(req)) {
      return reply({ ok: false, code: "not_permitted" }, 403);
    }
    const who = await deps.actor();

    if ("error" in who) return who.error;
    const service = deps.service();

    if (!service) return reply({ ok: false, code: "unconfigured" }, 503);
    const body = await readBody(req);
    const intent = body?.intent ?? "connect";
    const installationId = installationIdFrom(body?.installationId);

    if (
      !body ||
      !["connect", "add-org", "relink"].includes(String(intent)) ||
      (intent === "relink" && !installationId)
    ) {
      return reply({ ok: false, code: "invalid" }, 400);
    }

    try {
      if (!(await deps.limit(who.owner)).success) {
        return reply({ ok: false, code: "rate_limited" }, 429);
      }
      if (intent === "relink") {
        const result = await relinkGithubInstallation(service, who.owner, installationId!);

        if (!result.ok) {
          const status = { not_installed: 404, superseded: 409, unavailable: 503 }[result.code];

          return reply(result, status);
        }

        return reply({ ok: true, status: await safeStatus(service, who.owner) });
      }
      const { epoch, unlinks } = await service.store.guard(who.owner);
      const url = await startStage(
        req,
        who.owner,
        service,
        intent === "add-org" ? "install" : "authorize",
        { epoch, unlinks }
      );

      return reply({ ok: true, url });
    } catch (error) {
      const code = error instanceof GithubAppError ? error.code : "unavailable";

      return reply({ ok: false, code }, code === "rate_limited" ? 429 : 503);
    }
  }

  /** The change already happened, so a failed re-check answers null instead of an error. */
  async function safeStatus(service: GithubAppServiceDeps, owner: string) {
    try {
      const status = await githubConnectionStatus(service, owner);

      assertNoGithubSecrets(status);

      return status;
    } catch {
      return null;
    }
  }

  /**
   * GET …/callback — both the OAuth callback and the App's Setup URL. Anyone can link to it, so
   * without this user's own sealed state it changes nothing.
   * - `code`: finish sign-in, and open the install screen only when GitHub lists no installation.
   * - `setup_action=request`: an organization owner must approve; mark it waiting.
   * - Back from an install Organic started: sign in again, and reconnect that one installation if
   *   GitHub lists it for this user. Its id is never trusted on its own.
   * - Any other setup return, such as saving "Change repos": back to Settings, whose background
   *   check picks up what changed.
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

      // Anything but the user's own refusal is a problem with the App or this deployment.
      return redirect(
        deps.settingsUrl(params.get("error") === "access_denied" ? "denied" : "error")
      );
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
          epoch: pending.epoch,
          relink: pending.relink
            ? { installationId: pending.relink, unlinks: pending.unlinks }
            : undefined,
        });

        if (result.needsInstall) {
          return redirect(
            await startStage(req, who.owner, service, "install", {
              epoch: pending.epoch,
              unlinks: pending.unlinks,
            })
          );
        }

        return redirect(deps.settingsUrl("connected"));
      } catch (error) {
        const code = error instanceof GithubAppError ? error.code : null;

        return redirect(
          deps.settingsUrl(
            code === "rate_limited"
              ? "rate-limited"
              : code === "disconnected"
                ? "superseded"
                : "error"
          )
        );
      }
    }

    const setup = params.get("setup_action");

    if (setup || params.has("installation_id")) {
      const started = openGithubConnectState(
        cookie,
        who.owner,
        params.get("state"),
        "install",
        now(),
        // GitHub doesn't document whether a request return carries `state`. It only sets a label.
        { allowMissingState: setup === "request" }
      );

      if (!started) return redirect(deps.settingsUrl("returned"));
      jar.delete(GITHUB_CONNECT_COOKIE);
      if (setup === "request") {
        await markGithubOrgRequest(service, who.owner).catch(() => undefined);

        return redirect(deps.settingsUrl("pending"));
      }

      try {
        return redirect(
          await startStage(req, who.owner, service, "authorize", {
            epoch: started.epoch,
            unlinks: started.unlinks,
            relink: installationIdFrom(Number(params.get("installation_id"))) ?? undefined,
          })
        );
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

    try {
      if (!service) {
        return reply({ ok: true, status: await unconfiguredGithubStatus(deps.store, who.owner) });
      }
      if (!(await deps.limit(who.owner)).success) {
        return reply({ ok: false, code: "rate_limited" }, 429);
      }
      const body = { ok: true, status: await githubConnectionStatus(service, who.owner) };

      assertNoGithubSecrets(body);

      return reply(body);
    } catch {
      return reply({ ok: false, code: "unavailable" }, 503);
    }
  }

  /**
   * POST …/disconnect — `{ installationId }` unlinks one account in Organic; `{}` revokes the
   * user's grant on GitHub and deletes everything stored. Never rate limited: revocation must
   * stay available.
   */
  async function disconnect(req: Request): Promise<Response> {
    if (req.method !== "POST" || !sameOrigin(req)) {
      return reply({ ok: false, code: "not_permitted" }, 403);
    }
    const who = await deps.actor();

    if ("error" in who) return who.error;
    const service = deps.service();
    const body = await readBody(req);
    const one = body?.installationId !== undefined;
    const installationId = installationIdFrom(body?.installationId);

    // A malformed id must never widen into "disconnect everything".
    if (!body || (one && !installationId)) return reply({ ok: false, code: "invalid" }, 400);

    try {
      // Without an App nothing can be revoked, but stored rows must still be deletable.
      if (!service) {
        const status = () => unconfiguredGithubStatus(deps.store, who.owner).catch(() => null);

        if (installationId) {
          return (await deps.store.unlink(who.owner, installationId))
            ? reply({ ok: true, revocation: "none", status: await status() })
            : reply({ ok: false, code: "not_found" }, 404);
        }
        const removed = await deps.store.disconnectAll(who.owner);

        // Nothing will be ended on GitHub from here, so later sign-ins needn't wait for it.
        if (removed?.kind === "app" && !removed.shared) {
          await deps.store.endRevocation(removed.githubUserId).catch(() => undefined);
        }

        return reply({
          ok: true,
          revocation: !removed ? "none" : removed.kind === "pat" ? "legacy" : "unconfirmed",
          status: await status(),
        });
      }
      const result = await disconnectGithub(service, who.owner, installationId ?? undefined);

      if (!result.ok) return reply(result, 404);

      return reply({ ...result, status: await safeStatus(service, who.owner) });
    } catch {
      return reply({ ok: false, code: "unavailable" }, 503);
    }
  }

  return { connect, callback, status, disconnect };
}
