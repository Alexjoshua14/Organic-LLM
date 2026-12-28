"use client";

import type { UserSettings } from "@/lib/schemas/userSettings";

import { useEffect, useState } from "react";

import { QuickSettingRow } from "./quick-setting-row";

import { Switch } from "@/components/design-system/switch";
import { getSettings, setSettings } from "@/lib/user-settings";

/** Boolean settings that can appear in Labs. */
type LabsSettingKey = {
  [K in keyof UserSettings]-?: UserSettings[K] extends boolean ? K : never;
}[keyof UserSettings];

export type LabsToggle = {
  key: LabsSettingKey;
  label: string;
  /** One short line saying what turning it on changes. Shown as the row's tip. */
  caption: string;
};

/**
 * Early features that change how Organic behaves, not how it looks. Add a row by adding an
 * entry here; the tab renders them in order.
 */
export const LABS_TOGGLES: readonly LabsToggle[] = [
  {
    key: "experimentalArcadiaMarkdownPreview",
    label: "Arcadia markdown preview",
    caption: "Renders Markdown as you draft in Arcadia.",
  },
  {
    key: "classicArcadiaComposer",
    label: "Classic Arcadia composer",
    caption: "Brings back the previous Arcadia composer in place of CoreInput Next.",
  },
  {
    key: "experimentalContextEffort",
    label: "Context effort",
    caption: "Adds a slider in Arcadia for how much memory is compiled before each answer.",
  },
  {
    key: "experimentalThreadTuning",
    label: "Thread tuning",
    caption: "Lets Arcadia threads pin a model to your task, and /persona tune their replies.",
  },
  {
    key: "experimentalKnowledgeCapsuleTitles",
    label: "Knowledge capsule titles",
    caption: "New titles follow an action, subject, detail pattern of five words or fewer.",
  },
];

function readToggles(): Record<LabsSettingKey, boolean> {
  const settings = getSettings();

  return Object.fromEntries(LABS_TOGGLES.map(({ key }) => [key, settings[key] === true])) as Record<
    LabsSettingKey,
    boolean
  >;
}

export function LabsSettings() {
  const [values, setValues] = useState<Partial<Record<LabsSettingKey, boolean>>>({});

  useEffect(() => {
    setValues(readToggles());
  }, []);

  return (
    <div className="space-y-stack-sm">
      {LABS_TOGGLES.map(({ key, label, caption }) => (
        <QuickSettingRow key={key} caption={caption} label={label}>
          <Switch
            aria-label={label}
            isSelected={values[key] === true}
            onValueChange={(enabled) => {
              setValues((prev) => ({ ...prev, [key]: enabled }));
              setSettings({ [key]: enabled } as Partial<UserSettings>);
            }}
          />
        </QuickSettingRow>
      ))}
    </div>
  );
}
