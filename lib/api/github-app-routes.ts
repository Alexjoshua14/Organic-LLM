import "server-only";

import { cookies } from "next/headers";

import { createGithubAppHandlers } from "@/lib/api/github-app-handlers";
import { requireProfileActor } from "@/lib/api/profile-actor";
import { githubConnectionStore } from "@/lib/connectors/github-connection-store";
import {
  GITHUB_COOKIE_OPTIONS,
  githubAppDeps,
  githubCallbackUrl,
  settingsUrl,
} from "@/lib/github/app/runtime";
import { checkExternalFetchLimit } from "@/lib/rate-limit/external-fetch";

/** Production wiring for the connect, callback, status and disconnect routes. */
export const githubAppRoutes = createGithubAppHandlers({
  actor: async () => {
    const { actor, error } = await requireProfileActor();

    return error ? { error } : { owner: actor.sbUserId };
  },
  service: githubAppDeps,
  store: githubConnectionStore,
  limit: checkExternalFetchLimit,
  cookies: async () => {
    const jar = await cookies();

    return {
      get: (name) => jar.get(name)?.value,
      set: (name, value, options) => jar.set(name, value, { ...GITHUB_COOKIE_OPTIONS, ...options }),
      delete: (name) => jar.set(name, "", { ...GITHUB_COOKIE_OPTIONS, maxAge: 0 }),
    };
  },
  callbackUrl: githubCallbackUrl,
  settingsUrl,
});
