import type {
  ListMessageRevisionsResponseDto,
  OversightGetConversationResponseDto,
  OversightListConversationsResponseDto,
  OversightListEntitiesResponseDto,
  OversightListMessagesResponseDto,
  OversightListThreadResponseDto,
  OversightSearchMessagesResponseDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { statuses as APPROVAL_STATUSES } from "./approvals-model";
import {
  parseArtefactVersion,
  parseHandoffSummary,
  parseRequestSummary,
} from "./m4-client-model";
import {
  parseKnowledgeRequestSummary,
  parseMemoryRecord,
} from "./m5-client-model";
import { UUID_PATTERN } from "./return-url";
import type { SenderIdentity } from "./sender-person";
import { isRecord } from "./shared";
import {
  parseConversationMessage,
  parseListMessageRevisionsResponse,
  parseSearchMessagesResponse,
  type WebConversationMessage,
  type WebSearchMessageHit,
} from "./workspace-shell-model";

export const OVERSIGHT_SIDEBAR_DM_LIMIT = 15;

export const OVERSIGHT_CONVERSATION_KINDS = [
  "all",
  "dm",
  "group_dm",
  "public_channel",
  "private_channel",
] as const;

export type OversightConversationKindFilter =
  (typeof OVERSIGHT_CONVERSATION_KINDS)[number];

export const OVERSIGHT_DETAIL_TABS = [
  "messages",
  "requests",
  "handoffs",
  "approvals",
  "knowledge",
  "memory",
  "artefacts",
  "members",
  "instructions",
] as const;

export type OversightDetailTab = (typeof OVERSIGHT_DETAIL_TABS)[number];

export type OversightConversationSummary =
  OversightListConversationsResponseDto["conversations"][number];

export type OversightConversationList = readonly OversightConversationSummary[];

export type OversightArtefactItem =
  OversightListEntitiesResponseDto["artefacts"][number];

export type OversightApprovalItem =
  OversightListEntitiesResponseDto["approvals"][number];

export interface OversightSurfaceState {
  readonly hasOwnedAgents: boolean;
  readonly sidebarAgentDms: OversightConversationList;
  readonly activeConversation: OversightConversationSummary | null;
  readonly activeTab: OversightDetailTab;
  readonly accessLost: boolean;
}

export type OversightRouteProbe =
  | {
      readonly routeKind: "dm";
      readonly workspaceSlug: string;
      readonly conversationId: string;
    }
  | {
      readonly routeKind: "channel";
      readonly workspaceSlug: string;
      readonly channelSlug: string;
    };

export type OversightRedirectDecision =
  | { readonly redirect: true; readonly target: string }
  | { readonly redirect: false };

export interface WebOversightListMessagesResponse extends Omit<
  OversightListMessagesResponseDto,
  "messages"
> {
  readonly messages: readonly WebConversationMessage[];
}

export interface WebOversightListThreadResponse extends Omit<
  OversightListThreadResponseDto,
  "root" | "replies"
> {
  readonly root: WebConversationMessage;
  readonly replies: readonly WebConversationMessage[];
}

export interface WebOversightListRevisionsResponse extends ListMessageRevisionsResponseDto {
  readonly accessScope: "member" | "agent_owner";
}

export interface WebOversightSearchHit extends WebSearchMessageHit {
  readonly conversationKind:
    "public_channel" | "private_channel" | "dm" | "group_dm";
}

export interface WebOversightSearchResponse {
  readonly query: string;
  readonly hits: readonly WebOversightSearchHit[];
}

function isAccessScope(value: unknown): value is "member" | "agent_owner" {
  return value === "member" || value === "agent_owner";
}

function isConversationKind(
  value: unknown,
): value is "public_channel" | "private_channel" | "dm" | "group_dm" {
  return (
    value === "public_channel" ||
    value === "private_channel" ||
    value === "dm" ||
    value === "group_dm"
  );
}

function isParticipantKind(
  value: unknown,
): value is "human" | "agent" | "service" | "external_contact" {
  return (
    value === "human" ||
    value === "agent" ||
    value === "service" ||
    value === "external_contact"
  );
}

function isWorkspaceRole(
  value: unknown,
): value is "owner" | "admin" | "member" | "contact" {
  return (
    value === "owner" ||
    value === "admin" ||
    value === "member" ||
    value === "contact"
  );
}

function isConversationRole(
  value: unknown,
): value is "owner" | "member" | "guest" {
  return value === "owner" || value === "member" || value === "guest";
}

function isApprovalStatus(
  value: unknown,
): value is OversightApprovalItem["status"] {
  for (const status of APPROVAL_STATUSES) {
    if (status === value) return true;
  }
  return false;
}

function parseOptionalString(value: unknown): string | null | undefined {
  if (value === null || typeof value === "string") return value;
  return undefined;
}

function parseUuidString(value: unknown): string | undefined {
  return typeof value === "string" && UUID_PATTERN.test(value)
    ? value
    : undefined;
}

function parseLatestMessagePreview(
  raw: unknown,
): OversightConversationSummary["latestMessagePreview"] | undefined {
  if (raw === null) return null;
  if (
    !isRecord(raw) ||
    typeof raw.messageId !== "string" ||
    typeof raw.sequence !== "string" ||
    typeof raw.senderParticipantId !== "string" ||
    typeof raw.senderDisplayName !== "string" ||
    (raw.senderHandle !== null && typeof raw.senderHandle !== "string") ||
    typeof raw.postedAt !== "string" ||
    typeof raw.snippet !== "string"
  ) {
    return undefined;
  }
  return {
    messageId: raw.messageId,
    sequence: raw.sequence,
    senderParticipantId: raw.senderParticipantId,
    senderDisplayName: raw.senderDisplayName,
    senderHandle: raw.senderHandle,
    postedAt: raw.postedAt,
    snippet: raw.snippet,
  };
}

function parseOversightMember(
  raw: unknown,
): OversightConversationSummary["members"][number] | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.participantId !== "string" ||
    typeof raw.handle !== "string" ||
    typeof raw.displayName !== "string" ||
    !isParticipantKind(raw.kind) ||
    !isWorkspaceRole(raw.workspaceRole) ||
    !isConversationRole(raw.conversationRole) ||
    typeof raw.active !== "boolean" ||
    (raw.ownerParticipantId !== null &&
      typeof raw.ownerParticipantId !== "string")
  ) {
    return undefined;
  }
  return {
    participantId: raw.participantId,
    handle: raw.handle,
    displayName: raw.displayName,
    kind: raw.kind,
    workspaceRole: raw.workspaceRole,
    conversationRole: raw.conversationRole,
    active: raw.active,
    ownerParticipantId: raw.ownerParticipantId,
  };
}

