import { z } from "zod";

import { formatMeasureValue, MeasureToneSchema } from "./measure";
import { PlanStepStatusSchema } from "./plan-timeline";
import { GEN_UI_VERSION } from "./shared";

const MAX_ROOT_NODES = 12;
const MAX_DISCLOSURE_NODES = 5;
const MAX_TOTAL_NODES = 24;
const MAX_LIST_ITEMS = 12;
const MAX_SCALE_ROWS = 8;
const MAX_FALLBACK_LENGTH = 1_200;
const MAX_COMPOSITION_BYTES = 12_000;

const label = z.string().trim().min(1).max(120);
const body = z.string().trim().min(1).max(800);
const scaleNumber = z.number().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const httpsSource = z
  .string()
  .max(700)
  .regex(/^https:\/\/[^\s<>\\]+$/i)
  .url()
  .refine((value) => {
    try {
      const url = new URL(value);

      return !url.username && !url.password;
    } catch {
      return false;
    }
  }, "Expected an HTTPS source without credentials");

function primitive<Schema extends z.ZodType>(schema: Schema, usage: string) {
  return { schema: schema.describe(usage), usage };
}

const scaleRow = z.strictObject({
  label,
  value: scaleNumber.optional(),
  range: z.tuple([scaleNumber, scaleNumber]).optional(),
  tone: MeasureToneSchema.optional(),
});

const leaves = {
  heading: primitive(
    z.strictObject({ kind: z.literal("heading"), text: label }),
    "Name a subsection when it needs a heading."
  ),
  text: primitive(
    z.strictObject({ kind: z.literal("text"), text: body }),
    "State a finding or provide a short explanation in plain text."
  ),
  list: primitive(
    z.strictObject({
      kind: z.literal("list"),
      ordered: z.boolean().optional(),
      items: z
        .array(
          z.strictObject({
            label,
            status: PlanStepStatusSchema.optional(),
            detail: body.optional(),
          })
        )
        .min(1)
        .max(MAX_LIST_ITEMS),
    }),
    `items [{label, status?, detail?}] (1–${MAX_LIST_ITEMS}). Use ordered for sequences. Use status (${PlanStepStatusSchema.options.join(", ")}) only for work status.`
  ),
  scale: primitive(
    z
      .strictObject({
        kind: z.literal("scale"),
        title: label,
        domain: z.strictObject({ min: scaleNumber, max: scaleNumber }),
        unit: z.string().max(12).optional(),
        rows: z.array(scaleRow).min(1).max(MAX_SCALE_ROWS),
      })
      .superRefine(({ domain, rows }, ctx) => {
        const { min, max } = domain;

        if (max <= min) {
          ctx.addIssue({
            code: "custom",
            path: ["domain"],
            message: "Expected a finite increasing scale",
          });
        }
        rows.forEach(({ value, range }, index) => {
          if (value === undefined && !range) {
            ctx.addIssue({
              code: "custom",
              path: ["rows", index],
              message: "Expected value or range",
            });
          }
          if (value !== undefined && (value < min || value > max)) {
            ctx.addIssue({
              code: "custom",
              path: ["rows", index, "value"],
              message: "Value must be on the scale",
            });
          }
          if (
            range &&
            (range[0] > range[1] ||
              range[0] < min ||
              range[1] > max ||
              (value !== undefined && (value < range[0] || value > range[1])))
          ) {
            ctx.addIssue({
              code: "custom",
              path: ["rows", index, "range"],
              message:
                "Range must be ordered, on the scale, and contain the point estimate if supplied",
            });
          }
        });
      }),
    `Compare up to ${MAX_SCALE_ROWS} numeric rows. Give \`title\`, \`domain\` {min, max} with min < max, optional \`unit\` (≤12 chars) and rows [{label, value?, range?, tone?}] with no \`id\`. Each row needs a value, a range [low, high] or both, inside the domain; a range contains its value, the point estimate.`
  ),
  source: primitive(
    z.strictObject({ kind: z.literal("source"), label, url: httpsSource }),
    "Link to a verified HTTPS source using a descriptive label."
  ),
};

const leafSchemas = [
  leaves.heading.schema,
  leaves.text.schema,
  leaves.list.schema,
  leaves.scale.schema,
  leaves.source.schema,
] as const;

const disclosure = primitive(
  z.strictObject({
    kind: z.literal("disclosure"),
    label,
    children: z.array(z.discriminatedUnion("kind", leafSchemas)).min(1).max(MAX_DISCLOSURE_NODES),
  }),
  `Group up to ${MAX_DISCLOSURE_NODES} supporting nodes under an expandable label. Label it with what it holds ("Evidence", "Activity"), not an action. Disclosures cannot nest.`
);

const compositionNode = z.discriminatedUnion("kind", [...leafSchemas, disclosure.schema]);

