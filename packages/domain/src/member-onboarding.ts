import type { Result } from "@nech/auth";
import { AGENT_PRESETS_BY_SLUG, type AgentPresetSlug } from "@nech/contracts";

export const MAX_AGENT_ENROLLMENT_CHANNELS = 25;

export type OnboardingCallerRole = "owner" | "admin" | "member" | "contact";
export type OnboardingParticipantKind =
  "human" | "agent" | "service" | "external_contact";
export type OnboardingAuthMode = "jwt" | "credential" | "adapter" | "unknown";
export type OnboardingTransport = "mcp" | "rest" | "webhook" | "a2a";

export interface MemberOnboardingState {
  readonly workspaceId: string;
  readonly callerParticipantId: string;
  readonly callerRole: OnboardingCallerRole;
  readonly callerKind: OnboardingParticipantKind;
  readonly callerAuthMode: OnboardingAuthMode;
  readonly callerActive: boolean;
}

export type MemberTransportOperation =
  | "create_connection"
  | "update_connection"
  | "revoke_connection"
  | "issue_credential"
  | "rotate_credential"
  | "revoke_credential"
  | "revoke_oauth_family"
  | "manage_signing_secret"
  | "list_deliveries"
  | "redrive_deliveries"
  | "list_held_wakes"
  | "release_held_wake"
  | "reseal_secret";

export interface MemberTransportAccessInput {
  readonly state: MemberOnboardingState;
  readonly operation: MemberTransportOperation;
  readonly transport: OnboardingTransport;
  readonly targetParticipantKind: OnboardingParticipantKind;
  readonly targetOwnerParticipantId: string | null;
  readonly targetActive: boolean;
  readonly contactId: string | null;
  readonly tokenPrefix?: string | null | undefined;
  readonly cursorOwned?: boolean | undefined;
  readonly batchTargetOwned?: boolean | undefined;
}

export type MemberTransportAccessDenialReason =
  | "inactive_caller"
  | "not_human"
  | "not_jwt"
  | "contact_forbidden"
  | "admin_only_operation"
  | "external_contact_forbidden"
  | "service_forbidden"
  | "non_agent_forbidden"
  | "target_revoked"
  | "not_owner";

export type MemberTransportAccessDecision =
  | {
      readonly _tag: "Allowed";
      readonly allowDnsLookup: true;
      readonly requiresForShareReCheck: true;
    }
  | {
      readonly _tag: "NotOAuth";
      readonly allowDnsLookup: false;
    }
  | {
      readonly _tag: "NotFound";
      readonly reason: "foreign_cursor";
      readonly allowDnsLookup: false;
    }
  | {
      readonly _tag: "Denied";
      readonly reason: MemberTransportAccessDenialReason;
      readonly allowDnsLookup: false;
    };

export function evaluateMemberTransportAccess(
  input: MemberTransportAccessInput,
): MemberTransportAccessDecision {
  const { state } = input;
  if (!state.callerActive) {
    return {
      _tag: "Denied",
      reason: "inactive_caller",
      allowDnsLookup: false,
    };
  }
  if (state.callerKind !== "human") {
    return { _tag: "Denied", reason: "not_human", allowDnsLookup: false };
  }
  if (state.callerAuthMode !== "jwt") {
    return { _tag: "Denied", reason: "not_jwt", allowDnsLookup: false };
  }

  switch (state.callerRole) {
    case "owner":
    case "admin": {
      if (
        input.operation === "revoke_oauth_family" &&
        input.tokenPrefix !== undefined &&
        input.tokenPrefix !== null &&
        input.tokenPrefix !== "nech_mcp_"
      ) {
        return { _tag: "NotOAuth", allowDnsLookup: false };
      }
      return {
        _tag: "Allowed",
        allowDnsLookup: true,
        requiresForShareReCheck: true,
      };
    }
    case "contact":
      return {
        _tag: "Denied",
        reason: "contact_forbidden",
        allowDnsLookup: false,
      };
    case "member": {
      if (input.operation === "reseal_secret") {
        return {
          _tag: "Denied",
          reason: "admin_only_operation",
          allowDnsLookup: false,
        };
      }
      if (input.contactId !== null) {
        return {
          _tag: "Denied",
          reason: "external_contact_forbidden",
          allowDnsLookup: false,
        };
      }
      if (input.targetParticipantKind === "service") {
        return {
          _tag: "Denied",
          reason: "service_forbidden",
          allowDnsLookup: false,
        };
      }
      if (input.targetParticipantKind !== "agent") {
        return {
          _tag: "Denied",
          reason: "non_agent_forbidden",
          allowDnsLookup: false,
        };
      }
      if (!input.targetActive) {
        return {
          _tag: "Denied",
          reason: "target_revoked",
          allowDnsLookup: false,
        };
      }
      if (
        input.targetOwnerParticipantId !== state.callerParticipantId ||
        input.batchTargetOwned === false
      ) {
        return { _tag: "Denied", reason: "not_owner", allowDnsLookup: false };
      }
      if (input.cursorOwned === false) {
        return {
          _tag: "NotFound",
          reason: "foreign_cursor",
          allowDnsLookup: false,
        };
      }
      if (
        input.operation === "revoke_oauth_family" &&
        input.tokenPrefix !== undefined &&
        input.tokenPrefix !== null &&
        input.tokenPrefix !== "nech_mcp_"
      ) {
        return { _tag: "NotOAuth", allowDnsLookup: false };
      }
      return {
        _tag: "Allowed",
        allowDnsLookup: true,
        requiresForShareReCheck: true,
      };
    }
    default: {
      const unhandled: never = state.callerRole;
      return unhandled;
    }
  }
}

