import { z } from "zod";

const page = z.object({ title: z.string() });
const matches = z.object({ results: z.array(page) });
const saved = page.extend({ ok: z.literal(true) });
const replaced = z.object({ ok: z.literal(true), section: z.string() });
const document = page.extend({
  ok: z.literal(true),
  sections: z.array(z.object({ key: z.string(), content: z.string() })),
});
const labels = new Map([
  ["raw_text", "Sources"],
  ["refined_text", "Refined draft"],
  ["elaborated", "Synthesis"],
]);

// A tool-only turn still needs a visible result. Keep user text inert in Stage Markdown.
function excerpt(value: string) {
  const text = value
    .trim()
    .replace(/\s+/gu, " ")
    .replace(/[^\p{L}\p{M}\p{N} ,.?!’'-]/gu, " ");

  return text.length > 160 ? text.slice(0, 159) + "…" : text;
}

export function strataResultPreview(
  steps: readonly {
    toolResults: readonly { toolName: string; output: unknown }[];
    experimental_steeringMessages?: readonly unknown[];
  }[]
) {
  const start = steps.findLastIndex((step) => step.experimental_steeringMessages?.length);
  const result = steps
    .slice(Math.max(0, start))
    .flatMap((step) => step.toolResults)
    .at(-1);

  if (result?.toolName === "search_strata_pages") {
    const data = matches.safeParse(result.output).data;

    if (!data) return "";
    if (!data.results.length) return "No matching Strata pages.";

    return data.results
      .slice(0, 5)
      .map(({ title }) => "• " + excerpt(title))
      .join("\n\n");
  }
  if (result?.toolName === "create_strata_page" || result?.toolName === "rename_strata_page") {
    const data = saved.safeParse(result.output).data;

    if (!data) return "";
    const action = result.toolName === "create_strata_page" ? "Created" : "Renamed";

    return action + " Strata page “" + excerpt(data.title) + "”.";
  }
  if (result?.toolName === "replace_strata_section") {
    const data = replaced.safeParse(result.output).data;

    return data ? "Saved " + (labels.get(data.section) ?? "Strata settings") + "." : "";
  }
  if (result?.toolName === "save_strata_source")
    return z.object({ ok: z.literal(true), sourceId: z.uuid() }).safeParse(result.output).success
      ? "Saved the source note."
      : "";
  if (result?.toolName !== "read_strata_page") return "";
  const data = document.safeParse(result.output).data;

  if (!data) return "";

  const sections = data.sections.flatMap(({ key, content }) => {
    const label = labels.get(key);

    return label && content.trim() ? [label + " — " + excerpt(content)] : [];
  });

  return [excerpt(data.title), ...sections].join("\n\n");
}
