import type { IntegrationOperationDefinition, JsonSchema } from "./contracts.ts";

function matches(value: unknown, schema: JsonSchema): boolean {
  if (schema.enum && !schema.enum.some((candidate) => candidate === value)) return false;

  switch (schema.type) {
    case "object": {
      if (!value || typeof value !== "object" || Array.isArray(value)) return false;
      const record = value as Record<string, unknown>;
      if (schema.required?.some((key) => !Object.hasOwn(record, key))) return false;
      if (schema.additionalProperties === false && Object.keys(record).some((key) => !schema.properties?.[key])) return false;
      return Object.entries(record).every(([key, item]) => {
        const property = schema.properties?.[key];
        return property ? matches(item, property) : schema.additionalProperties !== false;
      });
    }
    case "array":
      return Array.isArray(value) && (!schema.items || value.every((item) => matches(item, schema.items!)));
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isSafeInteger(value);
    case "boolean":
      return typeof value === "boolean";
  }
}

export function validateOperationInput(operation: IntegrationOperationDefinition, input: unknown) {
  return matches(input, operation.inputSchema);
}
