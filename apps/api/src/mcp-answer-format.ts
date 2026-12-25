import { isRecord, type JsonSchemaObject } from "@nech/runtime";

const openFormats = new WeakMap<JsonSchemaObject, JsonSchemaObject>();

export function permitNewFields(format: JsonSchemaObject): JsonSchemaObject {
  const known = openFormats.get(format);
  if (known !== undefined) return known;
  const open = openObject(format);
  openFormats.set(format, open);
  return open;
}

function openObject(format: JsonSchemaObject): JsonSchemaObject {
  return Object.fromEntries(
    Object.entries(format)
      .filter(
        ([key, value]) => key !== "additionalProperties" || value !== false,
      )
      .map(([key, value]) => [key, openInside(value)]),
  );
}

function openInside(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(openInside);
  return isRecord(value) ? openObject(value) : value;
}
