import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { ErgonReplayLab } from "./ergon-replay-lab";

import Page from "@/components/layout/page";

export default function JevStageErgonPage() {
  return (
    <Page className="!justify-start overflow-y-auto">
      <main className="mx-auto grid w-full max-w-5xl gap-stack-lg p-inset-lg">
        <header className="grid gap-stack-sm">
          <Link
            href="/sandbox/prototypes/jev-stage"
            className="organic-focus flex min-h-11 w-fit items-center gap-inline-sm text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft aria-hidden className="size-4" />
            Jev Stage
          </Link>
          <h1 className="text-2xl font-semibold">Ergon ticket watch</h1>
          <p className="text-sm text-muted-foreground">
            Replay two sample ticket updates and see which one wakes the main model.
          </p>
        </header>
        <ErgonReplayLab />
      </main>
    </Page>
  );
}
