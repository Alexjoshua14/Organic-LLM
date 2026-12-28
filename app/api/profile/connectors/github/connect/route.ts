import { githubAppRoutes } from "@/lib/api/github-app-routes";

export const dynamic = "force-dynamic";

/** "Connect GitHub", "Reconnect" and "Add organization" (COA-506). POST-only, same-origin. */
export const POST = githubAppRoutes.connect;
