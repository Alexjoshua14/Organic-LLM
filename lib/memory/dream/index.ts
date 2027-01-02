import type { DreamReview } from "./types";

import { discoverChangedGroups, type DreamInput } from "./discovery";
import { localReview } from "./review";

export type { DreamInput } from "./discovery";
export type { DreamMemory, DreamProposal, DreamReview } from "./types";

/**
 * The owner-facing pass. Caller resolves one authorized, current snapshot and
 * must recheck its generation before showing suggestions. No model adapter,
 * persister, delete operation or apply operation is accepted here.
 */
export function reviewChangedMemories(input: DreamInput): DreamReview {
  const { groups, omittedGroups } = discoverChangedGroups(input);

  return {
    groupsConsidered: groups.length,
    omittedGroups,
    proposals: groups.map(localReview).filter((proposal) => proposal !== null),
  };
}
