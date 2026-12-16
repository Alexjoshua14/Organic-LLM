import { githubAppRoutes } from "@/lib/api/github-app-routes";

export const dynamic = "force-dynamic";

/** "Connect GitHub", "Reconnect" and "Add organization" (COA-506). */
export const GET = githubAppRoutes.connect;