export function parseOversightConversationSummary(
  raw: unknown,
): OversightConversationSummary | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    typeof raw.workspaceId !== "string" ||
    !isConversationKind(raw.kind) ||
    typeof raw.lastSequence !== "string" ||
    typeof raw.createdAt !== "string" ||
    typeof raw.updatedAt !== "string" ||
    !isAccessScope(raw.accessScope) ||
    !Array.isArray(raw.ownedAgentParticipantIds) ||
    !Array.isArray(raw.members)
  ) {
    return undefined;
  }
  const slug = parseOptionalString(raw.slug);
  const name = parseOptionalString(raw.name);
  const purpose = parseOptionalString(raw.purpose);
  const groupPath = parseOptionalString(raw.groupPath);
  const archivedAt = parseOptionalString(raw.archivedAt);
  const lastMessageAt = parseOptionalString(raw.lastMessageAt);
  const latestMessagePreview = parseLatestMessagePreview(
    raw.latestMessagePreview,
  );
  if (
    slug === undefined ||
    name === undefined ||
    purpose === undefined ||
    (raw.groupPath !== undefined && groupPath === undefined) ||
    archivedAt === undefined ||
    lastMessageAt === undefined ||
    latestMessagePreview === undefined
  ) {
    return undefined;
  }
  const ownedAgentParticipantIds: string[] = [];
  for (const item of raw.ownedAgentParticipantIds) {
    const id = parseUuidString(item);
    if (id === undefined) return undefined;
    ownedAgentParticipantIds.push(id);
  }
  const members: OversightConversationSummary["members"][number][] = [];
  for (const item of raw.members) {
    const member = parseOversightMember(item);
    if (member === undefined) return undefined;
    members.push(member);
  }
  return {
    conversationId: raw.conversationId,
    workspaceId: raw.workspaceId,
    kind: raw.kind,
    slug,
    name,
    purpose,
    ...(groupPath === undefined ? {} : { groupPath }),
    archivedAt,
    lastSequence: raw.lastSequence,
    lastMessageAt,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    accessScope: raw.accessScope,
    ownedAgentParticipantIds,
    members,
    latestMessagePreview,
  };
}