export const CompositionBlockSchema = z
  .strictObject({
    type: z.literal("composition"),
    version: GEN_UI_VERSION,
    title: label,
    nodes: z.array(compositionNode).min(1).max(MAX_ROOT_NODES),
    fallback: z
      .string()
      .trim()
      .min(1)
      .max(MAX_FALLBACK_LENGTH)
      .describe(
        "A self-contained plain-text summary of the result if the composition cannot render."
      ),
  })
  .superRefine((block, ctx) => {
    const count = block.nodes.reduce(
      (total, node) => total + 1 + (node.kind === "disclosure" ? node.children.length : 0),
      0
    );

    if (count > MAX_TOTAL_NODES) {
      ctx.addIssue({
        code: "custom",
        path: ["nodes"],
        message: `Use at most ${MAX_TOTAL_NODES} nodes total`,
      });
    }
    if (new TextEncoder().encode(JSON.stringify(block)).length > MAX_COMPOSITION_BYTES) {
      ctx.addIssue({
        code: "custom",
        message: `Composition exceeds ${MAX_COMPOSITION_BYTES} bytes`,
      });
    }
  });

export type CompositionBlock = z.infer<typeof CompositionBlockSchema>;
export type CompositionNode = CompositionBlock["nodes"][number];

/** When to compose at all; the first part of the guidance, and its own section in the Gen UI Lab. */
export const COMPOSITION_WHEN_GUIDANCE = [
  "Use a composition (render_gen_ui type composition) when no single type fits because the answer mixes two or more structures, such as a status list with a readiness scale, or an estimate with the sources behind it.",
  "Not for: answers one type covers (measure, plan-timeline, decision-matrix, answer-card and the rest), a single list or single scale (Markdown or measure), or prose that reads fine as Markdown.",
  'Example: "Where is hiring at: which roles are open or filled, and how strong is each shortlist on a 0–10 score?"',
].join("\n");

export const COMPOSITION_TOOL_GUIDANCE = [
  COMPOSITION_WHEN_GUIDANCE,
  `How: type "composition", version 1, a \`title\`, ordered \`nodes\` and a plain-text \`fallback\` (≤${MAX_FALLBACK_LENGTH} chars) that answers on its own. At most ${MAX_ROOT_NODES} top-level nodes, ${MAX_TOTAL_NODES} in all, and ${MAX_COMPOSITION_BYTES} UTF-8 bytes. Every object is strict: extra fields fail. Headings and labels ≤120 chars, text ≤800.`,
  ...Object.entries({ ...leaves, disclosure }).map(([kind, entry]) => `- ${kind}: ${entry.usage}`),
  "Put the main result in a top-level node, not inside a disclosure; compact views show only top-level nodes. All strings are plain text: no Markdown, HTML or code fences. Use only verified values and source URLs.",
].join("\n");

// Plain text must remain text when copied or handed to the Markdown renderer.
function markdownText(text: string): string {
  return text.replace(/[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g, "\\$&");
}

function nodeToMarkdown(node: CompositionNode): string {
  switch (node.kind) {
    case "heading":
      return `### ${markdownText(node.text)}`;
    case "text":
      return markdownText(node.text);
    case "list":
      return node.items
        .map((item, index) => {
          const marker = node.ordered ? `${index + 1}.` : "-";
          const status = item.status ? ` (${item.status})` : "";
          const detail = item.detail ? ` — ${markdownText(item.detail)}` : "";

          return `${marker} ${markdownText(item.label)}${status}${detail}`;
        })
        .join("\n");
    case "scale": {
      const format = (value: number) => markdownText(formatMeasureValue(value, node.unit));
      const rows = node.rows.map(({ label, value, range }) => {
        const point = value === undefined ? "" : format(value);
        const band = range ? `${format(range[0])}–${format(range[1])}` : "";

        return `- ${markdownText(label)}: ${band || point}${band && point ? ` (${point} point estimate)` : ""}`;
      });

      return [`### ${markdownText(node.title)}`, "", ...rows].join("\n");
    }
    case "source":
      return `[${markdownText(node.label)}](<${node.url}>)`;
    case "disclosure":
      return [`### ${markdownText(node.label)}`, ...node.children.map(nodeToMarkdown)].join("\n\n");
  }
}

export function compositionToMarkdown(block: CompositionBlock): string {
  return [`## ${markdownText(block.title)}`, ...block.nodes.map(nodeToMarkdown)].join("\n\n");
}

/** Recover only the bounded plain-text field. Invalid nodes never reach the renderer. */
export function compositionFallbackMarkdown(raw: Record<string, unknown>): string {
  const fallback =
    typeof raw.fallback === "string" ? raw.fallback.slice(0, MAX_FALLBACK_LENGTH).trim() : "";

  return fallback ? markdownText(fallback) : "_Structured response unavailable._";
}
