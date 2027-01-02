import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";

import { OrganicAgent } from "@/components/agents/organic-agent";
import { StageAgent } from "@/components/stage/stage-agent";
import { StageSubagents } from "@/components/stage/stage-subagents";

const filters = (html: string) => [...html.matchAll(/filter:([^;"]*)/g)].map((m) => m[1]);
const layers = (html: string) =>
  [...html.matchAll(/data-activity-layer="(\w+)"/g)].map((m) => m[1]);

const specialist = {
  id: "agent-1",
  name: "Lyra",
  goal: "Look something up",
  status: "working" as const,
  startedAt: new Date(0).toISOString(),
  result: null,
  memory: false,
  webSearch: false,
};

for (const material of ["default", "hero"] as const) {
  test(`Stage keeps the same ${material} material for Organic and its specialists`, () => {
    const main = renderToString(
      <StageAgent hero material={material} state="working" status="" onFocus={() => {}} />
    );
    const child = renderToString(
      <StageSubagents material={material} agents={[specialist]} onCancel={async () => {}} />
    );
    const reference = renderToString(<OrganicAgent material={material} state="working" />);

    expect(layers(main)).toEqual(layers(reference));
    expect(layers(child)).toEqual(layers(main));
    expect(filters(child)).toEqual(filters(main));
    expect(filters(main)).toEqual(filters(reference));
    expect(layers(child).includes("underlay")).toBe(material === "hero");
  });
}

test("a named identity supplies a label and seed without changing the default material", () => {
  const identity = renderToString(<OrganicAgent name="Garden" />);
  const explicit = renderToString(<OrganicAgent label="Garden identity mark" seed="Garden" />);

  expect(identity).toEqual(explicit);
  expect(identity).toContain("container-type:inline-size");
  expect(identity).toContain("blur(6.640625cqw)");
  expect(layers(identity)).not.toContain("underlay");
});

test("state overrides preserve the chosen material and do not affect other agents", () => {
  const hero = renderToString(
    <OrganicAgent
      material="hero"
      glassByState={{ idle: { blur: 2 } }}
      dotWeight={1}
      underlayBlur={0}
    />
  );

  expect(layers(hero)).not.toContain("underlay");
  expect(hero).toContain("blur(3.125cqw) brightness(1)");
  expect(hero).toContain("--activity-glass-opacity:12%");
  expect(renderToString(<OrganicAgent material="hero" />)).toContain("blur(28px)");
  expect(renderToString(<OrganicAgent />)).toContain("blur(6.640625cqw) brightness(1.15)");
});

test("an agent's colour inks the dots, not the tile", () => {
  const toned = renderToString(<OrganicAgent dotClassName="text-chart-2" />);
  const plain = renderToString(<OrganicAgent />);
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
  const hero = renderToString(<OrganicAgent size="hero" className="extra" />);
  const plain = renderToString(<OrganicAgent className="extra" />);

  expect(hero).toContain("!size-[clamp(--spacing(28),calc(100dvh*0.24),--spacing(52))]");
  expect(hero).toContain("!rounded-3xl");
  expect(hero).toContain("extra");
  expect(plain).not.toContain("clamp(");
  expect(filters(hero)).toEqual(filters(plain));
  expect(layers(hero)).toEqual(layers(plain));
});
