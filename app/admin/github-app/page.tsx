import { RegisterGithubApp } from "./_components/RegisterGithubApp";

import { requireAdmin } from "@/lib/admin/require-admin";
import { GITHUB_APP_ENV_VARS, githubAppConfig, githubAppMissingEnv } from "@/lib/github/app/config";

export const metadata = { title: "GitHub App · Admin" };
export const dynamic = "force-dynamic";

export default async function GithubAppPage() {
  const admin = await requireAdmin();

  if (!admin) return null;
  const configured = Boolean(githubAppConfig());

  return (
    <RegisterGithubApp
      configured={configured}
      defaultName={process.env.NODE_ENV === "production" ? "Organic LLM" : "Organic LLM (dev)"}
      envVars={[...GITHUB_APP_ENV_VARS]}
      missing={configured ? [] : githubAppMissingEnv()}
    />
  );
}
