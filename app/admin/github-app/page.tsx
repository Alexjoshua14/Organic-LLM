import { headers } from "next/headers";

import { RegisterGithubApp } from "./_components/RegisterGithubApp";

import { requireAdmin } from "@/lib/admin/require-admin";
import {
  GITHUB_APP_CALLBACK_PATH,
  GITHUB_APP_ENV_VARS,
  GITHUB_APP_WEBHOOK_PATH,
  githubAppConfig,
  githubAppMissingEnv,
} from "@/lib/github/app/config";
import { githubOriginFromHeaders } from "@/lib/github/app/runtime";

export const metadata = { title: "GitHub App · Admin" };
export const dynamic = "force-dynamic";

export default async function GithubAppPage() {
  const admin = await requireAdmin();

  if (!admin) return null;
  const configured = Boolean(githubAppConfig());
  // The same origin the manifest route registers, so what's shown is what GitHub gets.
  const origin = githubOriginFromHeaders(await headers(), "http://localhost:3000");

  return (
    <RegisterGithubApp
      configured={configured}
      defaultName={process.env.NODE_ENV === "production" ? "Organic LLM" : "Organic LLM (dev)"}
      envVars={[...GITHUB_APP_ENV_VARS]}
      missing={configured ? [] : githubAppMissingEnv()}
      urls={{
        callback: origin + GITHUB_APP_CALLBACK_PATH,
        webhook: origin + GITHUB_APP_WEBHOOK_PATH,
      }}
      secure={origin.startsWith("https://")}
    />
  );
}
