import {
  canActAsParticipant,
  matchEarlierApproval,
  type AiSetupClient,
} from "@nech/contracts";
import { parseActiveWorkspaceCookie } from "./active-workspace";
import {
  listConnectionApprovals,
  listConnections,
  listWorkspaces,
} from "./api-client";
import type { EarlierAi, OAuthWorkspaceOption } from "./oauth-consent-model";

export interface LoadOAuthWorkspacesInput {
  readonly accessToken: string;
  readonly client: {
    readonly clientId: string;
    readonly clientIdKind?: "dcr" | "cimd" | undefined;
    readonly clientName: string;
    readonly redirectUri: string;
  };
  readonly activeWorkspaceCookie: string | undefined;
}

export interface LoadOAuthWorkspacesDeps {
  readonly listWorkspaces: typeof listWorkspaces;
  readonly listConnections: typeof listConnections;
  readonly listConnectionApprovals: typeof listConnectionApprovals;
}

const DEFAULT_DEPS: LoadOAuthWorkspacesDeps = {
  listWorkspaces,
  listConnections,
  listConnectionApprovals,
};

function putPreselectedFirst(
  options: readonly OAuthWorkspaceOption[],
  activeWorkspaceCookie: string | undefined,
): readonly OAuthWorkspaceOption[] {
  const lastActive = parseActiveWorkspaceCookie(activeWorkspaceCookie)
    .map((entry) =>
      options.find(
        (option) => option.workspaceId.toLowerCase() === entry.workspaceId,
      ),
    )
    .find((option) => option !== undefined);
  const preselected =
    lastActive ??
    options.find((option) => option.earlier.kind === "same_client");
  return preselected === undefined
    ? options
    : [preselected, ...options.filter((option) => option !== preselected)];
}

export async function loadOAuthWorkspaces(
  { accessToken, client, activeWorkspaceCookie }: LoadOAuthWorkspacesInput,
  deps: LoadOAuthWorkspacesDeps = DEFAULT_DEPS,
): Promise<readonly OAuthWorkspaceOption[] | null> {
  const discovered = await deps.listWorkspaces(accessToken);
  if (!discovered.ok) {
    return null;
  }
  const setupClient: AiSetupClient = {
    clientIdUri: client.clientIdKind === "cimd" ? client.clientId : null,
    clientName: client.clientName,
    redirectUri: client.redirectUri,
  };
  const options = await Promise.all(
    discovered.data.workspaces.map(async (ws) => {
      const [connections, approvals] = await Promise.all([
        deps.listConnections(accessToken, ws.workspaceId),
        deps.listConnectionApprovals(accessToken, ws.workspaceId),
      ]);
      const matched: EarlierAi = approvals.ok
        ? matchEarlierApproval(setupClient, approvals.data.approvals)
        : { kind: "unknown" };
      const earlier: EarlierAi =
        matched.kind === "none" && !connections.ok
          ? { kind: "unknown" }
          : matched;
      return {
        workspaceId: ws.workspaceId,
        workspaceSlug: ws.workspaceSlug,
        workspaceName: ws.workspaceName,
        role: ws.role,
        mcpConnections: connections.ok
          ? connections.data.connections.filter(
              (conn) =>
                conn.status === "active" &&
                conn.transport === "mcp" &&
                conn.participantKind !== "external_contact" &&
                canActAsParticipant(ws, conn),
            )
          : [],
        earlier,
      };
    }),
  );
  return putPreselectedFirst(options, activeWorkspaceCookie);
}
