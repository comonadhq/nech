import type { ConnectionSummaryDto } from "@nech/contracts";
import { listConnections, listWorkspaces } from "./api-client";

export interface OAuthWorkspaceOption {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly role: "owner" | "admin" | "member";
  readonly mcpConnections: readonly ConnectionSummaryDto[];
}

export async function loadOAuthWorkspaces(
  accessToken: string,
  deps: {
    readonly listWorkspaces?: typeof listWorkspaces;
    readonly listConnections?: typeof listConnections;
  } = {},
): Promise<readonly OAuthWorkspaceOption[] | null> {
  const discover = deps.listWorkspaces ?? listWorkspaces;
  const loadConnections = deps.listConnections ?? listConnections;
  const discovered = await discover(accessToken);
  if (!discovered.ok) {
    return null;
  }
  const options: OAuthWorkspaceOption[] = [];
  for (const ws of discovered.data.workspaces) {
    const listed = await loadConnections(accessToken, ws.workspaceId);
    const mcpConnections = listed.ok
      ? listed.data.connections.filter(
          (conn) => conn.status === "active" && conn.transport === "mcp",
        )
      : [];
    options.push({
      workspaceId: ws.workspaceId,
      workspaceSlug: ws.workspaceSlug,
      workspaceName: ws.workspaceName,
      role: ws.role,
      mcpConnections,
    });
  }
  return options;
}
