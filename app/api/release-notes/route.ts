import { auth } from "@clerk/nextjs/server";

import { createReleaseNotesHandler } from "@/lib/api/release-notes-handler";

export const dynamic = "force-dynamic";

export const GET = createReleaseNotesHandler({ auth });