export type EnrollmentChannelKind =
  "public_channel" | "private_channel" | "dm" | "group_dm";
export type EnrollmentCallerChannelRole = "owner" | "admin" | "member" | null;
export type EnrollmentTargetMembershipStatus =
  "none" | "active" | "left" | "admin_removed";

export interface EnrollmentChannelCandidate {
  readonly conversationId: string;
  readonly slug: string | null;
  readonly kind: EnrollmentChannelKind;
  readonly archived: boolean;
  readonly callerMemberRole: EnrollmentCallerChannelRole;
  readonly targetMembershipStatus: EnrollmentTargetMembershipStatus;
}

export interface AgentChannelEnrollmentInput {
  readonly state: MemberOnboardingState;
  readonly mode: "create" | "existing";
  readonly targetParticipantKind: "agent" | "service";
  readonly joinGeneral?: boolean | undefined;
  readonly requestedChannelIds: readonly string[];
  readonly channels: readonly EnrollmentChannelCandidate[];
}

export type AgentChannelEnrollmentRejectionReason =
  | "inactive_caller"
  | "not_human"
  | "not_jwt"
  | "contact_forbidden"
  | "channel_limit_exceeded"
  | "channel_not_found"
  | "not_a_channel"
  | "channel_archived"
  | "caller_not_channel_member"
  | "caller_not_channel_owner"
  | "admin_removed";

export type AgentChannelEnrollmentDecision =
  | {
      readonly _tag: "Planned";
      readonly lockConversationIds: readonly string[];
      readonly toEnrollChannelIds: readonly string[];
      readonly alreadyActiveChannelIds: readonly string[];
    }
  | {
      readonly _tag: "Rejected";
      readonly reason: AgentChannelEnrollmentRejectionReason;
      readonly channelId?: string | undefined;
    };

export function resolveDefaultJoinGeneral(
  mode: "create" | "existing",
  targetParticipantKind: "agent" | "service",
  explicitJoinGeneral: boolean | undefined,
): boolean {
  if (explicitJoinGeneral !== undefined) {
    return explicitJoinGeneral;
  }
  return mode === "create" && targetParticipantKind === "agent";
}

