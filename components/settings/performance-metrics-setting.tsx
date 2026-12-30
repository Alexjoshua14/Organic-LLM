"use client";

import Link from "next/link";

import { SettingsRow } from "./SettingsRow";

import { usePerfConsent } from "@/components/perf/use-perf-consent";
import { Switch } from "@/components/design-system/switch";
import { PERF_CODE_LINKS, PERF_PRIVACY_ANCHOR } from "@/lib/perf/disclosure-links";
import { setPerfConsent } from "@/lib/perf/consent";

const link = "text-foreground underline decoration-foreground/40 hover:decoration-foreground";

/**
 * Settings → Privacy: share anonymous performance measurements. The choice is stored on the account
 * (not the device) and enforced by the server, so it holds on every device. Turning it off stops
 * new collection immediately. It does not delete past numbers: they carry nothing that says whose
 * they were, so there is nothing to find and remove. The retention job removes expired rows in bulk.
 */
export function PerformanceMetricsSetting() {
  const state = usePerfConsent();
  const unavailable = state === "unavailable";
  const pending = state === "loading";

  return (
    <SettingsRow
      mainText={
        unavailable
          ? "Not available right now, so nothing is being collected."
          : state === "on"
            ? "Sharing anonymous performance metrics."
            : "Performance sharing is off."
      }
      subtext={
        <>
          Share loading times, interaction delays and a score for how much the page shifts. Only
          admins see combined results. These measurements contain no account, chat or message
          identifiers. Turning this off stops future sharing on all your devices.{" "}
          <Link className={link} href={PERF_PRIVACY_ANCHOR}>
            See exactly what&apos;s recorded
          </Link>{" "}
          ·{" "}
          <a className={link} href={PERF_CODE_LINKS[0].href} rel="noreferrer" target="_blank">
            read the code
          </a>
        </>
      }
      title="Anonymous performance metrics"
    >
      <Switch
        aria-label="Share anonymous performance metrics"
        isDisabled={pending || unavailable}
        isSelected={state === "on"}
        onValueChange={(enabled) => void setPerfConsent(enabled)}
      />
    </SettingsRow>
  );
}
