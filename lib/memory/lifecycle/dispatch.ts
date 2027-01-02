import "server-only";

import type { MemoryFence } from "./state";

import { memoryStillCurrent } from "./authority";
import { MemoryConflict } from "./state";

/** SDK retries can re-send the same personal prompt without calling prepareStep.
 * A fresh attempt must re-enter the authority after the asynchronous budget check. */
export function guardMemoryDispatch<T extends { prepareStep(): Promise<unknown> }>(
  owner: string,
  fence: Pick<MemoryFence, "generation">,
  hooks: T,
  current = memoryStillCurrent
) {
  return {
    ...hooks,
    maxRetries: 0,
    async prepareStep() {
      await hooks.prepareStep();
      if (!(await current(owner, fence))) throw new MemoryConflict();

      return {};
    },
  };
}