function parseInstructionVersion(
  raw: unknown,
):
  | NonNullable<
      OversightGetConversationResponseDto["instructions"]
    >["versions"][number]
  | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.conversationId !== "string" ||
    typeof raw.version !== "number" ||
    !Number.isSafeInteger(raw.version) ||
    typeof raw.body !== "string" ||
    typeof raw.authorParticipantId !== "string" ||
    typeof raw.authorDisplayName !== "string" ||
    typeof raw.createdAt !== "string"
  ) {
    return undefined;
  }
  return {
    id: raw.id,
    conversationId: raw.conversationId,
    version: raw.version,
    body: raw.body,
    authorParticipantId: raw.authorParticipantId,
    authorDisplayName: raw.authorDisplayName,
    createdAt: raw.createdAt,
  };
}

function parseOversightInstructions(
  raw: unknown,
): OversightGetConversationResponseDto["instructions"] | undefined {
  if (raw === null) return null;
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    !Array.isArray(raw.versions)
  ) {
    return undefined;
  }
  const latest =
    raw.latest === null ? null : parseInstructionVersion(raw.latest);
  if (latest === undefined) return undefined;
  const versions: NonNullable<
    OversightGetConversationResponseDto["instructions"]
  >["versions"][number][] = [];
  for (const item of raw.versions) {
    const parsed = parseInstructionVersion(item);
    if (parsed === undefined) return undefined;
    versions.push(parsed);
  }
  return {
    conversationId: raw.conversationId,
    latest,
    versions,
  };
}

export function parseOversightListConversationsResponse(
  raw: unknown,
): OversightListConversationsResponseDto | undefined {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.conversations) ||
    typeof raw.hasMore !== "boolean" ||
    (raw.nextCursor !== null && typeof raw.nextCursor !== "string")
  ) {
    return undefined;
  }
  const conversations: OversightConversationSummary[] = [];
  for (const item of raw.conversations) {
    const parsed = parseOversightConversationSummary(item);
    if (parsed === undefined) return undefined;
    conversations.push(parsed);
  }
  return {
    conversations,
    hasMore: raw.hasMore,
    nextCursor: raw.nextCursor,
  };
}

export function parseOversightGetConversationResponse(
  raw: unknown,
): OversightGetConversationResponseDto | undefined {
  if (!isRecord(raw)) return undefined;
  const conversation = parseOversightConversationSummary(raw.conversation);
  const instructions = parseOversightInstructions(raw.instructions);
  if (conversation === undefined || instructions === undefined) {
    return undefined;
  }
  return { conversation, instructions };
}

export function parseOversightListMessagesResponse(
  raw: unknown,
): WebOversightListMessagesResponse | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    !isAccessScope(raw.accessScope) ||
    !Array.isArray(raw.messages) ||
    typeof raw.hasMore !== "boolean" ||
    (raw.nextBeforeSequence !== null &&
      typeof raw.nextBeforeSequence !== "string")
  ) {
    return undefined;
  }
  const messages: WebConversationMessage[] = [];
  for (const item of raw.messages) {
    const parsed = parseConversationMessage(item);
    if (parsed === undefined) return undefined;
    messages.push(parsed);
  }
  return {
    conversationId: raw.conversationId,
    accessScope: raw.accessScope,
    messages,
    hasMore: raw.hasMore,
    nextBeforeSequence: raw.nextBeforeSequence,
  };
}

