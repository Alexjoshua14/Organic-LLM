import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { DEFAULT_ERGON_MARK, ErgonMark } from "@/components/ergon/ErgonMark";
import { ErgonTaskResult } from "@/components/ergon/ErgonTaskResult";

test("Ergon marks inherit ink and leave the accessible name to the label", () => {
  const marks = (["arc", "fold", "rise"] as const).map((variant) =>
    renderToStaticMarkup(<ErgonMark className="size-3" variant={variant} />)
  );

  expect(new Set(marks).size).toBe(3);
  for (const mark of marks) {
    expect(mark).toContain('aria-hidden="true"');
    expect(mark).toContain('stroke="currentColor"');
  }
});

test("empty Ergon results use the compact default mark", () => {
  const result = renderToStaticMarkup(
    <ErgonTaskResult output={{ kind: "ergon-tasks", action: "listed", tasks: [] }} />
  );

  expect(result).toContain(
    renderToStaticMarkup(<ErgonMark className="size-3" variant={DEFAULT_ERGON_MARK} />)
  );
});
