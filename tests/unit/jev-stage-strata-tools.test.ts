import { expect, spyOn, test } from "bun:test";

import * as strata from "@/data/supabase/strata";
import { createJevAppTools } from "@/lib/jev-stage/app-tools";
import { strataResultPreview } from "@/lib/jev-stage/strata-result";
import * as ergon from "@/lib/llm/ergon-config";
import { buildStrataPageDefaults } from "@/lib/schemas/strata";
import { emptyStageState } from "@/lib/stage/schema";

test("Jev finds and displays owned pages without a navigation tool or a route", async () => {
  const pageId = crypto.randomUUID();
  const ownerId = crypto.randomUUID();
  const doc = buildStrataPageDefaults(pageId, "Tides", ownerId);
  doc.page.revision = 7;
  doc.sections.refined_text.content = "A sheltered pool.";
  const connection = spyOn(ergon, "startErgonConnectionSnapshot").mockResolvedValue(null);
  const list = spyOn(strata, "listStrataPages").mockResolvedValue([doc.page]);
  const get = spyOn(strata, "getStrataPageById").mockResolvedValue(doc);

  try {
    const tools = await createJevAppTools(ownerId, emptyStageState());
    const options = { toolCallId: "synthetic", messages: [], context: {} };
    expect(tools.navigate_to_strata_page).toBeUndefined();
    for (const name of ["create_strata_page", "rename_strata_page", "replace_strata_section"]) {
      expect(tools[name]?.execute).toBeDefined();
    }
    const search = await tools.search_strata_pages!.execute!({ query: "tide", limit: 5 }, options);
    expect(list).toHaveBeenCalledWith({ ownerId });
    expect(
      strataResultPreview([{ toolResults: [{ toolName: "search_strata_pages", output: search }] }])
    ).toBe("• Tides");
    const read = tools.read_strata_page!.execute!;
    const output = await read({ pageId, section: "refined_text" }, options);
    expect(output).toEqual({
      ok: true,
      title: "Tides",
      revision: 7,
      sections: [{ key: "refined_text", content: "A sheltered pool." }],
    });
    expect(
      strataResultPreview([{ toolResults: [{ toolName: "read_strata_page", output }] }])
    ).toContain("Refined — A sheltered pool.");
    get.mockResolvedValue(buildStrataPageDefaults(pageId, "Another page", "other"));
    expect(await read({ pageId }, options)).toEqual({ ok: false, error: "Strata page not found." });
  } finally {
    get.mockRestore();
    list.mockRestore();
    connection.mockRestore();
  }
});
