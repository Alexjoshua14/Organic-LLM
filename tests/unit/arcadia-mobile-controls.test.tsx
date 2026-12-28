import { afterEach, describe, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { memo, useState } from "react";
import { SendTargetPicker } from "@/app/sandbox/arcadia/_components/send-target-picker";
import { SubagentSwipeRow } from "@/app/sandbox/arcadia/_components/subagent-swipe-row";
import { MultitaskDashboard } from "@/app/sandbox/arcadia/_components/multitask-dashboard";
import {
  ArcadiaMultitaskProvider,
  useArcadiaMultitask,
} from "@/app/sandbox/arcadia/_components/multitask-provider";
import { useMultitaskConversationHidden } from "@/app/sandbox/arcadia/_components/multitask-composer-slot";
import { SidebarProvider } from "@/components/third-party/ui/sidebar";
import { FeatureTip } from "@/components/onboarding/feature-tip";
import { useFeatureTipInstances } from "@/hooks/use-onboarding";
import type { ArcadiaMultitaskSendTarget } from "@/lib/arcadia/multitask/layout-mode";
import type { ArcadiaSubagent } from "@/lib/arcadia/multitask/types";
import { AppRouterProvider } from "../helpers/app-router";
import { render } from "../helpers/render";

afterEach(cleanup);
const agents: ArcadiaSubagent[] = [
  {
    id: "lyra",
    name: "Lyra",
    role: "Researcher",
    blurb: "Researches sources",
    goal: "Review",
    progress: "Reading sources",
    progressPct: 30,
    status: "working",
    milestones: [],
    voiceId: "coral",
    modelId: "anthropic/claude-sonnet-4.6",
  },
];

function DraftProbe() {
  const conversationHidden = useMultitaskConversationHidden();
  const { sendTarget } = useArcadiaMultitask();
  return (
    <input
      aria-label="Draft"
      defaultValue="Keep this draft"
      data-conversation-hidden={conversationHidden}
      data-recipient={sendTarget.kind === "subagent" ? sendTarget.agentId : "orchestrator"}
    />
  );
}

describe("mobile multiagent controls", () => {
  test("opening multiagent mode registers its feature tip without navigation", () => {
    const TipProbe = memo(function TipProbe() {
      const instances = useFeatureTipInstances();
      return (
        <output>
          {instances.some((instance) => instance.id === "arcadia-multiagent")
            ? "Tip ready"
            : "Tip idle"}
        </output>
      );
    });
    function ModeSwitch() {
      const [enabled, setEnabled] = useState(false);
      return (
        <>
          <button onClick={() => setEnabled(!enabled)}>Toggle mode</button>
          {enabled && (
            <FeatureTip id="arcadia-multiagent">
              <div>Orchestrator</div>
            </FeatureTip>
          )}
          <TipProbe />
        </>
      );
    }
    const app = render(<ModeSwitch />);
    expect(app.getByText("Tip idle")).toBeTruthy();
    fireEvent.click(app.getByRole("button", { name: "Toggle mode" }));
    expect(app.getByText("Tip ready")).toBeTruthy();
    fireEvent.click(app.getByRole("button", { name: "Toggle mode" }));
    expect(app.getByText("Tip idle")).toBeTruthy();
  });
  test.each([
    { condensed: true, apple: false },
    { condensed: false, apple: false },
    { condensed: false, apple: true },
  ])("panel controls keep the draft mounted (%o)", async ({ condensed, apple }) => {
    const previousFetch = globalThis.fetch;
    const previousMedia = window.matchMedia;
    const previousPlatform = Object.getOwnPropertyDescriptor(navigator, "platform");
    Object.defineProperty(navigator, "platform", {
      configurable: true,
      value: apple ? "MacIntel" : "Linux x86_64",
    });
    globalThis.fetch = (async () =>
      Response.json({ enabled: true, activeStreamId: null, subagents: agents })) as typeof fetch;
    window.matchMedia = ((query: string) => ({
      matches: condensed && query.includes("max-width"),
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => true,
      onchange: null,
    })) as typeof window.matchMedia;
    try {
      let app!: ReturnType<typeof render>;
      await act(async () => {
        app = render(
          <AppRouterProvider>
            <SidebarProvider>
              <ArcadiaMultitaskProvider
                threadId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
                initialMultitaskView
              >
                <MultitaskDashboard>
                  <DraftProbe />
                </MultitaskDashboard>
              </ArcadiaMultitaskProvider>
            </SidebarProvider>
          </AppRouterProvider>
        );
      });
      const draft = app.getByRole("textbox", { name: "Draft" });
      expect(draft.getAttribute("data-conversation-hidden")).toBe("false");
      fireEvent.change(draft, { target: { value: "New instructions" } });
      expect(
        app.getByRole("button", { name: "Orchestrator", exact: true }).getAttribute("aria-expanded")
      ).toBe("false");
      expect(app.queryByRole("heading", { name: "Multitask dashboard" })).toBeNull();
      expect(app.queryByText(/Ctrl\+Q/) === null).toBe(true);
      if (!condensed) {
        expect(
          app.getByRole("button", { name: "Hide chat" }).getAttribute("aria-keyshortcuts")
        ).toBe(apple ? "Control+Q" : null);
        expect(
          app.getByRole("button", { name: "Hide board" }).getAttribute("aria-keyshortcuts")
        ).toBe(apple ? "Control+W" : null);
        const layout = draft.closest("section")!.parentElement!;
        const columns = layout.style.gridTemplateColumns;
        // Unused roster slots stay hidden; choosing a recipient makes it available.
        await waitFor(() => app.getByRole("button", { name: "Orchestrator", exact: true }));
        // Unused roster slots stay hidden; choosing a recipient makes it available.
        expect(app.queryByRole("button", { name: /^View / })).toBeNull();
        fireEvent.click(app.getByRole("button", { name: "Orchestrator", exact: true }));
        fireEvent.click(app.getByRole("button", { name: "Lyra", exact: true }));
        // SubagentCard loads through next/dynamic once the board is enabled.
        const select = await waitFor(() =>
          app.getByRole("button", { name: "View Lyra", exact: true })
        );
        fireEvent.pointerDown(select);
        fireEvent.focusIn(select);
        fireEvent.click(select);
        expect(layout.style.gridTemplateColumns).toBe(columns);
        fireEvent.focusIn(draft);
        expect(layout.style.gridTemplateColumns).toBe(columns);
      }
      fireEvent.click(
        app.getByRole("button", { name: condensed ? "Agents" : "Hide chat", exact: true })
      );
      expect(draft.isConnected).toBe(true);
      expect(draft.closest("section")?.getAttribute("aria-hidden")).toBe(condensed ? null : "true");
      expect(draft.getAttribute("data-conversation-hidden")).toBe(String(condensed));
      if (condensed) {
        expect(app.getByRole("region", { name: "Subagent board" })).toBeTruthy();
        expect(app.getByRole("region", { name: "Message composer" }).contains(draft)).toBe(true);
        fireEvent.click(app.getByRole("button", { name: "Orchestrator", exact: true }));
        fireEvent.click(app.getByRole("button", { name: "Lyra", exact: true }));
        expect(draft.getAttribute("data-recipient")).toBe("agent-researcher");
      }
      fireEvent.click(
        app.getByRole("button", { name: condensed ? "Chat" : "Show chat", exact: true })
      );
      expect(app.getByRole("textbox", { name: "Draft" }) === draft).toBe(true);
      expect((draft as HTMLInputElement).value).toBe("New instructions");
      expect(draft.getAttribute("data-conversation-hidden")).toBe("false");
      if (condensed) expect(draft.getAttribute("data-recipient")).toBe("agent-researcher");
    } finally {
      cleanup();
      globalThis.fetch = previousFetch;
      window.matchMedia = previousMedia;
      if (previousPlatform) Object.defineProperty(navigator, "platform", previousPlatform);
      else Reflect.deleteProperty(navigator, "platform");
    }
  });
  test("the target name reveals a stable roster and collapses to the selected recipient", () => {
    function Picker() {
      const [target, setTarget] = useState<ArcadiaMultitaskSendTarget>({ kind: "orchestrator" });
      return <SendTargetPicker agents={agents} sendTarget={target} onChange={setTarget} />;
    }
    const app = render(<Picker />);
    const roster = app.getByRole("group", { name: "Message recipient" });
    const originalSlots = [...roster.querySelectorAll("button")];
    expect(app.queryByRole("button", { name: "Lyra" })).toBeNull();
    fireEvent.click(app.getByRole("button", { name: "Orchestrator" }));
    expect(app.getByRole("button", { name: "Orchestrator" }).getAttribute("aria-expanded")).toBe(
      "true"
    );
    fireEvent.click(app.getByRole("button", { name: "Lyra" }));
    expect(app.queryByRole("button", { name: "Orchestrator" })).toBeNull();
    const lyra = app.getByRole("button", { name: "Lyra" });
    expect(lyra.getAttribute("aria-pressed")).toBe("true");
    expect(lyra.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(lyra);
    expect([...roster.querySelectorAll("button")]).toEqual(originalSlots);
    expect(app.getByRole("button", { name: "Orchestrator" }).getAttribute("aria-pressed")).toBe(
      "false"
    );
    fireEvent.click(app.getByRole("button", { name: "Orchestrator" }));
    expect(app.getByRole("button", { name: "Orchestrator" }).getAttribute("aria-expanded")).toBe(
      "false"
    );
    expect(app.queryByText("Send to")).toBeNull();
  });
  test("Escape and outside clicks dismiss the roster, leaving only the active button focusable", () => {
    const app = render(
      <SendTargetPicker
        agents={agents}
        sendTarget={{ kind: "subagent", agentId: "lyra" }}
        onChange={() => {}}
      />
    );
    const lyra = app.getByRole("button", { name: "Lyra" });
    fireEvent.click(lyra);
    fireEvent.keyDown(app.getByRole("button", { name: "Orchestrator" }), { key: "Escape" });
    expect(document.activeElement).toBe(lyra);
    expect(lyra.getAttribute("aria-expanded")).toBe("false");
    const hiddenOrchestrator = app.getByRole("group").querySelector("button")!;
    expect(hiddenOrchestrator.tabIndex).toBe(-1);
    fireEvent.click(lyra);
    fireEvent.pointerDown(document.body);
    expect(lyra.getAttribute("aria-expanded")).toBe("false");
  });
  test("the agent tray starts collapsed and retains targeting, model identity, and call controls when opened", () => {
    const target = mock(() => {});
    const speak = mock(() => {});
    const app = render(
      <SubagentSwipeRow
        collapsible
        agents={agents.map((agent) => ({
          ...agent,
          latestGoalId: "goal",
          calls: [
            {
              id: "search",
              tool: "research_search",
              sources: [{ title: "Station", url: "https://example.org/station" }],
            },
          ],
        }))}
        targetedAgentId={null}
        speakPhaseFor={() => "idle"}
        speakDisabled={false}
        onTarget={target}
        onSpeakTo={speak}
        onEndSpeak={() => {}}
      />
    );
    const toggle = app.getByRole("button", { name: /Agents · 1/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(app.queryByRole("list", { name: "Subagents" })).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(app.getByRole("list", { name: "Subagents" })).toBeTruthy();
    expect(Boolean(app.getByTitle("anthropic/claude-sonnet-4.6"))).toBe(true);
    const trace = app.getByRole("button", { name: "1 source · Activity trace for Lyra" });
    fireEvent.click(trace);
    expect(app.getByRole("link", { name: "Station" }).getAttribute("href")).toBe(
      "https://example.org/station"
    );
    expect(target).not.toHaveBeenCalled();
    expect(speak).not.toHaveBeenCalled();
    fireEvent.click(trace);
    fireEvent.click(app.getByRole("button", { name: "Address Lyra" }));
    expect(target).toHaveBeenCalledWith("lyra");
    fireEvent.click(app.getByRole("button", { name: "Speak to Lyra" }));
    expect(speak).toHaveBeenCalledWith("lyra");
    fireEvent.click(toggle);
    expect(app.queryByRole("list", { name: "Subagents" })).toBeNull();
  });
  test("a stopped agent reads as needing attention on the collapsed tray, not as running", () => {
    const app = render(
      <SubagentSwipeRow
        collapsible
        agents={[{ ...agents[0]!, status: "blocked" }]}
        targetedAgentId={null}
        speakPhaseFor={() => "idle"}
        speakDisabled={false}
        onTarget={() => {}}
        onSpeakTo={() => {}}
        onEndSpeak={() => {}}
      />
    );
    const tray = app.getByRole("button", { name: /Agents · 1/ });

    expect(tray.textContent).toContain("1 needs attention");
    expect(tray.textContent).not.toContain("running");
  });
});
