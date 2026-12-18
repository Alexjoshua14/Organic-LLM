import { auth } from "@clerk/nextjs/server";

import { handleChronosRepositoryRead } from "@/lib/connectors/chronos-repository";

export function GET(request: Request) {
  return handleChronosRepositoryRead(request, async () => (await auth()).userId);
}
