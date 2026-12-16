import { githubConnectionStore } from "@/lib/connectors/github-connection-store";
import { githubAppConfig } from "@/lib/github/app/config";
import { applyGithubWebhook, verifyGithubWebhookSignature } from "@/lib/github/app/webhook";
import { createLogger } from "@/lib/logger";

const logger = createLogger("app/api/webhooks/github/route.ts");

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 1024 * 1024;

/**
 * GitHub App webhooks (COA-506). Public (no Clerk session); every delivery must carry a valid
 * `X-Hub-Signature-256` for GITHUB_APP_WEBHOOK_SECRET. Payloads are never logged.
 */
export async function POST(req: Request) {
  const config = githubAppConfig();

  if (!config) return Response.json({ error: "Not configured" }, { status: 503 });
  if (Number(req.headers.get("content-length")) > MAX_BODY_BYTES) {
    return Response.json({ error: "Too large" }, { status: 413 });
  }

  const raw = await req.text();

  if (raw.length > MAX_BODY_BYTES) return Response.json({ error: "Too large" }, { status: 413 });
  if (
    !verifyGithubWebhookSignature(config.webhookSecret, raw, req.headers.get("x-hub-signature-256"))
  ) {
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }

  const event = req.headers.get("x-github-event") ?? "";

  try {
    const outcome = await applyGithubWebhook(githubConnectionStore, event, JSON.parse(raw));

    logger.log("POST", "GitHub webhook", { event: event.slice(0, 40), outcome });

    return Response.json({ ok: true, outcome });
  } catch {
    logger.error("POST", "GitHub webhook could not be applied", { event: event.slice(0, 40) });

    return Response.json({ error: "Webhook error" }, { status: 500 });
  }
}
