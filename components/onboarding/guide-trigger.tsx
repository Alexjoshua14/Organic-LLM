"use client";

import { HelpCircle } from "lucide-react";

import { useOnboarding } from "./onboarding-context";

import { Button } from "@/components/third-party/ui/button";

/** Leave Quick settings so a lesson or navigation from the Guide can reach the page. */
export function GuideTrigger({ onOpen }: { onOpen?: () => void }) {
  const { openGuide, guideOpen } = useOnboarding();

  return (
    <Button
      aria-expanded={guideOpen}
      aria-haspopup="dialog"
      aria-label="Help, open the Guide"
      className="min-h-11"
      type="button"
      variant="outline"
      onClick={() => {
        onOpen?.();
        openGuide("start");
      }}
    >
      <HelpCircle aria-hidden className="size-4" />
      Help
    </Button>
  );
}
