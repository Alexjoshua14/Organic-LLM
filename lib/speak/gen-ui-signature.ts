import { z } from "zod";

import { GenUIBlockSchema, type GenUIBlockType } from "@/lib/schemas/gen-ui";

/**
 * Compact field signatures for gen-UI blocks, generated from the same zod schemas that validate
 * them, so the shape the voice model is told cannot drift from the shape the server accepts.
 *
 * Speak's Realtime tool cannot carry the full block union (~26k characters of JSON Schema on
 * every session), and prose guidance alone left shapes out: recipe ingredients are objects, a
 * shopping-list group is `category`. One line per type costs a few hundred tokens instead.
 *
 * Example: `answer-card: {title: str, tldr: str, keyPoints: str[1-7], sections?: {heading: str, body: str}[≤10]}`
 */

type JsonSchema = {
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema | false;
  prefixItems?: JsonSchema[];
  minItems?: number;
  maxItems?: number;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  additionalProperties?: JsonSchema | boolean;
};

/** Fields every block carries; the tool description states them once. */
const ENVELOPE_KEYS = new Set(["type", "version"]);

function arrayBounds(schema: JsonSchema): string {
  const { minItems: min, maxItems: max } = schema;

  if (min !== undefined && max !== undefined) return `[${min}-${max}]`;
  if (max !== undefined) return `[≤${max}]`;
  if (min !== undefined) return `[≥${min}]`;

  return "[]";
}

function describe(schema: JsonSchema | undefined, depth: number): string {
  if (!schema) return "any";
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join("|");

  const union = schema.anyOf ?? schema.oneOf;

  if (union) return union.map((option) => describe(option, depth)).join(" | ");

  const type = Array.isArray(schema.type) ? schema.type.join("|") : schema.type;

  switch (type) {
    case "string":
      return "str";
    case "number":
    case "integer":
      return "num";
    case "boolean":
      return "bool";
    case "array": {
      if (schema.prefixItems) {
        return `[${schema.prefixItems.map((item) => describe(item, depth)).join(", ")}]`;
      }

      const item = schema.items === false ? undefined : schema.items;
      const inner = describe(item, depth);
      const wrapped = inner.includes("|") && !inner.startsWith("{") ? `(${inner})` : inner;

      return `${wrapped}${arrayBounds(schema)}`;
    }
    case "object": {
      if (!schema.properties) {
        const values =
          typeof schema.additionalProperties === "object"
            ? describe(schema.additionalProperties, depth + 1)
            : "any";

        return `{[key]: ${values}}`;
      }
      if (depth > 4) return "{…}";

      return describeObject(schema, depth + 1, new Set());
    }
    default:
      return "any";
  }
}

function describeObject(schema: JsonSchema, depth: number, skip: Set<string>): string {
  const required = new Set(schema.required ?? []);
  const fields = Object.entries(schema.properties ?? {})
    .filter(([key]) => !skip.has(key))
    // Required first: what the model must send reads before what it may add.
    .sort(([a], [b]) => Number(required.has(b)) - Number(required.has(a)))
    .map(([key, value]) => `${key}${required.has(key) ? "" : "?"}: ${describe(value, depth)}`);

  return `{${fields.join(", ")}}`;
}

const blockSchemaByType = new Map(
  GenUIBlockSchema.options.map((option) => [option.shape.type.value as GenUIBlockType, option])
);

/** One line: `type: {required…, optional?…}`. Throws for a type that is not a gen-UI block. */
export function genUiBlockSignature(type: GenUIBlockType): string {
  const schema = blockSchemaByType.get(type);

  if (!schema) throw new Error(`Unknown gen-UI block type: ${type}`);

  // `input` describes what the parser accepts; `output` would mark defaulted fields required.
  const json = z.toJSONSchema(schema, { unrepresentable: "any", io: "input" }) as JsonSchema;

  return `${type}: ${describeObject(json, 1, ENVELOPE_KEYS)}`;
}

export function genUiBlockSignatures(types: readonly GenUIBlockType[]): string {
  return types.map(genUiBlockSignature).join("\n");
}
