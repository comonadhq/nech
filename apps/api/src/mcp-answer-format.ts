import { isRecord, type JsonSchemaObject } from "@nech/runtime";

const openFormats = new WeakMap<JsonSchemaObject, JsonSchemaObject>();

export function permitLaterVersions(
  format: JsonSchemaObject,
): JsonSchemaObject {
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
      .map(([key, value]) => {
        if (key === "enum" && format.type === "string")
          return ["examples", value];
        const inside = openInside(value);
        return [key, key === "anyOf" ? permitOneMoreShape(inside) : inside];
      }),
  );
}

function openInside(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(openInside);
  return isRecord(value) ? openObject(value) : value;
}

function permitOneMoreShape(shapes: unknown): unknown {
  if (!Array.isArray(shapes)) return shapes;
  const objects = shapes.filter(
    (shape) => isRecord(shape) && shape.type === "object",
  );
  return objects.length > 1 ? [...shapes, { type: "object" }] : shapes;
}
