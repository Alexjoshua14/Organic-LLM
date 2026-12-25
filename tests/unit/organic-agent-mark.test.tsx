import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";

import { OrganicAgentMark } from "@/components/agents/organic-agent-mark";
import { StageAgent } from "@/components/stage/stage-agent";
import { StageSubagents } from "@/components/stage/stage-subagents";

const filters = (html: string) => [...html.matchAll(/filter:([^;"]*)/g)].map((m) => m[1]);
const layers = (html: string) => [...html.matchAll(/data-activity-layer="(\w+)"/g)].map((m) => m[1]);

const specialist = {
  id: "agent-1",
  name: "Lyra",
  goal: "Look something up",
  status: "working" as const,
  startedAt: 0,
  result: null,
  memory: false,
  webSearch: false,
};

test("a Stage specialist renders the same material as the main agent", () => {
  const main = renderToString(<StageAgent state="working" status="" onFocus={() => {}} />);
  const child = renderToString(
    <StageSubagents agents={[specialist]} onCancel={async () => {}} />
  );

  expect(layers(child)).toContain("underlay");
  expect(layers(child)).toEqual(layers(main));
  expect(filters(child)).toEqual(filters(main));
  expect(child).toContain("blur(28px)");
});

test("an agent's colour inks the dots, not the tile", () => {
  const toned = renderToString(<OrganicAgentMark dotClassName="text-chart-2" />);
  const plain = renderToString(<OrganicAgentMark />);
  const grid = (html: string) => html.match(/<svg[^>]*organic-agent-dot-grid[^>]*>/)?.[0] ?? "";
  const root = (html: string) => html.match(/<div[^>]*>/)?.[0] ?? "";

  expect(grid(toned)).toContain("text-chart-2");
  expect(grid(toned)).not.toContain("text-foreground");
  expect(grid(toned)).toContain("data-dot-tone");
  expect(root(toned)).not.toContain("chart-2");
  expect(grid(plain)).toContain("text-foreground");
  expect(grid(plain)).not.toContain("data-dot-tone");
});

test("hero applies Speak's size once, and only when asked", () => {
  const hero = renderToString(<OrganicAgentMark hero className="extra" />);
  const plain = renderToString(<OrganicAgentMark className="extra" />);

  expect(hero).toContain("!size-[clamp(7rem,24dvh,13rem)]");
  expect(hero).toContain("!rounded-3xl");
  expect(hero).toContain("extra");
  expect(plain).not.toContain("clamp(7rem");
});
