import { writeFileSync } from "node:fs";
import {
  buildOpenApiDocument,
  withPathParameters,
} from "../apps/api/src/openapi";
import {
  createAppRouter,
  isMcpProjectedMeta,
  listProjectedDoors,
} from "../apps/api/src/router";
import { CLI_OPERATIONS } from "../packages/sdk/cli/src/operations";

export function renderDocsReference(): string {
  const doors = listProjectedDoors(createAppRouter());
  const openapi = withPathParameters(buildOpenApiDocument(doors), doors);
  const mcpTools = doors.flatMap(({ meta }) => {
    if (!isMcpProjectedMeta(meta)) return [];
    return [
      {
        name: meta.mcp.name,
        description: meta.mcp.description,
        scope:
          meta.access === "participant"
            ? [meta.scope, ...(meta.alsoRequires ?? [])]
            : [meta.access],
        inputSchema: {
          type: "object",
          ...(meta.mcp.inputJsonSchema ?? meta.contract.inputJsonSchema),
        },
      },
    ];
  });
  return `export const REFERENCE = ${JSON.stringify({ openapi, mcpTools, cliOperations: CLI_OPERATIONS }, null, 2)};\n`;
}

if (import.meta.main) {
  writeFileSync(
    new URL("../apps/web/src/lib/reference.generated.ts", import.meta.url),
    renderDocsReference(),
  );
  const { writePageDates } = await import("./page-dates");
  const { writeMergedPullRequests } = await import("./merged-pull-requests");
  writePageDates();
  writeMergedPullRequests();
}
