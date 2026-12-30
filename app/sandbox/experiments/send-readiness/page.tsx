import type { Metadata } from "next";

import { SendReadinessExperiment } from "./_components/send-readiness-experiment";

import { tabTitleMetadata } from "@/lib/metadata/tab-title";

export const metadata: Metadata = {
  ...tabTitleMetadata(null, "Send readiness"),
};

export default function SendReadinessPage() {
  return <SendReadinessExperiment />;
}
