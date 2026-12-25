import {
  canActAsParticipant,
  matchEarlierApproval,
  type AiSetupClient,
  type ClientApproval,
  type ConnectionSummaryDto,
} from "@nech/contracts";
import { parseActiveWorkspaceCookie } from "./active-workspace";
import {
  listConnectionApprovals,
  listConnections,
  listWorkspaces,
  loadShell,
} from "./api-client";
import {
  describeExistingAi,
  listOwnAisOfSameApp,
  type EarlierAi,
  type OAuthWorkspaceOption,
  type SameAppAi,
} from "./oauth-consent-model";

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

type LastMessages = ReadonlyMap<string, string | null>;

const LAST_MESSAGES_LIMIT_MS = 1_500;

async function readLastMessages(
  accessToken: string,
  workspaceId: string,
): Promise<LastMessages | null> {
  const shell = await loadShell(
    accessToken,
    workspaceId,
    { includeDirectory: true, messageLimit: 1 },
    { signal: AbortSignal.timeout(LAST_MESSAGES_LIMIT_MS) },
  );
  if (!shell.ok) return null;
  return new Map(
    shell.data.participants.flatMap(({ participantId, directory }) =>
      directory === undefined ? [] : [[participantId, directory.lastMessageAt]],
    ),
  );
}

export interface LoadOAuthWorkspacesDeps {
  readonly listWorkspaces: typeof listWorkspaces;
  readonly listConnections: typeof listConnections;
  readonly listConnectionApprovals: typeof listConnectionApprovals;
  readonly readLastMessages: typeof readLastMessages;
}

const DEFAULT_DEPS: LoadOAuthWorkspacesDeps = {
  listWorkspaces,
  listConnections,
  listConnectionApprovals,
  readLastMessages,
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

function findNewestApproval(
  approvals: readonly ClientApproval[],
  connectionId: string,
): ClientApproval | undefined {
  return approvals
    .filter((approval) => approval.connectionId === connectionId)
    .sort((a, b) => b.approvedAt.localeCompare(a.approvedAt))
    .at(0);
}

async function describeSameApp(
  connections: readonly ConnectionSummaryDto[],
  approvals: readonly ClientApproval[],
  read: () => Promise<LastMessages | null>,
): Promise<readonly SameAppAi[]> {
  if (connections.length === 0) return [];
  const lastMessages = await read();
  const nowMs = Date.now();
  return connections.map(
    ({ connectionId, participantId, participantDisplayName, provider }) => ({
      connectionId,
      participantId,
      name: participantDisplayName,
      provider,
      note: describeExistingAi({
        lastMessageAt: lastMessages?.get(participantId),
        approval: findNewestApproval(approvals, connectionId),
        nowMs,
      }),
    }),
  );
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
      const mcpConnections = connections.ok
        ? connections.data.connections.filter(
            (conn) =>
              conn.status === "active" &&
              conn.transport === "mcp" &&
              conn.participantKind !== "external_contact" &&
              canActAsParticipant(ws, conn),
          )
        : [];
      const earlierApprovals = approvals.ok ? approvals.data.approvals : [];
      const sameApp = await describeSameApp(
        earlier.kind === "same_client"
          ? []
          : listOwnAisOfSameApp(client, {
              personId: ws.participantId,
              connections: mcpConnections,
              approvals: earlierApprovals,
            }),
        earlierApprovals,
        () => deps.readLastMessages(accessToken, ws.workspaceId),
      );
      const takenNames = [
        ...(connections.ok ? connections.data.connections : [])
          .filter(
            ({ ownerParticipantId }) => ownerParticipantId === ws.participantId,
          )
          .map(({ participantDisplayName }) => participantDisplayName),
        ...earlierApprovals.map(
          ({ participantDisplayName }) => participantDisplayName,
        ),
      ];
      return {
        workspaceId: ws.workspaceId,
        workspaceSlug: ws.workspaceSlug,
        workspaceName: ws.workspaceName,
        role: ws.role,
        mcpConnections,
        earlier,
        sameApp,
        takenNames,
      };
    }),
  );
  return putPreselectedFirst(options, activeWorkspaceCookie);
}
