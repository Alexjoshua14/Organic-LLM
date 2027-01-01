import { buildStrataPageDefaults } from "@/lib/schemas/strata";
import { newSource } from "@/lib/strata/editor-sources";
import { buildCorpusFromTextSources, setTextSourcesInContentJson } from "@/lib/strata/text-sources";

export const SAMPLE_STRATA_NOTE_ID = "6c721a9b-c196-45b6-afbd-ec9d546a4e20";

/** A new in-memory notebook for each example. Never resolve a gallery reference against storage. */
export function sampleStrataPage() {
  const page = buildStrataPageDefaults("local-gallery", "Garden field notes");
  const sources = [
    newSource(
      "user_text",
      "West bed at noon",
      "The west bed was still damp at noon. Bees were already on the thyme. The seedlings by the stone wall looked thirsty."
    ),
    newSource(
      "user_text",
      "Friday’s experiment",
      "Try a thin layer of mulch on half the wall bed. Check the soil at noon before watering."
    ),
    newSource(
      "user_text",
      "Open question",
      "Does the wall stay warm after sunset? Bring a thermometer next time."
    ),
  ];

  sources[1]!.id = SAMPLE_STRATA_NOTE_ID;
  page.sections.raw_text.content = buildCorpusFromTextSources(sources);
  page.sections.raw_text.contentJson = setTextSourcesInContentJson(null, sources);
  page.sections.refined_text.content =
    "## Field observations\n\nThe west bed held moisture through noon. Bees visited the thyme. Seedlings near the stone wall showed signs of water stress.\n\n## Next visit\n\nTest a thin layer of mulch on half the wall bed. Compare soil moisture at noon. Measure the temperature near the wall after sunset.";
  page.sections.elaborated.content =
    "## Two beds, two watering schedules\n\nThe west bed was still damp when seedlings by the wall began to wilt. The wall may be holding heat after sunset. A thermometer reading could help explain the difference.\n\n### Friday’s experiment\n\nMulch half the wall bed. Compare the soil on both sides at noon before watering.";
  page.sections.design_instructions.content = "Keep observations and next steps separate.";
  page.sections.ai_instructions.content = "Use plain language and flag open questions.";

  return page;
}
