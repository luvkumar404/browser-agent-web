import { z } from "zod";

// Model-supplied schemas are data. Keep recursion bounded and exclude references,
// regexes and executable or remote schema extensions.
const length = z.number().int().nonnegative();
const field = z.string().min(1).max(100).refine(key => !["__proto__", "constructor", "prototype"].includes(key));
const base = { title: z.string().max(200).optional(), description: z.string().max(500).optional() };
function schemaAt(depth: number): z.ZodType {
  const child = depth ? z.lazy(() => schemaAt(depth - 1)) : z.never();
  const node = z.discriminatedUnion("type", [
    z.strictObject({ ...base, type: z.literal("object"), properties: z.record(field, child),
      required: z.array(field).optional(), additionalProperties: z.boolean().optional() })
      .refine(s => s.required?.every(key => Object.hasOwn(s.properties, key)) ?? true),
    z.strictObject({ ...base, type: z.literal("array"), items: child, minItems: length.optional(), maxItems: length.optional() }),
    z.strictObject({ ...base, type: z.literal("string"), enum: z.array(z.string()).min(1).optional(), minLength: length.optional(), maxLength: length.optional() }),
    z.strictObject({ ...base, type: z.enum(["number", "integer"]), minimum: z.number().optional(), maximum: z.number().optional() }),
    z.strictObject({ ...base, type: z.enum(["boolean", "null"]) }),
  ]);
  // Gemini may emit its native uppercase type names inside JSON Schema.
  return z.preprocess(value => {
    if (value && typeof value === "object" && "type" in value && typeof value.type === "string") {
      return { ...value, type: value.type.toLowerCase() };
    }
    return value;
  }, node);
}

export const extractionSchema = schemaAt(6)
  .refine(schema => JSON.stringify(schema).length <= 6000, "Extraction schema exceeds 6000 characters.");

export function validateExtraction(schema: unknown, data: unknown) {
  const checked = extractionSchema.parse(schema) as Parameters<typeof z.fromJSONSchema>[0];
  const result = z.fromJSONSchema(checked).safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`Extraction did not match the schema at ${issue.path.join(".") || "root"} (${issue.code}).`);
  }
  return result.data;
}
