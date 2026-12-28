import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent } from "@testing-library/react";

import { render } from "../helpers/render";

mock.module("@/lib/sandbox/pipelines/rabbit-holes", () => ({
  runRabbitHoleTitleScenario: async () => ({
    title: "Example title",
    trace: { rawInput: "Sample", modelOrFunction: "Title fixture", latencyMs: 1 },
  }),
  runBranchSuggestionScenario: mock(),
  runQuestionRefinementScenario: mock(),
}));

mock.module("@/components/sandbox/AdaptiveSandboxInput", () => ({
  AdaptiveSandboxInput: ({ onSubmit }: { onSubmit: (input: unknown) => void }) => (
    <button type="button" onClick={() => onSubmit({ text: "Sample" })}>
      Run fixture
    </button>
  ),
}));

const { SandboxShell } = await import("@/components/sandbox/SandboxShell");

afterEach(cleanup);

test("switching Lab scenarios preserves the environment without inspecting a previous result", async () => {
  const lab = render(<SandboxShell embedded initialScenarioId="rabbit-hole-title" />);

  fireEvent.change(lab.getByLabelText("Environment"), { target: { value: "ephemeral" } });
  fireEvent.click(lab.getByText("Run fixture"));
  await lab.findByText("Example title");
  fireEvent.click(lab.getByText(/Debug/));
  await lab.findByText("Title fixture");

  // The branch inspector reads branches.length, which a title result doesn't have.
  lab.rerender(<SandboxShell embedded initialScenarioId="rabbit-hole-branches" />);
  expect(lab.queryByText("Title fixture")).toBeNull();
  expect((lab.getByLabelText("Environment") as HTMLSelectElement).value).toBe("ephemeral");
  expect(lab.queryByText(/Debug/)).toBeNull();
  lab.rerender(<SandboxShell embedded initialScenarioId="rabbit-hole-title" />);
  expect(lab.getByText("Example title")).toBeTruthy();
});
