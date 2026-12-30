import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent } from "@testing-library/react";
import { useState } from "react";
import {
  ArcadiaMultitaskContext,
  type ArcadiaMultitaskValue,
} from "@/app/sandbox/arcadia/_components/multitask-context";
import type { Thread } from "@/lib/schemas/chat";
import { render } from "../helpers/render";

mock.module("@/components/chat/aionChat", () => ({
  AionChat: () => <input aria-label="Aion draft" defaultValue="Continue this thought" />,
}));
mock.module("@/components/ambient/AdaptiveOrganicPresence", () => ({
  AdaptiveOrganicPresence: () => null,
}));
mock.module("@/app/sandbox/aion/_components/archetype-host", () => ({
  ArchetypeHost: () => <div>Memory surface</div>,
}));
const { AionShell } = await import("@/app/sandbox/aion/_components/aion-shell");
const { AionPresenceProvider } = await import(
  "@/app/sandbox/aion/_components/aion-presence-provider"
);
const { ArchetypeProvider } = await import("@/lib/context/archetype-context");
afterEach(cleanup);

test("surface and multiagent changes preserve exactly one conversation and its draft", () => {
  const chatData = {
    thread: { id: "11111111-1111-4111-8111-111111111111" } as Thread,
    messages: [],
  };
  function Host() {
    const [dashboard, setDashboard] = useState(false);
    const board: Pick<ArcadiaMultitaskValue, "layoutMode" | "agents" | "toggleMultitaskView"> = {
      layoutMode: dashboard ? "dashboard" : "overlay",
      agents: [],
      toggleMultitaskView: async () => {
        setDashboard(true);
        return true;
      },
    };

    return (
      <ArchetypeProvider>
        <AionPresenceProvider>
          <ArcadiaMultitaskContext.Provider value={board as ArcadiaMultitaskValue}>
            <AionShell chatData={chatData} />
          </ArcadiaMultitaskContext.Provider>
        </AionPresenceProvider>
      </ArchetypeProvider>
    );
  }
  const view = render(<Host />);
  const draft = view.getByLabelText("Aion draft") as HTMLInputElement;
  fireEvent.change(draft, { target: { value: "Keep my draft" } });
  fireEvent.click(view.getByRole("button", { name: "Surface" }));
  expect(view.getByText("Memory surface")).toBeTruthy();
  expect(view.getAllByLabelText("Aion draft")).toHaveLength(1);
  expect(view.getByLabelText("Aion draft")).toBe(draft);
  fireEvent.click(view.getByRole("button", { name: "Close surface" }));
  fireEvent.click(view.getByRole("button", { name: "Multiagent" }));
  expect(view.queryByRole("button", { name: "Multiagent" })).toBeNull();
  expect(view.getAllByLabelText("Aion draft")).toHaveLength(1);
  expect(view.getByLabelText("Aion draft")).toBe(draft);
  expect(draft.value).toBe("Keep my draft");
});
