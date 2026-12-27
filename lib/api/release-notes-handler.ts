import { APP_VERSION, RELEASE_BUILD_ID } from "@/lib/app-version";
import { readSnapshot, resolveRelease } from "@/lib/release-notes/identity";
import { notesForRange } from "@/lib/release-notes/service";
import { selectRange } from "@/lib/release-notes/versions";

export function createReleaseNotesHandler(deps: {
  auth(): Promise<{ userId: string | null }>;
  snapshot?: typeof readSnapshot;
  env?: Record<string, string | undefined>;
  version?: string;
}) {
  return async (req: Request) => {
    const json = (body: unknown, status = 200) =>
      Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

    if (!(await deps.auth()).userId) return json({ error: "Unauthorized" }, 401);

    const build = (deps.snapshot ?? readSnapshot)();
    const currentVersion = deps.version ?? APP_VERSION;
    const { sha, kind } = resolveRelease(currentVersion, deps.env, build);

    if (!sha || !build?.steps.length || kind === "combined") {
      return json(
        {
          error: "unavailable",
          message:
            kind === "combined"
              ? "Release notes are unavailable for this combined preview. Its version history is incomplete."
              : "Release notes are unavailable for this build. Its revision could not be verified.",
        },
        503
      );
    }
    const versions = build.steps.map(({ version, sha }) => ({ version, sha }));
    const catalog = {
      buildId: RELEASE_BUILD_ID,
      versions,
      currentVersion,
      currentSha: sha,
      previousVersion: versions[1]?.version ?? null,
      previousSha: versions[1]?.sha ?? null,
    };
    const params = new URL(req.url).searchParams;
    const version = params.get("version");
    const from = params.get("from");
    const to = params.get("to");

    if (version === null && from === null && to === null) return json(catalog);
    if (version !== null ? from !== null || to !== null : !from || !to) {
      return json({ error: "Provide version= or both from= and to=" }, 400);
    }

    const range = selectRange(build.steps, version ?? to!, from ?? undefined);

    if (!range) {
      return json(
        {
          ...catalog,
          result: {
            status: "empty",
            reason: "unresolved",
            message:
              "Release notes are unavailable. This build does not include the full comparison history.",
          },
        },
        404
      );
    }

    return json({ ...catalog, result: await notesForRange(range) });
  };
}
