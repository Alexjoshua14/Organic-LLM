import { githubAppRoutes } from "@/lib/api/github-app-routes";

export const dynamic = "force-dynamic";

/** The Settings card's background check (COA-506). */
export const GET = githubAppRoutes.status;