export function parseOversightListThreadResponse(
  raw: unknown,
): WebOversightListThreadResponse | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    !isAccessScope(raw.accessScope) ||
    !Array.isArray(raw.replies) ||
    typeof raw.hasMore !== "boolean" ||
    (raw.nextAfterSequence !== null &&
      typeof raw.nextAfterSequence !== "string")
  ) {
    return undefined;
  }
  const root = parseConversationMessage(raw.root);
  if (root === undefined) return undefined;
  const replies: WebConversationMessage[] = [];
  for (const item of raw.replies) {
    const parsed = parseConversationMessage(item);
    if (parsed === undefined) return undefined;
    replies.push(parsed);
  }
  return {
    conversationId: raw.conversationId,
    accessScope: raw.accessScope,
    root,
    replies,
    hasMore: raw.hasMore,
    nextAfterSequence: raw.nextAfterSequence,
  };
}

export function parseOversightListRevisionsResponse(
  raw: unknown,
): WebOversightListRevisionsResponse | undefined {
  if (!isRecord(raw) || !isAccessScope(raw.accessScope)) {
    return undefined;
  }
  const base = parseListMessageRevisionsResponse(raw);
  if (base === undefined) return undefined;
  return {
    ...base,
    accessScope: raw.accessScope,
  };
}

function parseOversightApproval(
  raw: unknown,
): OversightApprovalItem | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.approvalId !== "string" ||
    typeof raw.conversationId !== "string" ||
    typeof raw.action !== "string" ||
    !isRecord(raw.parameters) ||
    typeof raw.parametersSha256 !== "string" ||
    typeof raw.reason !== "string" ||
    typeof raw.consequences !== "string" ||
    typeof raw.requesterParticipantId !== "string" ||
    typeof raw.requiredApproverParticipantId !== "string" ||
    !isApprovalStatus(raw.status) ||
    typeof raw.createdAt !== "string" ||
    typeof raw.expiresAt !== "string"
  ) {
    return undefined;
  }
  const requestId = parseOptionalString(raw.requestId);
  const handoffId = parseOptionalString(raw.handoffId);
  const artefactVersionId = parseOptionalString(raw.artefactVersionId);
  const artefactSha256 = parseOptionalString(raw.artefactSha256);
  const decidedAt = parseOptionalString(raw.decidedAt);
  const consumedAt = parseOptionalString(raw.consumedAt);
  const terminalAt = parseOptionalString(raw.terminalAt);
  if (
    requestId === undefined ||
    handoffId === undefined ||
    artefactVersionId === undefined ||
    artefactSha256 === undefined ||
    decidedAt === undefined ||
    consumedAt === undefined ||
    terminalAt === undefined
  ) {
    return undefined;
  }
  return {
    approvalId: raw.approvalId,
    conversationId: raw.conversationId,
    requestId,
    handoffId,
    artefactVersionId,
    artefactSha256,
    action: raw.action,
    parameters: raw.parameters,
    parametersSha256: raw.parametersSha256,
    reason: raw.reason,
    consequences: raw.consequences,
    requesterParticipantId: raw.requesterParticipantId,
    requiredApproverParticipantId: raw.requiredApproverParticipantId,
    status: raw.status,
    createdAt: raw.createdAt,
    expiresAt: raw.expiresAt,
    decidedAt,
    consumedAt,
    terminalAt,
  };
}

function parseOversightArtefact(
  raw: unknown,
): OversightArtefactItem | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.conversationId !== "string" ||
    typeof raw.title !== "string" ||
    typeof raw.createdByParticipantId !== "string" ||
    typeof raw.latestVersionNumber !== "number" ||
    !Number.isSafeInteger(raw.latestVersionNumber) ||
    typeof raw.isRestricted !== "boolean" ||
    typeof raw.restricted !== "boolean" ||
    typeof raw.canDownload !== "boolean" ||
    typeof raw.createdAt !== "string" ||
    typeof raw.updatedAt !== "string"
  ) {
    return undefined;
  }
  const requestId = parseOptionalString(raw.requestId);
  const sourceMessageId = parseOptionalString(raw.sourceMessageId);
  const description = parseOptionalString(raw.description);
  const restrictedToParticipantId = parseOptionalString(
    raw.restrictedToParticipantId,
  );
  const revokedAt = parseOptionalString(raw.revokedAt);
  const revokedByParticipantId = parseOptionalString(
    raw.revokedByParticipantId,
  );
  const revokeReason = parseOptionalString(raw.revokeReason);
  const latestVersion =
    raw.latestVersion === null ? null : parseArtefactVersion(raw.latestVersion);
  if (
    requestId === undefined ||
    sourceMessageId === undefined ||
    description === undefined ||
    restrictedToParticipantId === undefined ||
    revokedAt === undefined ||
    revokedByParticipantId === undefined ||
    revokeReason === undefined ||
    latestVersion === undefined
  ) {
    return undefined;
  }
  return {
    id: raw.id,
    conversationId: raw.conversationId,
    requestId,
    sourceMessageId,
    title: raw.title,
    description,
    createdByParticipantId: raw.createdByParticipantId,
    latestVersionNumber: raw.latestVersionNumber,
    isRestricted: raw.isRestricted,
    restricted: raw.restricted,
    restrictedToParticipantId,
    canDownload: raw.canDownload,
    revokedAt,
    revokedByParticipantId,
    revokeReason,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    latestVersion,
  };
}

