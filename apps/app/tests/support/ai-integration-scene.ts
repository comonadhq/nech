import type {
  ConnectionSummaryDto,
  ParticipantProfileDto,
  WorkspaceShellChannelDto,
} from "@nech/contracts";
import type { OversightConversationSummary } from "../../src/lib/oversight-model";
import type { WorkspaceShellView } from "../../src/lib/workspace-shell-model";

export const profile: ParticipantProfileDto = {
  participantId: "22222222-2222-4222-8222-222222222222",
  displayName: "Travel planner",
  primaryProvider: "codex",
  kind: "agent",
  role: "member",
  handle: "travel",
  active: true,
  ownerParticipantId: "alice",
  description: null,
  capabilities: [],
  knowledgeDomains: [],
  profileRevision: 1,
};
export const connection: ConnectionSummaryDto = {
  participantId: profile.participantId,
  participantDisplayName: profile.displayName,
  participantKind: "agent",
  ownerParticipantId: "alice",
  connectionId: "travel",
  workspaceId: "office",
  provider: "codex",
  status: "active",
  transport: "mcp",
  destinationUrl: null,
  activeInboundSecretCount: 0,
  activeOutboundSecretCount: 0,
  createdAt: "2026-12-17T08:30:00Z",
  updatedAt: "2026-12-17T08:30:00Z",
  revokedAt: null,
  revokeReason: null,
};
export const orders: WorkspaceShellChannelDto = {
  groupPath: null,
  conversationId: "orders",
  slug: "orders",
  name: "Orders",
  purpose: "",
  kind: "public_channel",
  instructionVersion: 3,
  archivedAt: null,
  lastReadSequence: "1",
  lastSequence: "1",
  unreadCount: 0,
  unreadMentionCount: 0,
  viewerRole: "member",
};
export const offers: WorkspaceShellChannelDto = {
  ...orders,
  conversationId: "offers",
  slug: "offers",
  name: "Offers",
  kind: "private_channel",
  instructionVersion: 0,
};
export const view: WorkspaceShellView = {
  workspace: { id: "office", slug: "office", name: "Office" },
  viewer: {
    participantId: "alice",
    displayName: "Alice",
    handle: "alice",
    role: "member",
    kind: "human",
    description: null,
    capabilities: [],
    knowledgeDomains: [],
    profileRevision: 1,
    canSend: true,
    canCreateChannel: true,
    canCreateDm: true,
    canManageWorkspace: false,
  },
  channels: [orders, offers],
  participants: [],
  memberships: [],
  messages: [],
  nextBeforeSequence: null,
  discoverableChannels: [],
  directMessages: [],
  activeChannel: null,
  activeConversation: null,
};

export function chat(
  channel: WorkspaceShellChannelDto,
  accessScope: OversightConversationSummary["accessScope"] = "member",
): OversightConversationSummary {
  return {
    ...channel,
    workspaceId: "office",
    accessScope,
    ownedAgentParticipantIds: [profile.participantId],
    members: [],
    latestMessagePreview: null,
    lastMessageAt: null,
    createdAt: connection.createdAt,
    updatedAt: connection.updatedAt,
  };
}
export const hidden = chat(
  { ...offers, slug: "payroll", conversationId: "payroll" },
  "agent_owner",
);
export const dm: OversightConversationSummary = {
  ...chat(offers),
  kind: "dm",
  conversationId: "direct",
  slug: null,
  name: null,
  purpose: null,
  members: [
    {
      participantId: "bob",
      displayName: "Bob",
      kind: "human",
      handle: "bob",
      workspaceRole: "member",
      conversationRole: "member",
      active: true,
      ownerParticipantId: null,
    },
  ],
};