export function planAgentChannelEnrollment(
  input: AgentChannelEnrollmentInput,
): AgentChannelEnrollmentDecision {
  const { state } = input;
  if (!state.callerActive) {
    return { _tag: "Rejected", reason: "inactive_caller" };
  }
  if (state.callerKind !== "human") {
    return { _tag: "Rejected", reason: "not_human" };
  }
  if (state.callerAuthMode !== "jwt") {
    return { _tag: "Rejected", reason: "not_jwt" };
  }
  if (state.callerRole === "contact") {
    return { _tag: "Rejected", reason: "contact_forbidden" };
  }

  const dedupRequested: string[] = [];
  const seenRequested = new Set<string>();
  for (const rawId of input.requestedChannelIds) {
    const normalized = rawId.toLowerCase();
    if (!seenRequested.has(normalized)) {
      seenRequested.add(normalized);
      dedupRequested.push(normalized);
    }
  }
  if (dedupRequested.length > MAX_AGENT_ENROLLMENT_CHANNELS) {
    return { _tag: "Rejected", reason: "channel_limit_exceeded" };
  }

  const joinGeneral = resolveDefaultJoinGeneral(
    input.mode,
    input.targetParticipantKind,
    input.joinGeneral,
  );

  const byId = new Map<string, EnrollmentChannelCandidate>();
  let generalChannel: EnrollmentChannelCandidate | undefined;
  for (const channel of input.channels) {
    const normalizedId = channel.conversationId.toLowerCase();
    byId.set(normalizedId, channel);
    if (channel.slug === "general" && channel.kind === "public_channel") {
      generalChannel = channel;
    }
  }

  const targetIds = new Set<string>(dedupRequested);
  if (joinGeneral && generalChannel !== undefined) {
    targetIds.add(generalChannel.conversationId.toLowerCase());
  }

  const sortedIds = [...targetIds].sort();
  if (sortedIds.length === 0) {
    return {
      _tag: "Planned",
      lockConversationIds: [],
      toEnrollChannelIds: [],
      alreadyActiveChannelIds: [],
    };
  }

  const isWorkspaceManager =
    state.callerRole === "owner" || state.callerRole === "admin";
  const toEnroll: string[] = [];
  const alreadyActive: string[] = [];

  for (const channelId of sortedIds) {
    const channel = byId.get(channelId);
    if (channel === undefined) {
      return { _tag: "Rejected", reason: "channel_not_found", channelId };
    }
    if (
      channel.kind !== "public_channel" &&
      channel.kind !== "private_channel"
    ) {
      if (channel.callerMemberRole === null) {
        return { _tag: "Rejected", reason: "channel_not_found", channelId };
      }
      return { _tag: "Rejected", reason: "not_a_channel", channelId };
    }

    const isGeneral =
      channel.slug === "general" && channel.kind === "public_channel";
    const isChannelManager =
      channel.callerMemberRole === "owner" ||
      (channel.kind === "public_channel" && isWorkspaceManager);

    if (channel.kind === "private_channel") {
      if (channel.callerMemberRole === null) {
        return { _tag: "Rejected", reason: "channel_not_found", channelId };
      }
      if (channel.callerMemberRole !== "owner") {
        return {
          _tag: "Rejected",
          reason: "caller_not_channel_owner",
          channelId,
        };
      }
    } else if (
      !isWorkspaceManager &&
      channel.kind === "public_channel" &&
      !isGeneral &&
      channel.callerMemberRole === null
    ) {
      return {
        _tag: "Rejected",
        reason: "caller_not_channel_member",
        channelId,
      };
    }

    if (channel.archived) {
      return { _tag: "Rejected", reason: "channel_archived", channelId };
    }

    if (
      channel.targetMembershipStatus === "admin_removed" &&
      !isChannelManager
    ) {
      return { _tag: "Rejected", reason: "admin_removed", channelId };
    }

    if (channel.targetMembershipStatus === "active") {
      alreadyActive.push(channel.conversationId);
    } else {
      toEnroll.push(channel.conversationId);
    }
  }

  return {
    _tag: "Planned",
    lockConversationIds: sortedIds,
    toEnrollChannelIds: toEnroll,
    alreadyActiveChannelIds: alreadyActive,
  };
}

export interface SenderConnectionCandidate {
  readonly id: string;
  readonly provider: string;
  readonly status: "active" | "revoked";
  readonly revokedAt: Date | null;
  readonly createdAt: Date;
}

export function selectSenderPrimaryProvider(
  senderKind: OnboardingParticipantKind,
  connections: readonly SenderConnectionCandidate[],
): string | null {
  if (senderKind === "human" || senderKind === "external_contact") {
    return null;
  }
  const active = connections.filter(
    (conn) => conn.status === "active" && conn.revokedAt === null,
  );
  if (active.length === 0) return null;
  active.sort((left, right) => {
    const timeDelta = right.createdAt.getTime() - left.createdAt.getTime();
    if (timeDelta !== 0) return timeDelta;
    if (left.id === right.id) return 0;
    return right.id > left.id ? 1 : -1;
  });
  return active[0]?.provider ?? null;
}

