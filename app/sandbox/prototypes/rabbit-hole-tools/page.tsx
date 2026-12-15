import type { Metadata } from "next";

import { RabbitHoleToolFixtures } from "./_components/rabbit-hole-tool-fixtures";

import { tabTitleMetadata } from "@/lib/metadata/tab-title";

export const metadata: Metadata = {
  ...tabTitleMetadata(null, "Rabbit-hole tools"),
};

/** Every rabbit-hole tool result, rendered by the real chat component from stubbed payloads. */
export default function RabbitHoleToolsPrototypePage() {
  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto grid w-full max-w-xl gap-stack-3xl px-inset-lg py-stack-3xl">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Rabbit-hole tools</h1>
        <RabbitHoleToolFixtures />
      </div>
    </main>
  );
}
