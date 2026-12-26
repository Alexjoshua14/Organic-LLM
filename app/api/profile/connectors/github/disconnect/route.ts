import { githubAppRoutes } from "@/lib/api/github-app-routes";

export const dynamic = "force-dynamic";

/** POST-only, same-origin disconnect (COA-506). Installations stay on GitHub. */
export const POST = githubAppRoutes.disconnect;
