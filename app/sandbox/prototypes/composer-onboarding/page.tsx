import type { Metadata } from "next";

import { ComposerOnboardingLab } from "./_components/composer-onboarding-lab";

import { tabTitleMetadata } from "@/lib/metadata/tab-title";

export const metadata: Metadata = tabTitleMetadata(null, "Composer lessons");

export default function ComposerOnboardingPrototypePage() {
  return <ComposerOnboardingLab />;
}