export function parseOversightListEntitiesResponse(
  raw: unknown,
): OversightListEntitiesResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    !isAccessScope(raw.accessScope) ||
    !Array.isArray(raw.requests) ||
    !Array.isArray(raw.handoffs) ||
    !Array.isArray(raw.approvals) ||
    !Array.isArray(raw.knowledgeRequests) ||
    !Array.isArray(raw.memories) ||
    !Array.isArray(raw.artefacts)
  ) {
    return undefined;
  }
  const requests = [];
  for (const item of raw.requests) {
    const parsed = parseRequestSummary(item);
    if (parsed === undefined) return undefined;
    requests.push(parsed);
  }
  const handoffs = [];
  for (const item of raw.handoffs) {
    const parsed = parseHandoffSummary(item);
    if (parsed === undefined) return undefined;
    handoffs.push(parsed);
  }
  const approvals: OversightApprovalItem[] = [];
  for (const item of raw.approvals) {
    const parsed = parseOversightApproval(item);
    if (parsed === undefined) return undefined;
    approvals.push(parsed);
  }
  const knowledgeRequests = [];
  for (const item of raw.knowledgeRequests) {
    const parsed = parseKnowledgeRequestSummary(item);
    if (parsed === undefined) return undefined;
    knowledgeRequests.push(parsed);
  }
  const memories = [];
  for (const item of raw.memories) {
    const parsed = parseMemoryRecord(item);
    if (parsed === undefined) return undefined;
    memories.push(parsed);
  }
  const artefacts: OversightArtefactItem[] = [];
  for (const item of raw.artefacts) {
    const parsed = parseOversightArtefact(item);
    if (parsed === undefined) return undefined;
    artefacts.push(parsed);
  }
  return {
    conversationId: raw.conversationId,
    accessScope: raw.accessScope,
    requests,
    handoffs,
    approvals,
    knowledgeRequests,
    memories,
    artefacts,
  };
}

export function parseOversightSearchMessagesResponse(
  raw: unknown,
): WebOversightSearchResponse | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.hits)) return undefined;
  const base = parseSearchMessagesResponse(raw);
  if (base === undefined || base.hits.length !== raw.hits.length) {
    return undefined;
  }
  const hits: WebOversightSearchHit[] = [];
  for (let index = 0; index < base.hits.length; index += 1) {
    const baseHit = base.hits[index];
    const rawHit = raw.hits[index];
    if (
      baseHit === undefined ||
      !isRecord(rawHit) ||
      !isConversationKind(rawHit.conversationKind)
    ) {
      return undefined;
    }
    hits.push({
      ...baseHit,
      conversationKind: rawHit.conversationKind,
    });
  }
  return { query: base.query, hits };
}

function conversationRecencyMs(item: OversightConversationSummary): number {
  const ts = Date.parse(item.lastMessageAt ?? item.updatedAt);
  return Number.isFinite(ts) ? ts : 0;
}

export function listOwnTalks(
  conversations: OversightConversationList,
): OversightConversationList {
  return conversations
    .filter(
      (item) =>
        item.accessScope === "agent_owner" &&
        (item.kind === "dm" || item.kind === "group_dm"),
    )
    .slice()
    .sort((left, right) => {
      const timeDelta =
        conversationRecencyMs(right) - conversationRecencyMs(left);
      if (timeDelta !== 0) return timeDelta;
      return right.conversationId.localeCompare(left.conversationId);
    });
}

