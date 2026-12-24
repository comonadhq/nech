import { PUBLIC_PATHS, publicDocument } from "../../content/registry";
import { schemaCode } from "./reference";

const CODES = new Map<string, string>();

for (const path of PUBLIC_PATHS)
  for (const block of publicDocument(path).blocks) {
    if (block.kind !== "reference") continue;
    for (const { id, schema } of block.entries) {
      if (schema.kind !== "inline") continue;
      if (CODES.has(id)) throw new Error(`Two schemas have the id ${id}`);
      CODES.set(id, schemaCode(schema.value));
    }
  }

export function writtenCode(id: string): string {
  const code = CODES.get(id);
  if (code === undefined) throw new Error(`No schema has the id ${id}`);
  return code;
}
