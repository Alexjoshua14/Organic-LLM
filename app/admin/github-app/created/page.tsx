import { timingSafeEqual } from "node:crypto";

import { cookies } from "next/headers";
import Link from "next/link";

import { CopyEnvBlock } from "../_components/CopyEnvBlock";

import { requireAdmin } from "@/lib/admin/require-admin";
import {
  convertGithubAppManifest,
  GITHUB_MANIFEST_COOKIE,
  githubAppEnvBlock,
} from "@/lib/github/app/manifest";

export const metadata = { title: "GitHub App created · Admin" };
export const dynamic = "force-dynamic";

function sameState(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);

  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * GitHub's manifest redirect. The one-time code is exchanged here, on the server, and the
 * credentials are rendered once: the code can't be exchanged again, so a reload shows nothing.
 * Nothing is logged or stored.
 */
export default async function GithubAppCreatedPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string; state?: string }>;
}) {
  const admin = await requireAdmin();

  if (!admin) return null;
  const { code, state } = await searchParams;
  const expected = (await cookies()).get(GITHUB_MANIFEST_COOKIE)?.value;
  let block: string | null = null;
  let slug: string | null = null;

  if (code && sameState(state, expected)) {
    try {
      const credentials = await convertGithubAppManifest(code);

      block = githubAppEnvBlock(credentials);
      slug = credentials.slug;
    } catch {
      block = null;
    }
  }

  return (
    <div className="flex flex-col gap-stack-lg">
      <h2 className="text-lg font-medium">GitHub App</h2>
      {block ? (
        <>
          <p className="text-sm text-muted-foreground">
            Created <span className="font-mono">{slug}</span>. Copy these into this host’s
            environment (<span className="font-mono">.env.local</span> on the dev host, the Vercel
            project for production), then redeploy. This is the only time they are shown.
          </p>
          <CopyEnvBlock value={block} />
        </>
      ) : (
        <p className="text-sm text-muted-foreground" role="alert">
          This link has expired or was already used. GitHub shows credentials once; if the App was
          created, generate a new private key and client secret in its GitHub settings, or{" "}
          <Link className="organic-focus rounded-md underline" href="/admin/github-app">
            start again
          </Link>
          .
        </p>
      )}
    </div>
  );
}
