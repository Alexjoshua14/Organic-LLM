import { handleMemoryLifecycle } from "@/lib/memory/lifecycle/handler";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handleMemoryLifecycle(request);
}

export const POST = GET;
export const PATCH = GET;
