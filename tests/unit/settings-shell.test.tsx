import { expect, test } from "bun:test";
import { render } from "@testing-library/react";

import {
  SETTINGS_NARROW_MEASURE_CLASS,
  SETTINGS_SHELL_WIDTH_CLASS,
  SettingsPanel,
  SettingsShell,
  SettingsTabRail,
} from "@/components/settings/settings-shell";

test("Preferences shell width stays max-w-6xl regardless of panel measure", () => {
  const narrow = render(
    <SettingsShell>
      <SettingsTabRail>
        <div>tabs</div>
      </SettingsTabRail>
      <SettingsPanel measure="narrow">narrow</SettingsPanel>
    </SettingsShell>
  );
  const shell = narrow.container.firstElementChild;

  expect(SETTINGS_SHELL_WIDTH_CLASS).toBe("max-w-6xl");
  expect(SETTINGS_NARROW_MEASURE_CLASS).toBe("max-w-2xl");
  expect(shell?.className).toContain("max-w-6xl");
  expect(shell?.className).not.toContain("max-w-2xl");
  expect(narrow.getByText("narrow").className).toContain("max-w-2xl");

  narrow.unmount();

  const wide = render(
    <SettingsShell>
      <SettingsTabRail>
        <div>tabs</div>
      </SettingsTabRail>
      <SettingsPanel measure="wide">wide</SettingsPanel>
    </SettingsShell>
  );
  const wideShell = wide.container.firstElementChild;

  expect(wideShell?.className).toContain("max-w-6xl");
  expect(wideShell?.className).toBe(shell?.className);
  expect(wide.getByText("wide").className).not.toContain("max-w-2xl");
  expect(wide.getByText("wide").className).toContain("w-full");
});
