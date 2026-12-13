import { expect, mock, test } from "bun:test";

import { JEV_STAGE_MODEL_MAX_STEPS } from "@/lib/jev-stage/constants";
import { JEV_FINAL_STEP_NOTICE, prepareJevStageStep } from "@/lib/jev-stage/step-completion";

const step = {
  model: "openai/gpt-6.2-astra",
  stepNumber: JEV_STAGE_MODEL_MAX_STEPS - 1,
  messages: [{ role: "user" as const, content: "Walk me through the outcome." }],
};

test("the model returned by admission survives the last-step notice", async () => {
  const prepareStep = mock(async () => ({ model: "synthetic/metered" }));
  const result = await prepareJevStageStep(step, { prepareStep });

  expect(result.model).toBe("synthetic/metered");
  expect(prepareStep).toHaveBeenCalledWith(step);
  expect(JSON.stringify(result.messages)).toContain(JEV_FINAL_STEP_NOTICE);
});

test("a stopped budget cannot be bypassed by final-step guidance", async () => {
  const prepareStep = async () => {
    throw new Error("spend_limit");
  };

  await expect(prepareJevStageStep(step, { prepareStep })).rejects.toThrow("spend_limit");
});
