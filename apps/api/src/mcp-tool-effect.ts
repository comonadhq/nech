import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";

export const MCP_WRITE_EFFECTS = ["adds", "changes", "opens"] as const;
export type McpWriteEffect = (typeof MCP_WRITE_EFFECTS)[number];

type StatedToolHints = Required<
  Pick<ToolAnnotations, "readOnlyHint" | "destructiveHint" | "openWorldHint">
>;

const HINTS = {
  reads: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  adds: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  changes: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  opens: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
} as const satisfies Record<McpWriteEffect | "reads", StatedToolHints>;

export function toolHintsFor(
  writes: McpWriteEffect | undefined,
  { isGuest }: { readonly isGuest: boolean },
): StatedToolHints {
  if (writes === undefined) return HINTS.reads;
  return HINTS[isGuest && writes === "adds" ? "opens" : writes];
}
