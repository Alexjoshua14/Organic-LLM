import { z } from "zod";

import { renderSandboxPage } from "./sandbox-frame";

import SandboxPlatformPage from "@/app/sandbox/platform/page";
import { SANDBOX_SCENARIO_REGISTRY } from "@/lib/sandbox/scenarios";

// Only the server boundary is synthetic. Keep the scenario renderers, shell and composer.
for (const scenario of SANDBOX_SCENARIO_REGISTRY) {
  scenario.run = async (input) => {
    const trace = { rawInput: input, modelOrFunction: scenario.label, latencyMs: 1 };

    if (z.object({ text: z.literal("reject run") }).safeParse(input).success) throw new Error("Example pipeline failure");
    if (scenario.id === "rabbit-hole-title") return { title: "Life in a tide pool", trace };
    if (scenario.id === "rabbit-hole-refine")
      return { refinedQuestion: "How does measurement change a quantum state?", trace };

    return {
      branches: [
        { id: "trust", label: "Distributed trust", shortDescription: "How can independent participants agree on a shared history without a central authority?" },
        { id: "networks", label: "Federated networks", shortDescription: "How do these networks coordinate?" },
      ],
      trace,
    };
  };
}

renderSandboxPage(SandboxPlatformPage);
