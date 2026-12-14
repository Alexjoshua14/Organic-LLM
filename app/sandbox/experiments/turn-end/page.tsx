import type { Metadata } from "next";

import { TurnEndExperiment } from "./_components/turn-end-experiment";

import { tabTitleMetadata } from "@/lib/metadata/tab-title";

export const metadata: Metadata = {
  ...tabTitleMetadata(null, "Turn end"),
};

export default function TurnEndPage() {
  return <TurnEndExperiment />;
}
