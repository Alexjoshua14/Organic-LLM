import { getStrataCreateSystemPrompt } from "./strata-create";

export function getStrataUpdateSystemPrompt(
  args: Parameters<typeof getStrataCreateSystemPrompt>[0]
): string {
  return `${getStrataCreateSystemPrompt(args)}

Revise the previous draft using the current sources as the authority. The delta is a partial guide.
Retain material that still holds, remove stale claims and apply the author's latest preferences.`;
}
