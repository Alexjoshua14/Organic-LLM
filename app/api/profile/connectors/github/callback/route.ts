import { githubAppRoutes } from "@/lib/api/github-app-routes";

export const dynamic = "force-dynamic";

/** The GitHub App's OAuth callback and Setup URL (COA-506). */
export const GET = githubAppRoutes.callback;