export function selectSidebarAgentDms(
  conversations: OversightConversationList,
  limit: number,
): OversightConversationList {
  const capped = Math.max(0, Math.min(limit, OVERSIGHT_SIDEBAR_DM_LIMIT));
  return listOwnTalks(conversations).slice(0, capped);
}

export function resolveOversightRedirect(
  probe: OversightRouteProbe,
  conversation: OversightConversationSummary,
): OversightRedirectDecision {
  const encodedSlug = encodeURIComponent(probe.workspaceSlug);
  const encodedConv = encodeURIComponent(
    conversation.conversationId.toLowerCase(),
  );
  switch (probe.routeKind) {
    case "dm": {
      const matchesKind =
        conversation.kind === "dm" || conversation.kind === "group_dm";
      const matchesId =
        conversation.conversationId.toLowerCase() ===
        probe.conversationId.toLowerCase();
      if (!matchesKind || !matchesId) {
        return { redirect: false };
      }
      return {
        redirect: true,
        target: `/w/${encodedSlug}/communications/${encodedConv}`,
      };
    }
    case "channel": {
      const matchesKind =
        conversation.kind === "public_channel" ||
        conversation.kind === "private_channel";
      const matchesSlug = conversation.slug === probe.channelSlug;
      if (!matchesKind || !matchesSlug) {
        return { redirect: false };
      }
      return {
        redirect: true,
        target: `/w/${encodedSlug}/communications/${encodedConv}`,
      };
    }
    default: {
      const unhandled: never = probe;
      return unhandled;
    }
  }
}

export function canDownloadOversightArtefact(
  artefact: OversightArtefactItem,
): boolean {
  if (!artefact.canDownload) return false;
  if (artefact.revokedAt !== null) return false;
  const latest = artefact.latestVersion;
  if (latest === null || latest.revokedAt !== null) return false;
  return latest.scanStatus === "clean";
}

type KnownParticipant = Pick<
  WorkspaceShellParticipantDto,
  "participantId" | "displayName" | "kind" | "directory" | "primaryProvider"
>;

export function identifyOversightSender<
  T extends SenderIdentity & { readonly senderParticipantId: string },
>(
  sender: T,
  members: OversightConversationSummary["members"],
  participants: readonly KnownParticipant[],
): T & SenderIdentity {
  const isSender = (item: { readonly participantId: string }) =>
    item.participantId === sender.senderParticipantId;
  const member = members.find(isSender);
  const known = participants.find(isSender);
  const senderKind = member?.kind ?? known?.kind;
  const owner = [...members, ...participants].find(
    (item) => item.participantId === member?.ownerParticipantId,
  );
  const senderOwnerDisplayName =
    member?.ownerParticipantId === null
      ? null
      : (owner?.displayName ?? known?.directory?.ownerDisplayName);
  return {
    ...sender,
    ...(senderKind === undefined ? {} : { senderKind }),
    ...(senderOwnerDisplayName === undefined ? {} : { senderOwnerDisplayName }),
  };
}

export interface ConversationSide {
  readonly participantId: string;
  readonly name: string;
  readonly handle: string;
  readonly kind: OversightConversationSummary["members"][number]["kind"];
  readonly isYourAi: boolean;
  readonly isActive: boolean;
  readonly person: string | null;
  readonly primaryProvider: string | null;
}

function describePerson(
  member: OversightConversationSummary["members"][number],
  isYourAi: boolean,
  conversation: OversightConversationSummary,
  participants: readonly KnownParticipant[],
): string | null {
  if (isYourAi) return "your AI";
  if (member.kind === "external_contact") return "Guest";
  if (member.kind === "human") return null;
  if (member.ownerParticipantId === null) return "No person recorded";
  return (
    identifyOversightSender(
      {
        senderParticipantId: member.participantId,
        senderDisplayName: member.displayName,
      },
      conversation.members,
      participants,
    ).senderOwnerDisplayName ?? "Person not active"
  );
}

