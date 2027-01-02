import type { ToolSet } from "ai";
import type { StrataAccess } from "./access";
import type { StrataDeps } from "./deps";

import { strataDeps } from "./deps";
import { createReadTools } from "./read-tools";
import { createWriteTools } from "./write-tools";
import { strataInstructions } from "./instructions";

export function createStrataToolset({
  sbUserId,
  access,
  deps = strataDeps,
}: {
  sbUserId: string;
  access: StrataAccess;
  deps?: StrataDeps;
}) {
  const tools: ToolSet = { ...createReadTools(sbUserId, deps) };

  if (access.kind === "choice") {
    const name = access.proposal.name;

    tools[name] = createWriteTools(sbUserId, access, deps)[name];
  } else if (
    access.kind === "chat" ||
    (access.kind === "assignment" && access.access === "write")
  ) {
    Object.assign(tools, createWriteTools(sbUserId, access, deps));
  }

  return {
    tools,
    instructions: strataInstructions(tools, access.kind === "assignment", access.kind === "choice"),
  };
}
