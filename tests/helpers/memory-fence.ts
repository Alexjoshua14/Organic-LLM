import { spyOn } from "bun:test";

import * as authority from "@/lib/memory/lifecycle/authority";
import * as derivatives from "@/lib/memory/lifecycle/derivatives";

export const initialFence = { enabled: true, generation: 0, sequence: 0 };

export function mockMemoryFence() {
  const permit = spyOn(authority, "memoryPermit").mockResolvedValue({ ...initialFence });
  const current = spyOn(authority, "memoryStillCurrent").mockImplementation(
    async (_owner, captured) => captured?.generation === 0
  );
  const stamp = spyOn(derivatives, "stampDerivative").mockResolvedValue(true);
  return {
    permit,
    current,
    stamp,
    restore() {
      permit.mockRestore();
      current.mockRestore();
      stamp.mockRestore();
    },
  };
}
