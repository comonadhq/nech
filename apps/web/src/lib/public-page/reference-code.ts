import { PUBLIC_PATHS, publicDocument } from "../../content/registry";
import { shownCodes } from "./reference";

const CODES = new Map<string, readonly string[]>();

for (const path of PUBLIC_PATHS)
  for (const block of publicDocument(path).blocks) {
    if (block.kind !== "reference") continue;
    for (const { id, schema } of block.entries) {
      if (schema.kind === "page") continue;
      if (CODES.has(id)) throw new Error(`Two schemas have the id ${id}`);
      CODES.set(id, shownCodes(schema));
    }
  }

export function writtenCode(id: string, part: number): string {
  const code = CODES.get(id)?.[part];
  if (code === undefined)
    throw new Error(`No schema has the id ${id} and the part ${part}`);
  return code;
}
