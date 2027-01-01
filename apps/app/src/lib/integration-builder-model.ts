import {
  AGENT_PRESETS,
  AGENT_PRESETS_BY_SLUG,
  DEFAULT_INTEGRATION_CONFIG,
  buildBotUpdatePrompt,
  buildChannelIntegrationRules,
  buildMultiProjectRoutingFile,
  buildProjectIntegrationFile,
  buildProjectSetupPrompt,
  canonicalizeRepository,
  describeGrantScopes,
  describeIntegrationSummary,
  getAgentPreset,
  listMissingIntegrationScopes,
  parseChannelIntegrationRules,
  resolveAgentHarness,
  type AgentPreset,
  type ConnectionSummaryDto,
  type CredentialSummaryDto,
  type GetChannelInstructionsResponseDto,
  type IntegrationConfig,
  type IntegrationFileStyle,
  type ParticipantScopeDto,
  type ProjectTarget,
  type WorkspaceShellActiveConversationDto,
  type WorkspaceShellChannelDto,
  type WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { splitPartyName } from "./sender-person";

export type ChannelMembers = Extract<
  WorkspaceShellActiveConversationDto,
  { kind: "channel" }
>["members"];
type Channel = Pick<
  WorkspaceShellChannelDto,
  "conversationId" | "slug" | "archivedAt"
>;
export interface IntegrationClient {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly provider: string;
  readonly membership: "member" | "outside" | "preset";
  readonly preset: AgentPreset;
  readonly nickname?: string;
  readonly owner?: string | null | undefined;
}

function presetClient(preset: AgentPreset): IntegrationClient {
  return {
    id: preset.slug,
    name: preset.displayName,
    label: preset.displayName + " preset",
    provider: preset.slug,
    membership: "preset",
    preset,
  };
}

export function integrationPreset(provider: string) {
  return (
    getAgentPreset(provider) ??
    AGENT_PRESETS_BY_SLUG[resolveAgentHarness(provider)?.presetSlug ?? "custom"]
  );
}
export function integrationClients(
  members: ChannelMembers,
  participants: readonly WorkspaceShellParticipantDto[],
  viewerParticipantId: string,
  directory: readonly WorkspaceShellParticipantDto[] = participants,
) {
  const clients = new Map<string, IntegrationClient>();
  const people = new Map(participants.map((p) => [p.participantId, p]));
  const owners = new Map(directory.map((p) => [p.participantId, p.directory]));
  // The shell already excludes revoked participants and departed members.
  for (const person of [...members, ...participants]) {
    const id = person.participantId;
    if (
      person.kind !== "agent" ||
      clients.has(id) ||
      ("status" in person && person.status !== "active")
    )
      continue;
    const member = "conversationRole" in person;
    const participant = people.get(id);
    const owner = owners.get(id) ?? participant?.directory;
    const party = splitPartyName(viewerParticipantId, {
      ...person,
      ownerParticipantId: owner?.ownerParticipantId ?? null,
      ownerDisplayName: owner?.ownerDisplayName,
    });
    const name = party.name + party.person;
    const provider =
      participant?.primaryProvider ?? person.primaryProvider ?? "custom";
    const preset = integrationPreset(provider);
    clients.set(id, {
      id,
      name,
      provider,
      preset,
      nickname: person.displayName,
      owner: party.person ? owner?.ownerDisplayName : undefined,
      membership: member ? "member" : "outside",
      label:
        name +
        " @" +
        (participant?.handle ?? person.handle) +
        (member ? "" : ", Not in this channel"),
    });
  }
  return [...clients.values(), ...AGENT_PRESETS.map(presetClient)];
}

export type PromptAction = "setup" | "upgrade" | "bot";
export function defaultAction(preset: AgentPreset): PromptAction {
  return preset.category === "desktop_app" ||
    preset.category === "web_assistant"
    ? "bot"
    : "setup";
}

export function integrationRules(
  latest: GetChannelInstructionsResponseDto["latest"],
) {
  const parsed = parseChannelIntegrationRules(latest?.body);
  const config =
    parsed.kind === "managed" ? parsed.config : DEFAULT_INTEGRATION_CONFIG;
  const badge =
    parsed.kind === "unset"
      ? "Unset"
      : (parsed.kind === "managed" ? "Live" : "Custom") +
        " v" +
        latest?.version;
  return { kind: parsed.kind, config, badge };
}

export interface ProjectRow {
  readonly id: number;
  readonly conversationId: string;
  readonly repository: string;
}
export type ProjectEdit =
  | { kind: "add"; channels: readonly Channel[] }
  | { kind: "remove"; id: number }
  | { kind: "update"; id: number; change: Partial<Omit<ProjectRow, "id">> };

export function editProjects(
  rows: readonly ProjectRow[],
  edit: ProjectEdit,
): readonly ProjectRow[] {
  switch (edit.kind) {
    case "add": {
      const active = edit.channels.filter((c) => !c.archivedAt);
      const next =
        active.find(
          (c) => !rows.some((r) => r.conversationId === c.conversationId),
        ) ?? active[0];
      if (!next) return rows;
      return [
        ...rows,
        {
          id: (rows.at(-1)?.id ?? 0) + 1,
          conversationId: next.conversationId,
          repository: "",
        },
      ];
    }
    case "remove":
      return rows.length === 1 ? rows : rows.filter((r) => r.id !== edit.id);
    case "update":
      return rows.map((r) => (r.id === edit.id ? { ...r, ...edit.change } : r));
    default: {
      const neverEdit: never = edit;
      return neverEdit;
    }
  }
}

export function integrationConnection(
  connections: readonly Pick<
    ConnectionSummaryDto,
    "participantKind" | "participantId" | "status" | "connectionId" | "provider"
  >[],
  client: IntegrationClient,
) {
  const active = connections.filter(
    (c) =>
      c.participantId === client.id &&
      c.status === "active" &&
      c.participantKind === "agent",
  );
  const matches = active.filter((c) => c.provider === client.provider);
  return matches.length === 1
    ? matches[0]
    : active.length === 1
      ? active[0]
      : undefined;
}

export function knownScopes(
  credentials: readonly Pick<
    CredentialSummaryDto,
    "expiresAt" | "revokedAt" | "scopes"
  >[],
  now: number,
) {
  const current = credentials.filter(
    (c) =>
      c.revokedAt === null &&
      (c.expiresAt === null || Date.parse(c.expiresAt) > now),
  );
  const first = current[0];
  if (
    !first ||
    !current.every(
      (c) =>
        c.scopes.length === first.scopes.length &&
        c.scopes.every((s) => first.scopes.includes(s)),
    )
  )
    return undefined;
  return first.scopes;
}

function permissionName(scope: ParticipantScopeDto) {
  switch (scope) {
    case "memory:read":
      return "read shared facts";
    case "memory:write":
      return "save shared facts";
    case "channels:write":
      return "manage channels";
    case "conversations:write":
      return "manage conversations";
    case "invitations:write":
      return "invite people";
    default:
      return describeGrantScopes([scope]).join("").toLowerCase();
  }
}

interface OutputInput {
  readonly workspaceSlug: string;
  readonly workspaceId: string;
  readonly channel: Channel;
  readonly channels: readonly Channel[];
  readonly client: IntegrationClient;
  readonly config: IntegrationConfig;
  readonly action: PromptAction;
  readonly target: ProjectTarget;
  readonly fileStyle: IntegrationFileStyle;
  readonly repository: string;
  readonly rows: readonly ProjectRow[] | null;
  readonly scopes?: readonly ParticipantScopeDto[] | undefined;
}

function projectOutputs(input: OutputInput) {
  const {
    workspaceId,
    workspaceSlug,
    target,
    config,
    channel,
    channels,
    rows,
    repository,
    fileStyle,
    client,
    action,
  } = input;
  const base = { workspaceId, workspaceSlug, target, config };
  const projects = [];
  for (const row of rows ?? [
    { conversationId: channel.conversationId, repository },
  ]) {
    const choice = rows
      ? channels.find(
          (c) => c.conversationId === row.conversationId && !c.archivedAt,
        )
      : channel;
    if (!choice) throw new Error("Choose an active channel for each project.");
    if (
      (rows || row.repository.trim()) &&
      !canonicalizeRepository(row.repository).includes("/")
    )
      throw new Error("Enter a repository such as github.com/acme/offers.");
    projects.push({
      conversationId: choice.conversationId,
      channelSlug: choice.slug,
      repository: row.repository,
    });
  }
  const project = rows
    ? { ...base, projects }
    : {
        ...base,
        conversationId: channel.conversationId,
        channelSlug: channel.slug,
        repository,
        agentNickname: client.nickname,
        fileStyle,
      };
  const file =
    "projects" in project
      ? buildMultiProjectRoutingFile(project)
      : buildProjectIntegrationFile(project);
  if (action !== "bot")
    return {
      file,
      prompt: buildProjectSetupPrompt({ ...project, action }),
      promptError: null,
    };
  try {
    const prompt = buildBotUpdatePrompt({
      appName: client.nickname ?? client.name,
      config,
      channelSlugs: [...new Set(projects.map((p) => p.channelSlug))],
    });
    return { file, prompt, promptError: null };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return { file, prompt: null, promptError: error.message };
  }
}

export function integrationSummary(
  config: IntegrationConfig,
  name: string,
  scopes?: readonly ParticipantScopeDto[],
) {
  const summary = describeIntegrationSummary(config, name);
  const missing = scopes
    ? listMissingIntegrationScopes(config, scopes).map(permissionName)
    : [];
  return { summary, missing };
}

export function integrationOutputs(input: OutputInput) {
  const shared = {
    rules: buildChannelIntegrationRules(input.config),
    ...integrationSummary(input.config, input.client.name, input.scopes),
  };
  try {
    return { ...shared, ...projectOutputs(input), error: null };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return {
      ...shared,
      file: null,
      prompt: null,
      promptError: null,
      error: error.message,
    };
  }
}
