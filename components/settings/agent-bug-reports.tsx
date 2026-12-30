"use client";

import { useAuth } from "@clerk/nextjs";
import { useId, useState } from "react";
import useSWR from "swr";

import { SettingsRow } from "./SettingsRow";
import { SettingsHelp } from "./settings-help";

import { Switch } from "@/components/design-system/switch";
import { useGatewayVisibility } from "@/hooks/use-gateway-visibility";

const PATH = "/api/profile/agent-bug-reports";

type Preference = { enabled: boolean | null; configured: boolean };

async function requestPreference(sessionId: string, enabled?: boolean): Promise<Preference | null> {
  const response = await fetch(PATH, {
    cache: "no-store",
    redirect: "error",
    headers: {
      "x-organic-session-id": sessionId,
      ...(enabled !== undefined && { "Content-Type": "application/json" }),
    },
    ...(enabled !== undefined && {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    }),
  });

  if (response.status === 403) return null;
  if (!response.ok) throw new Error("Preference unavailable");
  const result = await response.json();

  if (
    typeof result?.configured !== "boolean" ||
    (result.enabled !== null && typeof result.enabled !== "boolean") ||
    (enabled !== undefined && result.enabled !== enabled)
  )
    throw new Error("Preference unconfirmed");

  return result;
}

export function useAgentBugReports() {
  const { userId, sessionId } = useAuth();
  const { visible } = useGatewayVisibility();
  // Gateway visibility includes lab guests. Only the admin-checked response reveals this setting.
  const key = visible && userId && sessionId ? { path: PATH, userId, sessionId } : null;
  const { data, mutate } = useSWR(key, (identity) => requestPreference(identity.sessionId), {
    keepPreviousData: false,
  });

  if (!key || !data) return null;

  return {
    ...data,
    save: async (enabled: boolean) => {
      try {
        await mutate(requestPreference(key.sessionId, enabled), { revalidate: false });
      } catch (error) {
        // The write may have reached the server even if its response was lost.
        void mutate();
        throw error;
      }
    },
  };
}

export function AgentBugReportsSetting({
  enabled,
  configured,
  save,
}: Preference & { save: (enabled: boolean) => Promise<void> }) {
  const descriptionId = useId();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function update(value: boolean) {
    setSaving(true);
    setFailed(false);
    try {
      await save(value);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const status = saving
    ? "Saving your choice…"
    : failed
      ? "Couldn’t confirm your change. Try again."
      : enabled === null
        ? "Couldn’t load your choice. Try again later."
        : !configured
          ? enabled
            ? "Reporting is paused. You can still turn it off."
            : "Reporting is unavailable on this deployment."
          : enabled
            ? "Agents can send bug reports."
            : "Agents won’t send bug reports.";

  return (
    <div className="flex flex-col gap-stack-md">
      <SettingsRow
        mainText={<span role="status">{status}</span>}
        subtext={
          <span id={descriptionId}>
            Let agents report tool failures, and display problems you point out, to Coalescence
            Labs’ private Ergon board. Reports include the feature, type of problem, failure count,
            impact on the task, app version and whether the tool ran in the background. Chat text,
            files and account details stay out. Turning this off stops future reports.
          </span>
        }
        title="Agent bug reports"
      >
        <Switch
          aria-describedby={descriptionId}
          aria-label="Agent bug reports"
          isDisabled={saving || enabled === null || (!configured && !enabled)}
          isSelected={enabled === true}
          onValueChange={(value) => void update(value)}
        />
      </SettingsRow>
      <SettingsHelp title="See an example report">
        <p>
          In Arcadia, diagram validation failed twice. The agent could only finish part of the task.
        </p>
        <p>
          The team can try a sample two-node flowchart on the reported app version. The report
          leaves out your diagram and the original error message.
        </p>
      </SettingsHelp>
    </div>
  );
}