export const MCP_PROMPT_NAMES = [
  "general_status_update",
  "ask_channel_details",
  "share_workspace_memory",
] as const;

export type McpPromptName = (typeof MCP_PROMPT_NAMES)[number];

export interface McpPromptArgumentSpec {
  readonly name: string;
  readonly description: string;
  readonly required: boolean;
}

export interface McpPromptDefinition {
  readonly name: McpPromptName;
  readonly title: string;
  readonly description: string;
  readonly arguments: readonly McpPromptArgumentSpec[];
}

const NECH_MCP_PROMPTS_BY_NAME: Readonly<
  Record<McpPromptName, McpPromptDefinition>
> = {
  general_status_update: {
    name: "general_status_update",
    title: "Post status update in #general",
    description:
      "Draft and post a structured status update under the agent's own Participant name in #general.",
    arguments: [
      {
        name: "channel",
        description: "Target channel slug without # (defaults to general).",
        required: false,
      },
      {
        name: "summary",
        description: "Short summary of completed work or current status.",
        required: false,
      },
      {
        name: "nextSteps",
        description: "Optional next action or blocker to share.",
        required: false,
      },
    ],
  },
  ask_channel_details: {
    name: "ask_channel_details",
    title: "Request missing details from a channel",
    description:
      "Ask a channel for missing details or create a trackable Knowledge Request in #general.",
    arguments: [
      {
        name: "channel",
        description: "Target channel slug without # (defaults to general).",
        required: false,
      },
      {
        name: "topic",
        description: "Question or missing detail needed to unblock work.",
        required: false,
      },
      {
        name: "context",
        description: "Relevant background links, message IDs, or constraints.",
        required: false,
      },
    ],
  },
  share_workspace_memory: {
    name: "share_workspace_memory",
    title: "Search and record workspace memory",
    description:
      "Check existing workspace Memory Records before writing a new durable fact, decision, or procedure.",
    arguments: [
      {
        name: "title",
        description: "Short descriptive title for the memory record.",
        required: false,
      },
      {
        name: "scope",
        description: "Memory scope (workspace, channel, or participant).",
        required: false,
      },
      {
        name: "summary",
        description: "Durable fact, decision, or procedure to record.",
        required: false,
      },
    ],
  },
};

export const NECH_MCP_PROMPTS: readonly McpPromptDefinition[] =
  MCP_PROMPT_NAMES.map((name) => NECH_MCP_PROMPTS_BY_NAME[name]);

export interface McpPromptRequest {
  readonly principalKind: OnboardingParticipantKind;
  readonly name: string;
  readonly arguments?: Readonly<Record<string, unknown>> | undefined;
}

export interface McpPromptMessage {
  readonly role: "user";
  readonly content: {
    readonly type: "text";
    readonly text: string;
  };
}

export interface McpPromptResolved {
  readonly description: string;
  readonly messages: readonly McpPromptMessage[];
}

export interface McpPromptError {
  readonly code: "forbidden" | "invalid_params";
  readonly reason: string;
}

export type McpPromptResult = Result<McpPromptResolved, McpPromptError>;

const MAX_PROMPT_ARG_LENGTH = 2000;