export function listConversationSides(
  conversation: OversightConversationSummary,
  participants: readonly KnownParticipant[] = [],
): readonly ConversationSide[] {
  const active = conversation.members.filter((member) => member.active);
  const members =
    conversation.kind === "dm" || active.length === 0
      ? conversation.members
      : active;
  const isListed = (member: (typeof members)[number]) =>
    conversation.ownedAgentParticipantIds.includes(member.participantId);
  const viewerId = conversation.members.find(isListed)?.ownerParticipantId;
  const sides = members.map((member) => {
    const isYourAi =
      isListed(member) ||
      (member.ownerParticipantId !== null &&
        member.ownerParticipantId === viewerId);
    return {
      participantId: member.participantId,
      name: member.displayName,
      handle: member.handle,
      kind: member.kind,
      isYourAi,
      isActive: member.active,
      person: describePerson(member, isYourAi, conversation, participants),
      primaryProvider:
        participants.find((item) => item.participantId === member.participantId)
          ?.primaryProvider ?? null,
    };
  });
  const distinct = withDistinctNames(sides);
  return [
    ...distinct.filter((side) => side.isYourAi),
    ...distinct.filter((side) => !side.isYourAi),
  ];
}

function withDistinctNames(
  sides: readonly ConversationSide[],
): readonly ConversationSide[] {
  const names = sides.map(formatConversationSide);
  return sides.map((side, index) => {
    if (names.filter((name) => name === names[index]).length === 1) return side;
    const handle = `@${side.handle}`;
    return {
      ...side,
      person: side.person === null ? handle : `${side.person}, ${handle}`,
    };
  });
}

export function formatConversationSide(side: ConversationSide): string {
  return side.person === null ? side.name : `${side.name} (${side.person})`;
}

export function formatOversightConversationLabel(
  conversation: OversightConversationSummary,
  participants: readonly KnownParticipant[] = [],
): string {
  if (
    conversation.kind === "public_channel" ||
    conversation.kind === "private_channel"
  ) {
    return conversation.slug !== null
      ? `#${conversation.slug}`
      : (conversation.name ?? "Channel");
  }
  const names = listConversationSides(conversation, participants).map(
    formatConversationSide,
  );
  const [first, second, ...others] = names;
  if (first === undefined) return "AI to AI";
  if (second === undefined) return first;
  return others.length === 0
    ? `${first} and ${second}`
    : `${first}, ${second} and ${others.length} more`;
}

export function explainOversightAccess(
  conversation: OversightConversationSummary,
): string {
  if (conversation.accessScope === "member") {
    return "You are in this conversation. This page is read-only, so write in the conversation itself.";
  }
  const yours = listConversationSides(conversation)
    .filter((side) => side.isYourAi)
    .map((side) => side.name);
  const last = yours.at(-1);
  const reason =
    last === undefined
      ? "one of your AI is in it"
      : yours.length === 1
        ? `${last} is your AI`
        : `${yours.slice(0, -1).join(", ")} and ${last} are your AI`;
  return `You can read this conversation because ${reason}. You cannot write here.`;
}

export function listSidesToMessage(
  conversation: OversightConversationSummary,
  viewerParticipantId: string,
  participants: readonly KnownParticipant[] = [],
): readonly ConversationSide[] {
  const isDirect = conversation.kind === "dm";
  return listConversationSides(conversation, participants).filter(
    (side) =>
      side.isActive &&
      side.kind !== "external_contact" &&
      side.participantId !== viewerParticipantId &&
      (isDirect || side.isYourAi),
  );
}

export function labelSidesToMessage(
  sides: readonly ConversationSide[],
): readonly { readonly side: ConversationSide; readonly label: string }[] {
  return sides.map((side) => ({
    side,
    label:
      sides.filter((other) => other.name === side.name).length > 1
        ? formatConversationSide(side)
        : side.name,
  }));
}

export function formatOversightKindLabel(
  kind: OversightConversationSummary["kind"],
): string {
  switch (kind) {
    case "dm":
      return "Direct message";
    case "group_dm":
      return "Group";
    case "private_channel":
      return "Private channel";
    case "public_channel":
      return "Public channel";
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

export type OversightSearchMessagesDto = OversightSearchMessagesResponseDto;
