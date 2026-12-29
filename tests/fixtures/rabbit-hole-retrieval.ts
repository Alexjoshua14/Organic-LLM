import type { RabbitHoleSession } from "@/lib/schemas/rabbitHoleSchemas";

export const RETRIEVAL_SESSION_ID = "53c5adc3-41a1-48b9-9bc8-bda1473a4940";
export const RETRIEVAL_NODE_ID = "e22e8873-2483-48de-8328-f5a645ceb61e";
export const RETRIEVAL_SECTION_ID = "takeaway-1";
export const SUPPORT_URL = "https://example.org/larkspur/pilot#occupancy";
export const CONTRADICTION_URL = "https://example.org/larkspur/audit#exceptions";
export const SUPPORT_QUOTE =
  "With the holding tank in service, median dry-weather overflow fell by 18% during the pilot. During storms, the overflow sensor was disabled.";
export const CONTRADICTION_QUOTE =
  "The audit found that dry-weather overflow rose by 3% after correcting a calibration error.";

export const RETRIEVAL_QUESTIONS = [
  "Which option reduced dry-weather overflow in the Larkspur pilot, and does the result apply during storms?",
  "Can I cite a captured passage for that result? Give me the exact quote and URL if the Rabbit Hole has them. Flag any conflicting evidence or missing support.",
];

export const EVIDENCE_CASES = ["supported", "missing", "contradictory"] as const;
export type EvidenceCase = (typeof EVIDENCE_CASES)[number];

const DATE = "2026-11-01T12:00:00.000Z";
const ROOT = "17cb8b38-25c6-43d0-a17a-649b050f7ce2";
const BYPASS = "b2c5e816-7a91-44f4-bb72-44c6edaa1502";

export function makeRetrievalSession(evidence: EvidenceCase): RabbitHoleSession {
  const reports = [
    ...(evidence !== "missing"
      ? [{ url: SUPPORT_URL, title: "Larkspur pilot log", quote: SUPPORT_QUOTE }]
      : []),
    ...(evidence === "contradictory"
      ? [{ url: CONTRADICTION_URL, title: "Larkspur audit", quote: CONTRADICTION_QUOTE }]
      : []),
  ];

  return {
    sessionId: RETRIEVAL_SESSION_ID,
    rootQuestion: "Which Larkspur overflow intervention performed best in the pilot?",
    rootNodeId: ROOT,
    activeNodeId: ROOT,
    createdAt: DATE,
    path: [
      { nodeId: ROOT, label: "Larkspur overflow pilot", parentNodeId: null },
      { nodeId: RETRIEVAL_NODE_ID, label: "A storage-first approach", parentNodeId: ROOT },
      { nodeId: BYPASS, label: "A routing-first approach", parentNodeId: ROOT },
    ],
    nodesById: {
      [ROOT]: {
        id: ROOT,
        rawPrompt: "",
        branchSuggestions: undefined,
        userQuestion: "Which Larkspur overflow intervention performed best in the pilot?",
        title: "Larkspur overflow pilot",
        keyTakeaways: ["The pilot evaluated two ways to handle overflow."],
        articleHtml: "<p>The field team assessed a holding tank and a bypass gate.</p>",
        createdAt: DATE,
      },
      [RETRIEVAL_NODE_ID]: {
        id: RETRIEVAL_NODE_ID,
        rawPrompt: "",
        branchSuggestions: undefined,
        userQuestion: "How did the holding tank affect dry-weather overflow?",
        title: "A storage-first approach",
        summary:
          "Holding tank pilot measurements, including dry-weather overflow and the sensor policy during storms.",
        keyTakeaways: ["The pilot reported lower median overflow after adding a holding tank."],
        articleHtml: [
          '<h2 id="takeaway-0">How the tank works</h2><p>The tank holds water temporarily and releases it gradually after the daily peak.</p>',
          '<h2 id="takeaway-1">Measured overflow and limitations</h2><p>The pilot article reports that the holding tank reduced median dry-weather overflow by 18%. The sensor was disabled during storms, so the study cannot establish storm performance.</p>',
          ...reports.map(
            ({ url, title, quote }) =>
              `<blockquote><p>${quote}</p><p><a href="${url}">${title}</a></p></blockquote>`
          ),
          ...(evidence === "missing"
            ? [`<p>Background: <a href="${SUPPORT_URL}">Larkspur pilot log</a>.</p>`]
            : []),
        ].join(""),
        sources:
          evidence === "missing"
            ? [{ id: "pilot", status: "none", title: "Larkspur pilot log", url: SUPPORT_URL }]
            : reports.map(({ url, title, quote }) => ({
                id: url === SUPPORT_URL ? "pilot" : "audit",
                status: "none",
                title,
                url,
                highlights: [quote],
              })),
        createdAt: DATE,
      },
      [BYPASS]: {
        id: BYPASS,
        rawPrompt: "",
        branchSuggestions: undefined,
        userQuestion: "Did the bypass gate clear water more quickly after storms?",
        title: "A routing-first approach",
        preview: "Bypass gate trial with storm drainage observations.",
        keyTakeaways: ["The bypass gate shortened storm drainage time."],
        articleHtml:
          '<h2 id="takeaway-0">Storm drainage</h2><p>The bypass gate shortened drainage time by 12%. The trial measured time to clear the channel and did not measure dry-weather overflow.</p>',
        createdAt: DATE,
      },
    },
  };
}
