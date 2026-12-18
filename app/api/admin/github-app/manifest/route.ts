import { randomBytes } from "node:crypto";

import { cookies } from "next/headers";

import { requireAdmin } from "@/lib/admin/require-admin";
import {
  buildGithubAppManifest,
  GITHUB_MANIFEST_COOKIE,
  githubManifestFormAction,
} from "@/lib/github/app/manifest";
import { githubPublicOrigin } from "@/lib/github/app/runtime";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "private, no-store" };

/**
 * POST /api/admin/github-app/manifest — admin only. Returns the manifest and the GitHub form
 * action for the browser to submit, and sets a ten-minute state cookie the return page checks.
 * Every URL in the manifest comes from this host's public origin, so dev and prod each register their
 * own App by running this once on that host.
 */
export async function POST(req: Request) {
  const admin = await requireAdmin();

  if (!admin) return Response.json({ error: "Not found" }, { status: 404, headers: noStore });
  const origin = req.headers.get("origin");
  const publicOrigin = githubPublicOrigin(req);

  // The browser's origin must be this host as users reach it: the tunnel's public host, or
  // NEXT_PUBLIC_APP_URL when set.
  if (!origin || (origin !== publicOrigin && origin !== new URL(req.url).origin)) {
    return Response.json({ error: "Forbidden" }, { status: 403, headers: noStore });
  }

  let input: { name?: unknown; organization?: unknown };

  try {
    input = (await req.json()) as typeof input;
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400, headers: noStore });
  }
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const organization = typeof input.organization === "string" ? input.organization.trim() : "";

  // GitHub App names are at most 34 characters and must be unique on GitHub.
  if (!/^[A-Za-z0-9][A-Za-z0-9 ()._-]{0,33}$/.test(name)) {
    return Response.json(
      { error: "Use up to 34 letters, numbers, spaces, ( ) . _ -" },
      { status: 400, headers: noStore }
    );
  }
  if (organization && !/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(organization)) {
    return Response.json(
      { error: "That isn't a GitHub organization name." },
      { status: 400, headers: noStore }
    );
  }

  const state = randomBytes(32).toString("base64url");
  const jar = await cookies();

  jar.set(GITHUB_MANIFEST_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/admin/github-app",
    maxAge: 600,
  });

  return Response.json(
    {
      action: githubManifestFormAction(state, organization || null),
      manifest: buildGithubAppManifest({
        origin: publicOrigin,
        name,
      }),
    },
    { headers: noStore }
  );
}
