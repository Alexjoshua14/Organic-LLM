import type { Metadata } from "next";

import { SteerOrQueueExperiment } from "./_components/steer-or-queue-experiment";

import { tabTitleMetadata } from "@/lib/metadata/tab-title";

export const metadata: Metadata = {
  ...tabTitleMetadata(null, "Steer or queue"),
};

export default function SteerOrQueuePage() {
  return <SteerOrQueueExperiment />;
}
