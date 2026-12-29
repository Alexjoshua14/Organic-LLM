import type { UIMessage } from "ai";

import { describe, expect, test } from "bun:test";

import { groupConnectorActivity } from "@/lib/chat/connector-activity-groups";
import { summarizeConnectorActivity } from "@/lib/chat/connector-activity-summary";

const issues = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `ATLAS-${from + index}` }));

let nextCall = 0;
const done = (name: string, input: object, output: object) =>
  ({
    type: `tool-ergon_${name}`,
    toolCallId: `call-${nextCall++}`,
    state: "output-available",
    input,
    output,
  }) as UIMessage["parts"][number];
const update = (id: string) => done("save_issue", { id }, { id });

function summary(...parts: UIMessage["parts"]) {
  const [entries] = groupConnectorActivity(parts).groupsByStartIndex.values();

  return summarizeConnectorActivity(entries!)
    .map(({ segments }) =>
      segments
        .map((segment) =>
          segment.kind === "text"
            ? segment.text
            : segment.kind === "count"
              ? segment.value
              : segment.id
        )
        .join("")
    )
    .join(", ");
}

describe("connector summary", () => {
  test("adds repeated searches together and keeps other lists separate", () => {
    expect(
      summary(
        done("list_issues", { query: "stars" }, { issues: issues(1, 10) }),
        done("list_issues", { query: "moons" }, { issues: issues(11, 10) }),
        done("list_projects", {}, { projects: Array.from({ length: 13 }, () => ({})) })
      )
    ).toBe("Found 20 issues, listed 13 projects");
  });

  test("counts an issue once when two searches return it", () => {
    expect(
      summary(
        done("list_issues", { query: "stars" }, { issues: issues(1, 10) }),
        done("list_issues", { query: "moons" }, { issues: issues(6, 10) })
      )
    ).toBe("Found 15 issues");
  });

  test("keeps a project only when every result came from it", () => {
    const inProject = (project: string, from: number) =>
      done("list_issues", { project }, { issues: issues(from, 2) });

    expect(summary(inProject("Atlas", 1), inProject("Atlas", 3))).toBe("Listed 4 issues in Atlas");
    expect(summary(inProject("Atlas", 1), inProject("Orrery", 3))).toBe("Listed 4 issues");
  });

  test("names each outcome in one line of work", () => {
    expect(
      summary(
        done("list_issue_labels", {}, { labels: [{ id: "a" }, { id: "b" }, { id: "c" }] }),
        { type: "reasoning", text: "Pick the closest label." },
        update("ATLAS-2"),
        { type: "step-start" },
        done("get_issue", { id: "ATLAS-2" }, { id: "ATLAS-2" })
      )
    ).toBe("Listed 3 issue labels, updated ATLAS-2, read ATLAS-2");
  });

  test("names a few changed tickets, then counts them", () => {
    expect(summary(update("ATLAS-1"), update("ATLAS-2"), update("ATLAS-1"))).toBe(
      "Updated ATLAS-1 and ATLAS-2"
    );
    expect(summary(...issues(1, 4).map(({ id }) => update(id)))).toBe("Updated 4 issues");
  });

  test("never folds a failed, unconfirmed or unfinished call into a total", () => {
    expect(
      summary(update("ATLAS-1"), done("save_issue", { id: "ATLAS-2" }, { error: "Refused" }), {
        type: "tool-ergon_save_issue",
        toolCallId: "lost",
        state: "input-available",
        input: { id: "ATLAS-3" },
      } as UIMessage["parts"][number])
    ).toBe("Updated ATLAS-1, couldn’t update ATLAS-2, updating ATLAS-3 · not confirmed");
  });
});