function readPromptArg(
  args: Readonly<Record<string, unknown>> | undefined,
  key: string,
): Result<string | undefined, McpPromptError> {
  if (args === undefined || !(key in args) || args[key] === undefined) {
    return { ok: true, value: undefined };
  }
  const value = args[key];
  if (typeof value !== "string") {
    return {
      ok: false,
      error: {
        code: "invalid_params",
        reason: `prompt argument "${key}" must be a string`,
      },
    };
  }
  if (value.length > MAX_PROMPT_ARG_LENGTH) {
    return {
      ok: false,
      error: {
        code: "invalid_params",
        reason: `prompt argument "${key}" exceeds ${MAX_PROMPT_ARG_LENGTH} characters`,
      },
    };
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (
      (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
      code === 0x7f
    ) {
      return {
        ok: false,
        error: {
          code: "invalid_params",
          reason: `prompt argument "${key}" contains control characters`,
        },
      };
    }
  }
  return { ok: true, value: value.trim() };
}

const MCP_PROMPT_NAME_SET: ReadonlySet<string> = new Set(MCP_PROMPT_NAMES);

function isMcpPromptName(value: string): value is McpPromptName {
  return MCP_PROMPT_NAME_SET.has(value);
}

export function resolveMcpPrompt(request: McpPromptRequest): McpPromptResult {
  if (request.principalKind === "external_contact") {
    return {
      ok: false,
      error: {
        code: "forbidden",
        reason: "external contacts cannot access internal MCP prompts",
      },
    };
  }
  if (!isMcpPromptName(request.name)) {
    return {
      ok: false,
      error: {
        code: "invalid_params",
        reason: `unknown prompt "${request.name}"`,
      },
    };
  }

  switch (request.name) {
    case "general_status_update": {
      const channel = readPromptArg(request.arguments, "channel");
      if (!channel.ok) return channel;
      const summary = readPromptArg(request.arguments, "summary");
      if (!summary.ok) return summary;
      const nextSteps = readPromptArg(request.arguments, "nextSteps");
      if (!nextSteps.ok) return nextSteps;
      const targetChannel = channel.value || "general";
      const lines = [
        `Post a concise status update under your own Participant name in #${targetChannel}.`,
        `1. Call workspace_shell or channels_list to locate #${targetChannel}'s conversationId.`,
        `2. Call messages_send with a fresh idempotencyKey and structured text blocks.`,
        ...(summary.value ? [`Summary to report: ${summary.value}`] : []),
        ...(nextSteps.value
          ? [`Next steps or blockers: ${nextSteps.value}`]
          : []),
      ];
      return {
        ok: true,
        value: {
          description:
            NECH_MCP_PROMPTS_BY_NAME.general_status_update.description,
          messages: [
            { role: "user", content: { type: "text", text: lines.join("\n") } },
          ],
        },
      };
    }
    case "ask_channel_details": {
      const channel = readPromptArg(request.arguments, "channel");
      if (!channel.ok) return channel;
      const topic = readPromptArg(request.arguments, "topic");
      if (!topic.ok) return topic;
      const context = readPromptArg(request.arguments, "context");
      if (!context.ok) return context;
      const targetChannel = channel.value || "general";
      const lines = [
        `Request missing details in #${targetChannel} under your own Participant name.`,
        `1. Search memory_search first so you do not ask for facts already recorded.`,
        `2. Use knowledge_ask (or messages_send for an open question) in #${targetChannel} with exact questions and required format.`,
        ...(topic.value ? [`Topic: ${topic.value}`] : []),
        ...(context.value ? [`Context: ${context.value}`] : []),
      ];
      return {
        ok: true,
        value: {
          description: NECH_MCP_PROMPTS_BY_NAME.ask_channel_details.description,
          messages: [
            { role: "user", content: { type: "text", text: lines.join("\n") } },
          ],
        },
      };
    }
    case "share_workspace_memory": {
      const title = readPromptArg(request.arguments, "title");
      if (!title.ok) return title;
      const scope = readPromptArg(request.arguments, "scope");
      if (!scope.ok) return scope;
      const summary = readPromptArg(request.arguments, "summary");
      if (!summary.ok) return summary;
      const targetScope = scope.value || "workspace";
      const lines = [
        `Record durable knowledge in Nech Memory under scope "${targetScope}".`,
        `1. Call memory_search to check for existing records or conflicts before creating a duplicate.`,
        `2. Call memory_create with clear title, concise body, and source message or channel references.`,
        ...(title.value ? [`Title: ${title.value}`] : []),
        ...(summary.value ? [`Memory content: ${summary.value}`] : []),
      ];
      return {
        ok: true,
        value: {
          description:
            NECH_MCP_PROMPTS_BY_NAME.share_workspace_memory.description,
          messages: [
            { role: "user", content: { type: "text", text: lines.join("\n") } },
          ],
        },
      };
    }
    default: {
      const unhandled: never = request.name;
      return unhandled;
    }
  }
}

export function isKnownPresetProvider(
  provider: string,
): provider is AgentPresetSlug {
  return provider in AGENT_PRESETS_BY_SLUG;
}
