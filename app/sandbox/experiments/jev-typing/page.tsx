import type { Metadata } from "next";

import { JevTypingExperiment } from "./_components/jev-typing-experiment";

import { tabTitleMetadata } from "@/lib/metadata/tab-title";

export const metadata: Metadata = {
  ...tabTitleMetadata(null, "Jev × CoreInput"),
};

export default function JevTypingPage() {
  return <JevTypingExperiment />;
}
