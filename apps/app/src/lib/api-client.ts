import type { CreateSandboxTokenInputDto } from "@nech/contracts";
import {
  parseSandboxList,
  parseSandboxReceipt,
  parseSandboxRevoked,
} from "./sandbox-tokens";
import type {
  ScheduleMessageInputDto,
  ListScheduledMessagesInputDto,
} from "@nech/contracts";
import {
  parseOversightGetConversationResponse,
  parseOversightListConversationsResponse,
  parseOversightListEntitiesResponse,
  parseOversightListMessagesResponse,
  parseOversightListRevisionsResponse,
  parseOversightListThreadResponse,
  parseOversightSearchMessagesResponse,
  type WebOversightListMessagesResponse,
  type WebOversightListRevisionsResponse,
  type WebOversightListThreadResponse,
  type WebOversightSearchResponse,
} from "./oversight-model";
import { parseFindAgentsResponse } from "./m5-client-model";
import {
  parseContactResult,
  parseContacts,
  parseCreatedInvitation,
  parseInvitations,
  parseLimits,
  parseRevokedInvitation,
  parseRotation,
  parseVerification,
} from "./contacts-model";
import {
  buildClientIpAttestationHeaders,
  extractOriginalClientIp,
} from "./client-ip-attestation";
import { HELD_TEXT_QUERY_NAME } from "./held-text-query";
import {
  CONNECT_RESPONSE_HEADERS,
  CONNECT_TOKEN_PATTERN,
  INVITATION_UNAVAILABLE,
  clientKeyOf,
  createClientLimiter,
  type ClientLimiter,
} from "./connect-route";
import {
  validateClientMetadataUri,
  type ClientMetadataUriField,
  type OversightGetConversationResponseDto,
  type OversightListConversationsInputDto,
  type OversightListConversationsResponseDto,
  type OversightListEntitiesInputDto,
  type OversightListEntitiesResponseDto,
  type OversightListMessagesInputDto,
  type OversightListRevisionsInputDto,
  type OversightListThreadInputDto,
  type OversightSearchMessagesInputDto,
  type FindAgentsResponseDto,
  type ApproveContactInputDto,
  type BlockContactInputDto,
  type UnblockContactInputDto,
  type RotateContactCredentialInputDto,
  type VerifyContactDomainInputDto,
  type CreateInvitationInputDto,
  type RevokeContactInputDto,
  type RevokeInvitationInputDto,
  type SetConnectLimitsInputDto,
  type ApiErrorDetailsDto,
  type AcceptHandoffInputDto,
  type AcceptRequestInputDto,
  type AddConversationMemberInputDto,
  type AdminCancelHandoffInputDto,
  type AdminCancelRequestInputDto,
  type AdminCancelRequestResponseDto,
  type AdminRevokeArtefactInputDto,
  type AdminRevokeArtefactResponseDto,
  type ApiErrorCode,
  type ApproveOAuthInputDto,
  type ApproveOAuthResponseDto,
  type AskHandoffClarificationInputDto,
  type AskRequestInputInputDto,
  type CancelHandoffInputDto,
  type CancelRequestInputDto,
  type ChannelInstructionVersionDto,
  type CompleteHandoffInputDto,
  type CompleteRequestInputDto,
  type ConversationMembershipResponseDto,
  type CreateChannelInputDto,
  type CreateConnectionInputDto,
  type CreateConnectionResponseDto,
  type CreateDirectMessageInputDto,
  type CreateHandoffInputDto,
  type CreateHandoffResponseDto,
  type CreateRequestInputDto,
  type CreateRequestResponseDto,
  type CreateWorkspaceInputDto,
  type CreateWorkspaceResponseDto,
  type RenameWorkspaceInputDto,
  type RenameWorkspaceResponseDto,
  type DeclineHandoffInputDto,
  type DeclineRequestInputDto,
  type ThreadPreferenceResponseDto,
  type SetThreadLabelInputDto,
  type RemoveThreadLabelInputDto,
  type SetThreadLabelResponseDto,
  type RemoveThreadLabelResponseDto,
  type MessageReactionInputDto,
  type ReactToMessageResponseDto,
  type UnreactToMessageResponseDto,
  type EditMessageInputDto,
  type EditMessageResponseDto,
  type ExportHandoffInputDto,
  type ExportHandoffResponseDto,
  type FailRequestInputDto,
  type GetArtefactInputDto,
  type GetArtefactResponseDto,
  type GetChannelInstructionsResponseDto,
  type GetHandoffExportResponseDto,
  type GetHandoffResponseDto,
  type GetRequestStatusResponseDto,
  type HumanWorkspacesResponseDto,
  type IssueCredentialInputDto,
  type IssueCredentialResponseDto,
  type IssueStreamTicketInputDto,
  type IssueStreamTicketResponseDto,
  type IssueWorkspaceInviteInputDto,
  type IssueWorkspaceInviteResponseDto,
  type LeaveConversationResponseDto,
  type ListArtefactsInputDto,
  type ListArtefactsResponseDto,
  type ListConnectionCredentialsResponseDto,
  type ListConnectionsResponseDto,
  type ListDeliveriesInputDto,
  type ListDeliveriesResponseDto,
  type ListHandoffsInputDto,
  type ListHandoffsResponseDto,
  type ListMessageRevisionsResponseDto,
  type ListRequestsInputDto,
  type ListRequestsResponseDto,
  type ListSigningSecretsResponseDto,
  type ListThreadMessagesInputDto,
  type ListWorkspaceInvitesResponseDto,
  type MarkConversationReadInputDto,
  type MarkConversationReadResponseDto,
  type PreviewWorkspaceInviteResponseDto,
  type ProvideHandoffClarificationInputDto,
  type ProvideRequestInputInputDto,
  type PublishArtefactInputDto,
  type PublishArtefactResponseDto,
  type StartUploadInputDto,
  type StartUploadResponseDto,
  type CloseUploadInputDto,
  type CloseUploadResponseDto,
  type PublishChannelInstructionsInputDto,
  type PublishChannelInstructionsResponseDto,
  type RedeemWorkspaceInviteResponseDto,
  type RedriveDeliveriesInputDto,
  type RedriveDeliveriesResponseDto,
  type RespondToRequestInputDto,
  type ReturnHandoffResultInputDto,
  type ReturnRequestInputDto,
  type RevokeArtefactInputDto,
  type RevokeArtefactResponseDto,
  type RevokeConnectionInputDto,
  type RevokeConnectionResponseDto,
  type RevokeCredentialInputDto,
  type RevokeCredentialResponseDto,
  type RevokeSigningSecretResponseDto,
  type RevokeWorkspaceInviteResponseDto,
  type RotateCredentialInputDto,
  type RotateCredentialResponseDto,
  type SearchMessagesInputDto,
  type SendMessageInputDto,
  type SendMessageResponseDto,
  type SetSigningSecretInputDto,
  type SetSigningSecretResponseDto,
  type TransitionHandoffResponseDto,
  type TransitionRequestResponseDto,
  type UpdateChannelInputDto,
  type UpdateChannelMemberRoleInputDto,
  type UpdateConnectionInputDto,
  type UpdateConnectionResponseDto,
  type WorkspaceInviteSummaryDto,
  type WorkspaceShellInputDto,
} from "@nech/contracts";
import {
  isSigningSecretPurpose,
  parseConnectionApprovals,
  parseCreateConnectionClientResponse,
  parseListConnectionsResponse,
  parseListCredentialsResponse,
  parseListDeliveriesResponse,
  parseListSigningSecretsResponse,
  parseRedriveDeliveriesResponse,
  parseScopeArray,
  type ConnectionApprovalsView,
  type ParticipantScopeDto,
} from "./connections-model";
import { getApiBaseUrl } from "./env";
import { channelSyncClient } from "./channel-sync-client";
import type { PictureSize } from "./picture-route";
import {
  parseAdminCancelRequestResponse,
  parseAdminRevokeArtefactResponse,
  parseCreateHandoffResponse,
  parseCreateRequestResponse,
  parseExportHandoffResponse,
  parseGetArtefactResponse,
  parseGetHandoffExportResponse,
  parseGetHandoffResponse,
  parseGetRequestStatusResponse,
  parseListArtefactsResponse,
  parseListHandoffsResponse,
  parseListRequestsResponse,
  parseCloseUploadResponse,
  parsePublishArtefactResponse,
  parseStartUploadResponse,
  parseRevokeArtefactResponse,
  parseTransitionHandoffResponse,
  parseTransitionRequestResponse,
} from "./m4-client-model";
import {
  parseMessageDeletionPreview,
  type DeletedMessage,
  type MessageDeletionPreview,
} from "./message-deletion";
import {
  isRecord,
  readApiErrorDto,
  readJsonSafe,
  type ApiErrorView,
} from "./shared";
import { getAccessToken } from "./supabase-server";
import {
  parseDeleteMessageResponse,
  isLabelList,
  isReactionList,
  parseEditMessageResponse,
  parseHumanWorkspacesResponse,
  parseInviteSummary,
  parseListMessageRevisionsResponse,
  parseThreadPreference,
  parseListThreadMessagesResponse,
  parseMarkConversationReadResponse,
  parseSearchMessagesResponse,
  parseSendMessageResponse,
  parseWorkspaceShellResponse,
  type WebListThreadMessagesResponse,
  type WebSearchMessagesResponse,
  type WebWorkspaceShellResponse,
} from "./workspace-shell-model";

export type ApiCallResult<T> =
  | { readonly ok: true; readonly status: number; readonly data: T }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: ApiErrorCode;
      readonly message: string;
      readonly details?: ApiErrorDetailsDto;
      readonly retryAfter?: string | undefined;
    };

const NO_ERROR_BODY = "not found";

function parseErrorPayload(raw: unknown, fallbackStatus: number): ApiErrorView {
  const parsed = readApiErrorDto(raw);
  if (parsed !== null) return parsed;
  if (fallbackStatus === 400) {
    return { code: "INVALID_INPUT", message: "invalid request" };
  }
  if (fallbackStatus === 401) {
    return { code: "UNAUTHENTICATED", message: "authentication required" };
  }
  if (fallbackStatus === 403) {
    return { code: "FORBIDDEN", message: "access denied" };
  }
  if (fallbackStatus === 404) {
    return { code: "CONVERSATION_UNAVAILABLE", message: NO_ERROR_BODY };
  }
  if (fallbackStatus === 409) {
    return { code: "CONFLICT", message: "request conflict" };
  }
  if (fallbackStatus === 429) {
    return { code: "RATE_LIMITED", message: "too many requests" };
  }
  return {
    code: "STORAGE_UNAVAILABLE",
    message: "workspace service temporarily unavailable",
  };
}

async function callApi<T>(params: {
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly path: string;
  readonly accessToken?: string | undefined;
  readonly workspaceId?: string | undefined;
  readonly query?: Readonly<Record<string, string | undefined>> | undefined;
  readonly body?: unknown;
  readonly parse: (raw: unknown) => T | undefined;
  readonly malformedMessage: string;
  readonly signal?: AbortSignal | undefined;
  readonly clientIp?: string | undefined;
  readonly onAnswer?: ((headers: Headers) => void) | undefined;
}): Promise<ApiCallResult<T>> {
  try {
    const url = new URL(params.path, getApiBaseUrl());
    if (params.query !== undefined) {
      for (const [key, value] of Object.entries(params.query)) {
        if (value !== undefined) {
          url.searchParams.set(key, value);
        }
      }
    }
    const headers: Record<string, string> = {
      accept: "application/json",
    };
    if (params.accessToken !== undefined) {
      headers.authorization = `Bearer ${params.accessToken}`;
    }
    if (params.workspaceId !== undefined) {
      headers["x-nech-workspace-id"] = params.workspaceId;
    }
    if (params.clientIp !== undefined) {
      Object.assign(headers, buildClientIpAttestationHeaders(params.clientIp));
    }
    const hasBody =
      params.method !== "GET" &&
      params.method !== "DELETE" &&
      params.body !== undefined;
    if (hasBody) {
      headers["content-type"] = "application/json";
    }
    const response = await fetch(url.toString(), {
      method: params.method,
      headers,
      ...(hasBody ? { body: JSON.stringify(params.body) } : {}),
      cache: "no-store",
      ...(params.signal !== undefined ? { signal: params.signal } : {}),
    });
    const raw = await readJsonSafe(response);
    params.onAnswer?.(response.headers);
    if (!response.ok) {
      const err = parseErrorPayload(raw, response.status);
      const retryAfter = response.headers.get("Retry-After") ?? undefined;
      return {
        ok: false,
        status: response.status,
        ...err,
        ...(retryAfter !== undefined ? { retryAfter } : {}),
      };
    }
    const parsed = params.parse(raw);
    if (parsed === undefined) {
      return {
        ok: false,
        status: 503,
        code: "STORAGE_UNAVAILABLE",
        message: params.malformedMessage,
      };
    }
    return { ok: true, status: response.status, data: parsed };
  } catch {
    return {
      ok: false,
      status: 503,
      code: "STORAGE_UNAVAILABLE",
      message: "workspace service temporarily unavailable",
    };
  }
}

function parseCreateWorkspaceResponse(
  raw: unknown,
): CreateWorkspaceResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.workspaceId !== "string" ||
    typeof raw.workspaceSlug !== "string" ||
    typeof raw.workspaceName !== "string" ||
    typeof raw.participantId !== "string" ||
    typeof raw.defaultConversationId !== "string" ||
    typeof raw.replayed !== "boolean"
  ) {
    return undefined;
  }
  return {
    workspaceId: raw.workspaceId,
    workspaceSlug: raw.workspaceSlug,
    workspaceName: raw.workspaceName,
    participantId: raw.participantId,
    defaultConversationId: raw.defaultConversationId,
    replayed: raw.replayed,
  };
}

function parseRenameWorkspaceResponse(
  raw: unknown,
): RenameWorkspaceResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.workspaceId !== "string" ||
    typeof raw.workspaceSlug !== "string" ||
    typeof raw.workspaceName !== "string" ||
    typeof raw.unchanged !== "boolean"
  ) {
    return undefined;
  }
  return {
    workspaceId: raw.workspaceId,
    workspaceSlug: raw.workspaceSlug,
    workspaceName: raw.workspaceName,
    unchanged: raw.unchanged,
  };
}

function parsePreviewInviteResponse(
  raw: unknown,
): PreviewWorkspaceInviteResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.workspaceSlug !== "string" ||
    typeof raw.workspaceName !== "string" ||
    (raw.role !== "admin" && raw.role !== "member") ||
    typeof raw.expiresAt !== "string"
  ) {
    return undefined;
  }
  return {
    workspaceSlug: raw.workspaceSlug,
    workspaceName: raw.workspaceName,
    role: raw.role,
    expiresAt: raw.expiresAt,
  };
}

function parseRedeemInviteResponse(
  raw: unknown,
): RedeemWorkspaceInviteResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.workspaceId !== "string" ||
    typeof raw.workspaceSlug !== "string" ||
    typeof raw.workspaceName !== "string" ||
    typeof raw.participantId !== "string" ||
    (raw.role !== "admin" && raw.role !== "member") ||
    (raw.defaultConversationId !== null &&
      typeof raw.defaultConversationId !== "string")
  ) {
    return undefined;
  }
  return {
    workspaceId: raw.workspaceId,
    workspaceSlug: raw.workspaceSlug,
    workspaceName: raw.workspaceName,
    participantId: raw.participantId,
    role: raw.role,
    defaultConversationId: raw.defaultConversationId,
  };
}

function parseIssueInviteResponse(
  raw: unknown,
): IssueWorkspaceInviteResponseDto | undefined {
  if (!isRecord(raw) || typeof raw.rawToken !== "string") return undefined;
  const invite = parseInviteSummary(raw.invite);
  if (invite === undefined) return undefined;
  return { invite, rawToken: raw.rawToken };
}

function parseListInvitesResponse(
  raw: unknown,
): ListWorkspaceInvitesResponseDto | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.invites)) return undefined;
  const invites: WorkspaceInviteSummaryDto[] = [];
  for (const item of raw.invites) {
    const parsed = parseInviteSummary(item);
    if (parsed === undefined) return undefined;
    invites.push(parsed);
  }
  return { invites };
}

function parseRevokeInviteResponse(
  raw: unknown,
): RevokeWorkspaceInviteResponseDto | undefined {
  if (!isRecord(raw)) return undefined;
  const invite = parseInviteSummary(raw.invite);
  if (invite === undefined) return undefined;
  return { invite };
}

function isConversationKind(
  value: unknown,
): value is ConversationMembershipResponseDto["kind"] {
  return (
    value === "public_channel" ||
    value === "private_channel" ||
    value === "dm" ||
    value === "group_dm"
  );
}

function parseConversationMembershipResponse(
  raw: unknown,
): ConversationMembershipResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    !isConversationKind(raw.kind) ||
    (raw.slug !== null && typeof raw.slug !== "string") ||
    (raw.groupPath != null && typeof raw.groupPath !== "string") ||
    (raw.name !== null && typeof raw.name !== "string") ||
    (raw.purpose !== null && typeof raw.purpose !== "string") ||
    typeof raw.instructionVersion !== "number" ||
    (raw.archivedAt !== null && typeof raw.archivedAt !== "string") ||
    !Array.isArray(raw.memberParticipantIds) ||
    !raw.memberParticipantIds.every((id) => typeof id === "string")
  ) {
    return undefined;
  }
  return {
    conversationId: raw.conversationId,
    kind: raw.kind,
    slug: raw.slug,
    name: raw.name,
    purpose: raw.purpose,
    groupPath: raw.groupPath ?? null,
    instructionVersion: raw.instructionVersion,
    archivedAt: raw.archivedAt,
    memberParticipantIds: raw.memberParticipantIds,
  };
}

function parseLeaveConversationResponse(
  raw: unknown,
): LeaveConversationResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.conversationId !== "string" ||
    raw.left !== true
  ) {
    return undefined;
  }
  return { conversationId: raw.conversationId, left: true };
}

function parseInstructionVersion(
  raw: unknown,
): ChannelInstructionVersionDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.conversationId !== "string" ||
    typeof raw.version !== "number" ||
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

function parseGetInstructionsResponse(
  raw: unknown,
): GetChannelInstructionsResponseDto | undefined {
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
  const versions: ChannelInstructionVersionDto[] = [];
  for (const item of raw.versions) {
    const parsed = parseInstructionVersion(item);
    if (parsed === undefined) return undefined;
    versions.push(parsed);
  }
  return { conversationId: raw.conversationId, latest, versions };
}

function parsePublishInstructionsResponse(
  raw: unknown,
): PublishChannelInstructionsResponseDto | undefined {
  if (!isRecord(raw)) return undefined;
  const instruction = parseInstructionVersion(raw.instruction);
  if (instruction === undefined) return undefined;
  return { instruction };
}

function parseIssueStreamTicketResponse(
  raw: unknown,
): IssueStreamTicketResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.ticket !== "string" ||
    !raw.ticket.startsWith("nech_rt_") ||
    typeof raw.expiresAt !== "string" ||
    typeof raw.streamExpiresAt !== "string" ||
    (raw.conversationId !== null && typeof raw.conversationId !== "string") ||
    (raw.includeOversight !== undefined &&
      typeof raw.includeOversight !== "boolean")
  ) {
    return undefined;
  }
  return {
    ticket: raw.ticket,
    expiresAt: raw.expiresAt,
    streamExpiresAt: raw.streamExpiresAt,
    conversationId: raw.conversationId,
    includeOversight: raw.includeOversight ?? false,
  };
}

export async function listWorkspaces(
  accessToken: string,
  options?: {
    readonly signal?: AbortSignal | undefined;
    readonly onAnswer?: ((headers: Headers) => void) | undefined;
  },
): Promise<ApiCallResult<HumanWorkspacesResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/me/workspaces",
    accessToken,
    parse: parseHumanWorkspacesResponse,
    malformedMessage: "malformed workspace discovery response",
    signal: options?.signal,
    onAnswer: options?.onAnswer,
  });
}

export async function createWorkspace(
  accessToken: string,
  input: CreateWorkspaceInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<CreateWorkspaceResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/me/workspaces",
    accessToken,
    body: input,
    parse: parseCreateWorkspaceResponse,
    malformedMessage: "malformed create workspace response",
    signal: options?.signal,
  });
}

export async function renameWorkspace(
  accessToken: string,
  workspaceId: string,
  input: RenameWorkspaceInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<RenameWorkspaceResponseDto>> {
  return callApi({
    method: "PATCH",
    path: "/v1/workspace",
    accessToken,
    workspaceId,
    body: input,
    parse: parseRenameWorkspaceResponse,
    malformedMessage: "malformed rename workspace response",
    signal: options?.signal,
  });
}

export async function previewWorkspaceInvite(
  accessToken: string,
  rawToken: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<PreviewWorkspaceInviteResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/invites/preview",
    accessToken,
    body: { token: rawToken },
    parse: parsePreviewInviteResponse,
    malformedMessage: "malformed invite preview response",
    signal: options?.signal,
  });
}

export async function redeemWorkspaceInvite(
  accessToken: string,
  input: { readonly token: string; readonly displayName?: string | undefined },
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<RedeemWorkspaceInviteResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/invites/redeem",
    accessToken,
    body: input,
    parse: parseRedeemInviteResponse,
    malformedMessage: "malformed invite redemption response",
    signal: options?.signal,
  });
}

export async function loadShell(
  accessToken: string,
  workspaceId: string,
  query?: WorkspaceShellInputDto,
  options?: {
    readonly signal?: AbortSignal | undefined;
    readonly onAnswer?: ((headers: Headers) => void) | undefined;
  },
): Promise<ApiCallResult<WebWorkspaceShellResponse>> {
  return callApi({
    method: "GET",
    path: "/v1/workspace-shell",
    accessToken,
    workspaceId,
    query: {
      channelSlug: query?.channelSlug,
      groupPrefix: query?.groupPrefix,
      conversationId: query?.conversationId,
      messageLimit:
        query?.messageLimit !== undefined
          ? String(query.messageLimit)
          : undefined,
      includeDirectory: query?.includeDirectory === true ? "true" : undefined,
      includeUnread: query?.includeUnread === true ? "true" : undefined,
    },
    parse: parseWorkspaceShellResponse,
    malformedMessage: "malformed workspace shell response",
    signal: options?.signal,
    onAnswer: options?.onAnswer,
  });
}

export async function sendMessage(
  accessToken: string,
  workspaceId: string,
  input: SendMessageInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<SendMessageResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/messages",
    accessToken,
    workspaceId,
    body: { ...input, syncExternal: input.syncExternal ?? true },
    parse: parseSendMessageResponse,
    malformedMessage: "malformed send message response",
    signal: options?.signal,
  });
}

export function changeThreadPreference(
  accessToken: string,
  workspaceId: string,
  threadRootMessageId: string,
  change:
    | { action: "snooze"; until: string }
    | { action: "unsnooze" | "follow" | "unfollow" },
  signal: AbortSignal,
) {
  const snooze = "/v1/inbox/snooze";
  const follow = `/v1/inbox/threads/${encodeURIComponent(threadRootMessageId)}/follow`;
  function route() {
    switch (change.action) {
      case "snooze":
        return {
          method: "POST",
          path: snooze,
          body: { threadRootMessageId, until: change.until },
        } as const;
      case "unsnooze":
        return {
          method: "DELETE",
          path: snooze,
          query: { threadRootMessageId },
        } as const;
      case "follow":
        return { method: "PUT", path: follow, body: {} } as const;
      case "unfollow":
        return { method: "DELETE", path: follow } as const;
      default:
        return change satisfies never;
    }
  }
  return callApi<ThreadPreferenceResponseDto>({
    accessToken,
    workspaceId,
    signal,
    ...route(),
    parse(raw) {
      const preference = parseThreadPreference(raw);
      return isRecord(raw) &&
        raw.threadRootMessageId === threadRootMessageId &&
        preference
        ? { threadRootMessageId, ...preference }
        : undefined;
    },
    malformedMessage: "Unable to read your thread settings.",
  });
}

export function changeThreadLabel(
  accessToken: string,
  workspaceId: string,
  input: SetThreadLabelInputDto | RemoveThreadLabelInputDto,
  signal: AbortSignal,
) {
  const { messageId, key, expectedValue } = input;
  return callApi<SetThreadLabelResponseDto | RemoveThreadLabelResponseDto>({
    accessToken,
    workspaceId,
    signal,
    path: `/v1/messages/${encodeURIComponent(messageId)}/labels`,
    ...("value" in input
      ? {
          method: "PUT",
          body: {
            key,
            value: input.value,
            expectedValue,
            ifUnset: input.ifUnset,
          },
        }
      : { method: "DELETE", query: { key, expectedValue } }),
    parse(raw) {
      if (
        !isRecord(raw) ||
        raw.messageId !== messageId ||
        raw.key !== key ||
        !isLabelList(raw.labels)
      )
        return undefined;
      if ("value" in input)
        return raw.value === input.value && typeof raw.changed === "boolean"
          ? {
              messageId,
              key,
              value: input.value,
              changed: raw.changed,
              labels: raw.labels,
            }
          : undefined;
      return typeof raw.removed === "boolean"
        ? { messageId, key, removed: raw.removed, labels: raw.labels }
        : undefined;
    },
    malformedMessage: "Invalid label response",
  });
}

function reactionRequest(
  accessToken: string,
  workspaceId: string,
  input: MessageReactionInputDto,
  method: "POST" | "DELETE",
  signal: AbortSignal,
) {
  return callApi<ReactToMessageResponseDto | UnreactToMessageResponseDto>({
    method,
    accessToken,
    workspaceId,
    signal,
    path: `/v1/messages/${encodeURIComponent(input.messageId)}/reactions`,
    ...(method === "POST"
      ? { body: { reaction: input.reaction } }
      : { query: { reaction: input.reaction } }),
    parse: (raw) => {
      if (
        !isRecord(raw) ||
        raw.messageId !== input.messageId ||
        raw.reaction !== input.reaction ||
        !isReactionList(raw.reactions)
      )
        return undefined;
      if (method === "POST" && typeof raw.added === "boolean")
        return { ...input, added: raw.added, reactions: raw.reactions };
      if (method === "DELETE" && typeof raw.removed === "boolean")
        return { ...input, removed: raw.removed, reactions: raw.reactions };
      return undefined;
    },
    malformedMessage: "Invalid reaction response",
  });
}
export function reactToMessage(
  accessToken: string,
  workspaceId: string,
  input: MessageReactionInputDto,
  signal: AbortSignal,
) {
  return reactionRequest(accessToken, workspaceId, input, "POST", signal);
}
export function unreactToMessage(
  accessToken: string,
  workspaceId: string,
  input: MessageReactionInputDto,
  signal: AbortSignal,
) {
  return reactionRequest(accessToken, workspaceId, input, "DELETE", signal);
}
export async function editMessage(
  accessToken: string,
  workspaceId: string,
  input: EditMessageInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<EditMessageResponseDto>> {
  return callApi({
    method: "PATCH",
    path: "/v1/messages",
    accessToken,
    workspaceId,
    body: input,
    parse: parseEditMessageResponse,
    malformedMessage: "malformed edit message response",
    signal: options?.signal,
  });
}

export async function deleteMessage(
  accessToken: string,
  workspaceId: string,
  conversationId: string,
  messageId: string,
  options?: {
    readonly deleteFiles?: true | undefined;
    readonly artefactIds?: readonly string[] | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<ApiCallResult<DeletedMessage>> {
  return callApi({
    method: "DELETE",
    path: "/v1/messages",
    accessToken,
    workspaceId,
    query: {
      conversationId,
      messageId,
      deleteFiles: options?.deleteFiles === true ? "true" : undefined,
      artefactIds: options?.artefactIds?.join(","),
    },
    parse: parseDeleteMessageResponse,
    malformedMessage: "malformed delete message response",
    signal: options?.signal,
  });
}

export async function previewMessageDeletion(
  accessToken: string,
  workspaceId: string,
  conversationId: string,
  messageId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<MessageDeletionPreview>> {
  return callApi({
    method: "GET",
    path: "/v1/messages/deletion",
    accessToken,
    workspaceId,
    query: { conversationId, messageId },
    parse: parseMessageDeletionPreview,
    malformedMessage: "malformed message deletion preview",
    signal: options?.signal,
  });
}

export async function listThreadMessages(
  accessToken: string,
  workspaceId: string,
  input: ListThreadMessagesInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<WebListThreadMessagesResponse>> {
  return callApi({
    method: "GET",
    path: "/v1/messages/thread",
    accessToken,
    workspaceId,
    query: {
      conversationId: input.conversationId,
      threadRootMessageId: input.threadRootMessageId,
      limit: input.limit !== undefined ? String(input.limit) : undefined,
      afterSequence: input.afterSequence,
    },
    parse: parseListThreadMessagesResponse,
    malformedMessage: "malformed thread messages response",
    signal: options?.signal,
  });
}

export async function listMessageRevisions(
  accessToken: string,
  workspaceId: string,
  conversationId: string,
  messageId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ListMessageRevisionsResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/messages/revisions",
    accessToken,
    workspaceId,
    query: { conversationId, messageId },
    parse: parseListMessageRevisionsResponse,
    malformedMessage: "malformed message revisions response",
    signal: options?.signal,
  });
}

export async function searchMessages(
  accessToken: string,
  workspaceId: string,
  input: SearchMessagesInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<WebSearchMessagesResponse>> {
  return callApi({
    method: "GET",
    path: "/v1/messages/search",
    accessToken,
    workspaceId,
    query: {
      query: input.query,
      conversationId: input.conversationId,
      groupPrefix: input.groupPrefix,
      senderParticipantId: input.senderParticipantId,
      limit: input.limit !== undefined ? String(input.limit) : undefined,
    },
    parse: parseSearchMessagesResponse,
    malformedMessage: "malformed message search response",
    signal: options?.signal,
  });
}

export async function markConversationRead(
  accessToken: string,
  workspaceId: string,
  input: MarkConversationReadInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<MarkConversationReadResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/conversations/read",
    accessToken,
    workspaceId,
    body: input,
    parse: parseMarkConversationReadResponse,
    malformedMessage: "malformed mark read response",
    signal: options?.signal,
  });
}

export async function listWorkspaceInvites(
  accessToken: string,
  workspaceId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ListWorkspaceInvitesResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/workspace-invites",
    accessToken,
    workspaceId,
    parse: parseListInvitesResponse,
    malformedMessage: "malformed workspace invites response",
    signal: options?.signal,
  });
}

export async function issueWorkspaceInvite(
  accessToken: string,
  workspaceId: string,
  input: IssueWorkspaceInviteInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<IssueWorkspaceInviteResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/workspace-invites",
    accessToken,
    workspaceId,
    body: input,
    parse: parseIssueInviteResponse,
    malformedMessage: "malformed issue invite response",
    signal: options?.signal,
  });
}

export async function revokeWorkspaceInvite(
  accessToken: string,
  workspaceId: string,
  inviteId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<RevokeWorkspaceInviteResponseDto>> {
  return callApi({
    method: "DELETE",
    path: "/v1/workspace-invites",
    accessToken,
    workspaceId,
    query: { inviteId },
    parse: parseRevokeInviteResponse,
    malformedMessage: "malformed revoke invite response",
    signal: options?.signal,
  });
}

export async function createChannel(
  accessToken: string,
  workspaceId: string,
  input: CreateChannelInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ConversationMembershipResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/channels",
    accessToken,
    workspaceId,
    body: { ...input, groupPath: input.groupPath },
    parse: parseConversationMembershipResponse,
    malformedMessage: "malformed create channel response",
    signal: options?.signal,
  });
}

export async function updateChannel(
  accessToken: string,
  workspaceId: string,
  input: UpdateChannelInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ConversationMembershipResponseDto>> {
  return callApi({
    method: "PATCH",
    path: "/v1/channels",
    accessToken,
    workspaceId,
    body: { ...input, groupPath: input.groupPath },
    parse: parseConversationMembershipResponse,
    malformedMessage: "malformed update channel response",
    signal: options?.signal,
  });
}

export async function archiveChannel(
  accessToken: string,
  workspaceId: string,
  conversationId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ConversationMembershipResponseDto>> {
  return callApi({
    method: "DELETE",
    path: "/v1/channels",
    accessToken,
    workspaceId,
    query: { conversationId },
    parse: parseConversationMembershipResponse,
    malformedMessage: "malformed archive channel response",
    signal: options?.signal,
  });
}

export async function joinChannel(
  accessToken: string,
  workspaceId: string,
  conversationId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ConversationMembershipResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/channels/join",
    accessToken,
    workspaceId,
    body: { conversationId },
    parse: parseConversationMembershipResponse,
    malformedMessage: "malformed join channel response",
    signal: options?.signal,
  });
}

export async function leaveChannel(
  accessToken: string,
  workspaceId: string,
  conversationId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<LeaveConversationResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/channels/leave",
    accessToken,
    workspaceId,
    body: { conversationId },
    parse: parseLeaveConversationResponse,
    malformedMessage: "malformed leave channel response",
    signal: options?.signal,
  });
}

export async function addChannelMember(
  accessToken: string,
  workspaceId: string,
  input: AddConversationMemberInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ConversationMembershipResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/channel-members",
    accessToken,
    workspaceId,
    body: input,
    parse: parseConversationMembershipResponse,
    malformedMessage: "malformed add channel member response",
    signal: options?.signal,
  });
}

export async function removeChannelMember(
  accessToken: string,
  workspaceId: string,
  conversationId: string,
  participantId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ConversationMembershipResponseDto>> {
  return callApi({
    method: "DELETE",
    path: "/v1/channel-members",
    accessToken,
    workspaceId,
    query: { conversationId, participantId },
    parse: parseConversationMembershipResponse,
    malformedMessage: "malformed remove channel member response",
    signal: options?.signal,
  });
}

export async function updateChannelMemberRole(
  accessToken: string,
  workspaceId: string,
  input: UpdateChannelMemberRoleInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ConversationMembershipResponseDto>> {
  return callApi({
    method: "PATCH",
    path: "/v1/channel-members",
    accessToken,
    workspaceId,
    body: input,
    parse: parseConversationMembershipResponse,
    malformedMessage: "malformed update member role response",
    signal: options?.signal,
  });
}

export async function getChannelInstructions(
  accessToken: string,
  workspaceId: string,
  conversationId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<GetChannelInstructionsResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/channel-instructions",
    accessToken,
    workspaceId,
    query: { conversationId },
    parse: parseGetInstructionsResponse,
    malformedMessage: "malformed channel instructions response",
    signal: options?.signal,
  });
}

export async function publishChannelInstructions(
  accessToken: string,
  workspaceId: string,
  input: PublishChannelInstructionsInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<PublishChannelInstructionsResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/channel-instructions",
    accessToken,
    workspaceId,
    body: input,
    parse: parsePublishInstructionsResponse,
    malformedMessage: "malformed publish instructions response",
    signal: options?.signal,
  });
}

export async function createDirectMessage(
  accessToken: string,
  workspaceId: string,
  input: CreateDirectMessageInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ConversationMembershipResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/direct-messages",
    accessToken,
    workspaceId,
    body: input,
    parse: parseConversationMembershipResponse,
    malformedMessage: "malformed direct message response",
    signal: options?.signal,
  });
}

export async function addDirectMessageMember(
  accessToken: string,
  workspaceId: string,
  input: AddConversationMemberInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ConversationMembershipResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/direct-message-members",
    accessToken,
    workspaceId,
    body: input,
    parse: parseConversationMembershipResponse,
    malformedMessage: "malformed direct message member response",
    signal: options?.signal,
  });
}

export async function leaveDirectMessage(
  accessToken: string,
  workspaceId: string,
  conversationId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<LeaveConversationResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/direct-messages/leave",
    accessToken,
    workspaceId,
    body: { conversationId },
    parse: parseLeaveConversationResponse,
    malformedMessage: "malformed leave direct message response",
    signal: options?.signal,
  });
}

export async function issueRealtimeTicket(
  accessToken: string,
  workspaceId: string,
  input: IssueStreamTicketInputDto = {},
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<IssueStreamTicketResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/realtime/tickets",
    accessToken,
    workspaceId,
    body: input,
    parse: parseIssueStreamTicketResponse,
    malformedMessage: "malformed realtime stream ticket response",
    signal: options?.signal,
  });
}

export type SubmitShellMessageOutcome =
  | { readonly kind: "ok"; readonly message: SendMessageResponseDto }
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "not_found" }
  | {
      readonly kind: "error";
      readonly status: number;
      readonly code: ApiErrorCode;
      readonly message: string;
    };

export async function submitShellMessage(
  workspaceSlug: string,
  input: SendMessageInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<SubmitShellMessageOutcome> {
  const session = await getAccessToken();
  if (!session.authenticated) {
    if (session.reason === "auth_unavailable") {
      return {
        kind: "error",
        status: 503,
        code: "STORAGE_UNAVAILABLE",
        message: "authentication service temporarily unavailable",
      };
    }
    return { kind: "unauthenticated" };
  }

  const discovered = await listWorkspaces(session.accessToken, options);
  if (!discovered.ok) {
    if (discovered.status === 401) {
      return { kind: "unauthenticated" };
    }
    return {
      kind: "error",
      status: discovered.status,
      code: discovered.code,
      message: discovered.message,
    };
  }

  const membership = discovered.data.workspaces.find(
    (item) => item.workspaceSlug === workspaceSlug,
  );
  if (membership === undefined) {
    return { kind: "not_found" };
  }

  const posted = await sendMessage(
    session.accessToken,
    membership.workspaceId,
    input,
    options,
  );
  if (!posted.ok) {
    if (posted.status === 401) {
      return { kind: "unauthenticated" };
    }
    return {
      kind: "error",
      status: posted.status,
      code: posted.code,
      message: posted.message,
    };
  }

  return { kind: "ok", message: posted.data };
}

export type { ParticipantScopeDto };

function parseUpdateConnectionResponse(
  raw: unknown,
): UpdateConnectionResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.connectionId !== "string" ||
    (raw.destinationUrl !== null && typeof raw.destinationUrl !== "string") ||
    (raw.provider !== undefined && typeof raw.provider !== "string") ||
    typeof raw.updatedAt !== "string"
  ) {
    return undefined;
  }
  return {
    connectionId: raw.connectionId,
    destinationUrl: raw.destinationUrl,
    ...(raw.provider !== undefined ? { provider: raw.provider } : {}),
    updatedAt: raw.updatedAt,
  };
}

function parseRevokeConnectionResponse(
  raw: unknown,
): RevokeConnectionResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.connectionId !== "string" ||
    typeof raw.revokedAt !== "string"
  ) {
    return undefined;
  }
  return {
    connectionId: raw.connectionId,
    revokedAt: raw.revokedAt,
  };
}

function parseIssueCredentialResponse(
  raw: unknown,
): IssueCredentialResponseDto | undefined {
  if (!isRecord(raw)) return undefined;
  const scopes = parseScopeArray(raw.scopes);
  if (
    scopes === undefined ||
    typeof raw.credentialId !== "string" ||
    typeof raw.connectionId !== "string" ||
    typeof raw.participantId !== "string" ||
    typeof raw.rawToken !== "string" ||
    typeof raw.tokenPrefix !== "string" ||
    typeof raw.tokenHint !== "string" ||
    typeof raw.createdAt !== "string" ||
    (raw.expiresAt !== null && typeof raw.expiresAt !== "string")
  ) {
    return undefined;
  }
  return {
    credentialId: raw.credentialId,
    connectionId: raw.connectionId,
    participantId: raw.participantId,
    rawToken: raw.rawToken,
    tokenPrefix: raw.tokenPrefix,
    tokenHint: raw.tokenHint,
    scopes,
    createdAt: raw.createdAt,
    expiresAt: raw.expiresAt,
  };
}

function parseRotateCredentialResponse(
  raw: unknown,
): RotateCredentialResponseDto | undefined {
  if (!isRecord(raw)) return undefined;
  const scopes = parseScopeArray(raw.scopes);
  if (
    scopes === undefined ||
    typeof raw.newCredentialId !== "string" ||
    typeof raw.oldCredentialId !== "string" ||
    typeof raw.connectionId !== "string" ||
    typeof raw.participantId !== "string" ||
    typeof raw.rawToken !== "string" ||
    typeof raw.tokenPrefix !== "string" ||
    typeof raw.tokenHint !== "string" ||
    typeof raw.createdAt !== "string" ||
    (raw.oldExpiresAt !== null && typeof raw.oldExpiresAt !== "string") ||
    (raw.oldRevokedAt !== null && typeof raw.oldRevokedAt !== "string")
  ) {
    return undefined;
  }
  return {
    newCredentialId: raw.newCredentialId,
    oldCredentialId: raw.oldCredentialId,
    connectionId: raw.connectionId,
    participantId: raw.participantId,
    rawToken: raw.rawToken,
    tokenPrefix: raw.tokenPrefix,
    tokenHint: raw.tokenHint,
    scopes,
    createdAt: raw.createdAt,
    oldExpiresAt: raw.oldExpiresAt,
    oldRevokedAt: raw.oldRevokedAt,
  };
}

function parseRevokeCredentialResponse(
  raw: unknown,
): RevokeCredentialResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.credentialId !== "string" ||
    typeof raw.revokedAt !== "string"
  ) {
    return undefined;
  }
  return {
    credentialId: raw.credentialId,
    revokedAt: raw.revokedAt,
  };
}

function parseSetSigningSecretResponse(
  raw: unknown,
): SetSigningSecretResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.secretId !== "string" ||
    typeof raw.connectionId !== "string" ||
    !isSigningSecretPurpose(raw.purpose) ||
    typeof raw.version !== "number" ||
    typeof raw.keyId !== "string" ||
    typeof raw.createdAt !== "string" ||
    (raw.previousSecretId !== null &&
      typeof raw.previousSecretId !== "string") ||
    (raw.previousNotAfter !== null &&
      typeof raw.previousNotAfter !== "string") ||
    (raw.signingSecret !== undefined && typeof raw.signingSecret !== "string")
  ) {
    return undefined;
  }
  return {
    secretId: raw.secretId,
    connectionId: raw.connectionId,
    purpose: raw.purpose,
    version: raw.version,
    keyId: raw.keyId,
    createdAt: raw.createdAt,
    previousSecretId: raw.previousSecretId,
    previousNotAfter: raw.previousNotAfter,
    ...(raw.signingSecret !== undefined
      ? { signingSecret: raw.signingSecret }
      : {}),
  };
}

function parseRevokeSigningSecretResponse(
  raw: unknown,
): RevokeSigningSecretResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.secretId !== "string" ||
    typeof raw.revokedAt !== "string"
  ) {
    return undefined;
  }
  return {
    secretId: raw.secretId,
    revokedAt: raw.revokedAt,
  };
}

export type OAuthAuthorizeValidationDto =
  | {
      readonly valid: true;
      readonly clientId: string;
      readonly clientIdKind?: "dcr" | "cimd" | undefined;
      readonly clientIdHost?: string | undefined;
      readonly clientName: string;
      readonly redirectUri: string;
      readonly resource: string;
      readonly codeChallenge: string;
      readonly scopes: readonly ParticipantScopeDto[];
      readonly state?: string | undefined;
      readonly logoUri?: string | undefined;
      readonly clientUri?: string | undefined;
      readonly policyUri?: string | undefined;
      readonly tosUri?: string | undefined;
    }
  | {
      readonly valid: false;
      readonly redirectAllowed: false;
      readonly error: string;
      readonly errorDescription: string;
    }
  | {
      readonly valid: false;
      readonly redirectAllowed: true;
      readonly redirectTo: string;
      readonly error: string;
      readonly errorDescription: string;
    };

function parseOptionalClientMetadataUri(
  raw: unknown,
  field: ClientMetadataUriField,
):
  | { readonly ok: true; readonly value: string | undefined }
  | { readonly ok: false } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== "string") {
    return { ok: false };
  }
  const checked = validateClientMetadataUri(raw, field);
  return { ok: true, value: checked.ok ? checked.uri : undefined };
}

function parseOAuthAuthorizeValidation(
  raw: unknown,
): OAuthAuthorizeValidationDto | undefined {
  if (!isRecord(raw) || typeof raw.valid !== "boolean") return undefined;
  if (raw.valid) {
    const scopes = parseScopeArray(raw.scopes);
    const logoUri = parseOptionalClientMetadataUri(raw.logoUri, "logo_uri");
    const clientUri = parseOptionalClientMetadataUri(
      raw.clientUri,
      "client_uri",
    );
    const policyUri = parseOptionalClientMetadataUri(
      raw.policyUri,
      "policy_uri",
    );
    const tosUri = parseOptionalClientMetadataUri(raw.tosUri, "tos_uri");
    const clientIdKind =
      raw.clientIdKind === undefined
        ? undefined
        : raw.clientIdKind === "dcr" || raw.clientIdKind === "cimd"
          ? raw.clientIdKind
          : null;
    const clientIdHost =
      raw.clientIdHost === undefined
        ? undefined
        : typeof raw.clientIdHost === "string" && raw.clientIdHost.length > 0
          ? raw.clientIdHost
          : null;
    if (
      scopes === undefined ||
      typeof raw.clientId !== "string" ||
      clientIdKind === null ||
      clientIdHost === null ||
      typeof raw.clientName !== "string" ||
      typeof raw.redirectUri !== "string" ||
      typeof raw.resource !== "string" ||
      typeof raw.codeChallenge !== "string" ||
      (raw.state !== undefined && typeof raw.state !== "string") ||
      !logoUri.ok ||
      !clientUri.ok ||
      !policyUri.ok ||
      !tosUri.ok
    ) {
      return undefined;
    }
    return {
      valid: true,
      clientId: raw.clientId,
      ...(clientIdKind !== undefined ? { clientIdKind } : {}),
      ...(clientIdHost !== undefined ? { clientIdHost } : {}),
      clientName: raw.clientName,
      redirectUri: raw.redirectUri,
      resource: raw.resource,
      codeChallenge: raw.codeChallenge,
      scopes,
      ...(raw.state !== undefined ? { state: raw.state } : {}),
      ...(logoUri.value !== undefined ? { logoUri: logoUri.value } : {}),
      ...(clientUri.value !== undefined ? { clientUri: clientUri.value } : {}),
      ...(policyUri.value !== undefined ? { policyUri: policyUri.value } : {}),
      ...(tosUri.value !== undefined ? { tosUri: tosUri.value } : {}),
    };
  }
  if (
    typeof raw.redirectAllowed !== "boolean" ||
    typeof raw.error !== "string" ||
    typeof raw.errorDescription !== "string"
  ) {
    return undefined;
  }
  if (raw.redirectAllowed) {
    if (typeof raw.redirectTo !== "string") return undefined;
    return {
      valid: false,
      redirectAllowed: true,
      redirectTo: raw.redirectTo,
      error: raw.error,
      errorDescription: raw.errorDescription,
    };
  }
  return {
    valid: false,
    redirectAllowed: false,
    error: raw.error,
    errorDescription: raw.errorDescription,
  };
}

function parseApproveOAuthResponse(
  raw: unknown,
): ApproveOAuthResponseDto | undefined {
  if (!isRecord(raw)) return undefined;
  const scopes = parseScopeArray(raw.scopes);
  if (
    scopes === undefined ||
    typeof raw.code !== "string" ||
    typeof raw.redirectTo !== "string" ||
    typeof raw.connectionId !== "string" ||
    typeof raw.expiresAt !== "string"
  ) {
    return undefined;
  }
  return {
    code: raw.code,
    redirectTo: raw.redirectTo,
    connectionId: raw.connectionId,
    scopes,
    expiresAt: raw.expiresAt,
  };
}

export async function validateOAuthAuthorize(
  params: {
    readonly client_id?: string | undefined;
    readonly redirect_uri?: string | undefined;
    readonly response_type?: string | undefined;
    readonly code_challenge?: string | undefined;
    readonly code_challenge_method?: string | undefined;
    readonly scope?: string | undefined;
    readonly resource?: string | undefined;
    readonly state?: string | undefined;
  },
  options?: {
    readonly signal?: AbortSignal | undefined;
    readonly clientIp?: string | undefined;
  },
): Promise<ApiCallResult<OAuthAuthorizeValidationDto>> {
  return callApi({
    method: "POST",
    path: "/oauth/authorize/validate",
    body: params,
    parse: parseOAuthAuthorizeValidation,
    malformedMessage: "malformed OAuth validation response",
    signal: options?.signal,
    clientIp: options?.clientIp,
  });
}

export async function approveOAuthAuthorization(
  accessToken: string,
  workspaceId: string,
  input: ApproveOAuthInputDto,
  options?: {
    readonly signal?: AbortSignal | undefined;
    readonly clientIp?: string | undefined;
  },
): Promise<ApiCallResult<ApproveOAuthResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/oauth/approve",
    accessToken,
    workspaceId,
    body: input,
    parse: parseApproveOAuthResponse,
    malformedMessage: "malformed OAuth approval response",
    signal: options?.signal,
    clientIp: options?.clientIp,
  });
}

export async function listConnections(
  accessToken: string,
  workspaceId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ListConnectionsResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/connections",
    accessToken,
    workspaceId,
    parse: parseListConnectionsResponse,
    malformedMessage: "malformed connections list response",
    signal: options?.signal,
  });
}

export async function listConnectionApprovals(
  accessToken: string,
  workspaceId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ConnectionApprovalsView>> {
  return callApi({
    method: "GET",
    path: "/v1/connection-approvals",
    accessToken,
    workspaceId,
    parse: parseConnectionApprovals,
    malformedMessage: "malformed connection approvals response",
    signal: options?.signal,
  });
}

export async function createConnection(
  accessToken: string,
  workspaceId: string,
  input: CreateConnectionInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<CreateConnectionResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/connections",
    accessToken,
    workspaceId,
    body: input,
    parse: parseCreateConnectionClientResponse,
    malformedMessage: "malformed create connection response",
    signal: options?.signal,
  });
}

export async function updateConnection(
  accessToken: string,
  workspaceId: string,
  input: UpdateConnectionInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<UpdateConnectionResponseDto>> {
  return callApi({
    method: "PATCH",
    path: "/v1/connections",
    accessToken,
    workspaceId,
    body: input,
    parse: parseUpdateConnectionResponse,
    malformedMessage: "malformed update connection response",
    signal: options?.signal,
  });
}

export async function revokeConnection(
  accessToken: string,
  workspaceId: string,
  input: RevokeConnectionInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<RevokeConnectionResponseDto>> {
  return callApi({
    method: "DELETE",
    path: "/v1/connections",
    accessToken,
    workspaceId,
    query: {
      connectionId: input.connectionId,
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
    },
    parse: parseRevokeConnectionResponse,
    malformedMessage: "malformed revoke connection response",
    signal: options?.signal,
  });
}

export async function listConnectionCredentials(
  accessToken: string,
  workspaceId: string,
  connectionId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ListConnectionCredentialsResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/connection-credentials",
    accessToken,
    workspaceId,
    query: { connectionId },
    parse: parseListCredentialsResponse,
    malformedMessage: "malformed connection credentials response",
    signal: options?.signal,
  });
}

export async function issueConnectionCredential(
  accessToken: string,
  workspaceId: string,
  input: IssueCredentialInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<IssueCredentialResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/connection-credentials",
    accessToken,
    workspaceId,
    body: input,
    parse: parseIssueCredentialResponse,
    malformedMessage: "malformed issue credential response",
    signal: options?.signal,
  });
}

export async function rotateConnectionCredential(
  accessToken: string,
  workspaceId: string,
  input: RotateCredentialInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<RotateCredentialResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/connection-credentials/rotate",
    accessToken,
    workspaceId,
    body: input,
    parse: parseRotateCredentialResponse,
    malformedMessage: "malformed rotate credential response",
    signal: options?.signal,
  });
}

export async function revokeConnectionCredential(
  accessToken: string,
  workspaceId: string,
  input: RevokeCredentialInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<RevokeCredentialResponseDto>> {
  return callApi({
    method: "DELETE",
    path: "/v1/connection-credentials",
    accessToken,
    workspaceId,
    query: {
      credentialId: input.credentialId,
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
    },
    parse: parseRevokeCredentialResponse,
    malformedMessage: "malformed revoke credential response",
    signal: options?.signal,
  });
}

export async function listConnectionSigningSecrets(
  accessToken: string,
  workspaceId: string,
  connectionId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ListSigningSecretsResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/connection-signing-secrets",
    accessToken,
    workspaceId,
    query: { connectionId },
    parse: parseListSigningSecretsResponse,
    malformedMessage: "malformed signing secrets list response",
    signal: options?.signal,
  });
}

export async function setConnectionSigningSecret(
  accessToken: string,
  workspaceId: string,
  input: SetSigningSecretInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<SetSigningSecretResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/connection-signing-secrets",
    accessToken,
    workspaceId,
    body: input,
    parse: parseSetSigningSecretResponse,
    malformedMessage: "malformed set signing secret response",
    signal: options?.signal,
  });
}

export async function revokeConnectionSigningSecret(
  accessToken: string,
  workspaceId: string,
  secretId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<RevokeSigningSecretResponseDto>> {
  return callApi({
    method: "DELETE",
    path: "/v1/connection-signing-secrets",
    accessToken,
    workspaceId,
    query: { secretId },
    parse: parseRevokeSigningSecretResponse,
    malformedMessage: "malformed revoke signing secret response",
    signal: options?.signal,
  });
}

export async function listDeliveries(
  accessToken: string,
  workspaceId: string,
  query: ListDeliveriesInputDto = {},
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ListDeliveriesResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/deliveries",
    accessToken,
    workspaceId,
    query: {
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.connectionId !== undefined
        ? { connectionId: query.connectionId }
        : {}),
      ...(query.beforeDeliveryId !== undefined
        ? { beforeDeliveryId: query.beforeDeliveryId }
        : {}),
      ...(query.limit !== undefined ? { limit: String(query.limit) } : {}),
    },
    parse: parseListDeliveriesResponse,
    malformedMessage: "malformed deliveries list response",
    signal: options?.signal,
  });
}

export async function redriveDeliveries(
  accessToken: string,
  workspaceId: string,
  input: RedriveDeliveriesInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<RedriveDeliveriesResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/deliveries/redrive",
    accessToken,
    workspaceId,
    body: input,
    parse: parseRedriveDeliveriesResponse,
    malformedMessage: "malformed redrive deliveries response",
    signal: options?.signal,
  });
}

export async function listRequests(
  accessToken: string,
  workspaceId: string,
  query: ListRequestsInputDto = {},
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ListRequestsResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/requests",
    accessToken,
    workspaceId,
    query: {
      ...(query.conversationId !== undefined
        ? { conversationId: query.conversationId }
        : {}),
      ...(query.role !== undefined ? { role: query.role } : {}),
      ...(query.readyOnly === undefined
        ? {}
        : { readyOnly: String(query.readyOnly) }),
      ...(query.matchCapabilities === undefined
        ? {}
        : { matchCapabilities: String(query.matchCapabilities) }),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.limit !== undefined ? { limit: String(query.limit) } : {}),
      ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
    },
    parse: parseListRequestsResponse,
    malformedMessage: "malformed requests list response",
    signal: options?.signal,
  });
}

export async function createRequest(
  accessToken: string,
  workspaceId: string,
  input: CreateRequestInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<CreateRequestResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/requests",
    accessToken,
    workspaceId,
    body: input,
    parse: parseCreateRequestResponse,
    malformedMessage: "malformed create request response",
    signal: options?.signal,
  });
}

export async function getRequestStatus(
  accessToken: string,
  workspaceId: string,
  requestId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<GetRequestStatusResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/requests/status",
    accessToken,
    workspaceId,
    query: { requestId },
    parse: parseGetRequestStatusResponse,
    malformedMessage: "malformed request status response",
    signal: options?.signal,
  });
}

export async function acceptRequest(
  accessToken: string,
  workspaceId: string,
  input: AcceptRequestInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionRequestResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/requests/accept",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionRequestResponse,
    malformedMessage: "malformed accept request response",
    signal: options?.signal,
  });
}

export async function declineRequest(
  accessToken: string,
  workspaceId: string,
  input: DeclineRequestInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionRequestResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/requests/decline",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionRequestResponse,
    malformedMessage: "malformed decline request response",
    signal: options?.signal,
  });
}

export async function askRequestInput(
  accessToken: string,
  workspaceId: string,
  input: AskRequestInputInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionRequestResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/requests/ask-input",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionRequestResponse,
    malformedMessage: "malformed ask request input response",
    signal: options?.signal,
  });
}

export async function provideRequestInput(
  accessToken: string,
  workspaceId: string,
  input: ProvideRequestInputInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionRequestResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/requests/provide-input",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionRequestResponse,
    malformedMessage: "malformed provide request input response",
    signal: options?.signal,
  });
}

export async function respondToRequest(
  accessToken: string,
  workspaceId: string,
  input: RespondToRequestInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionRequestResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/requests/respond",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionRequestResponse,
    malformedMessage: "malformed respond to request response",
    signal: options?.signal,
  });
}

export async function completeRequest(
  accessToken: string,
  workspaceId: string,
  input: CompleteRequestInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionRequestResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/requests/complete",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionRequestResponse,
    malformedMessage: "malformed complete request response",
    signal: options?.signal,
  });
}

export async function returnRequest(
  accessToken: string,
  workspaceId: string,
  input: ReturnRequestInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionRequestResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/requests/return",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionRequestResponse,
    malformedMessage: "malformed return request response",
    signal: options?.signal,
  });
}

export async function failRequest(
  accessToken: string,
  workspaceId: string,
  input: FailRequestInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionRequestResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/requests/fail",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionRequestResponse,
    malformedMessage: "malformed fail request response",
    signal: options?.signal,
  });
}

export async function cancelRequest(
  accessToken: string,
  workspaceId: string,
  input: CancelRequestInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionRequestResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/requests/cancel",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionRequestResponse,
    malformedMessage: "malformed cancel request response",
    signal: options?.signal,
  });
}

export async function adminCancelRequest(
  accessToken: string,
  workspaceId: string,
  input: AdminCancelRequestInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<AdminCancelRequestResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/requests/admin-cancel",
    accessToken,
    workspaceId,
    body: input,
    parse: parseAdminCancelRequestResponse,
    malformedMessage: "malformed admin cancel request response",
    signal: options?.signal,
  });
}

export async function listArtefacts(
  accessToken: string,
  workspaceId: string,
  query: ListArtefactsInputDto = {},
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ListArtefactsResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/artefacts",
    accessToken,
    workspaceId,
    query: {
      ...(query.conversationId !== undefined
        ? { conversationId: query.conversationId }
        : {}),
      ...(query.requestId !== undefined ? { requestId: query.requestId } : {}),
      ...(query.includeRevoked !== undefined
        ? { includeRevoked: query.includeRevoked ? "true" : "false" }
        : {}),
      ...(query.limit !== undefined ? { limit: String(query.limit) } : {}),
      ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
    },
    parse: parseListArtefactsResponse,
    malformedMessage: "malformed artefacts list response",
    signal: options?.signal,
  });
}

export async function getArtefact(
  accessToken: string,
  workspaceId: string,
  input: GetArtefactInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<GetArtefactResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/artefacts/detail",
    accessToken,
    workspaceId,
    query: {
      artefactId: input.artefactId,
      ...(input.versionNumber !== undefined
        ? { versionNumber: String(input.versionNumber) }
        : {}),
      ...(input.includeContent !== undefined
        ? { includeContent: input.includeContent ? "true" : "false" }
        : {}),
    },
    parse: parseGetArtefactResponse,
    malformedMessage: "malformed artefact detail response",
    signal: options?.signal,
  });
}

export async function publishArtefact(
  accessToken: string,
  workspaceId: string,
  input: PublishArtefactInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<PublishArtefactResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/artefacts",
    accessToken,
    workspaceId,
    body: input,
    parse: parsePublishArtefactResponse,
    malformedMessage: "malformed publish artefact response",
    signal: options?.signal,
  });
}

export async function startUpload(
  accessToken: string,
  workspaceId: string,
  input: StartUploadInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<StartUploadResponseDto>> {
  const result = await callApi({
    method: "POST",
    path: "/v1/artefacts/uploads",
    accessToken,
    workspaceId,
    body: input,
    parse: parseStartUploadResponse,
    malformedMessage: "malformed start upload response",
    signal: options?.signal,
  });
  const hasNoDoor =
    !result.ok && result.status === 404 && result.message === NO_ERROR_BODY;
  return hasNoDoor
    ? {
        ok: false,
        status: 503,
        code: "STORAGE_UNAVAILABLE",
        message: "the API has no door for a large file",
      }
    : result;
}

export async function closeUpload(
  accessToken: string,
  workspaceId: string,
  input: CloseUploadInputDto,
): Promise<ApiCallResult<CloseUploadResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/artefacts/uploads/close",
    accessToken,
    workspaceId,
    body: input,
    parse: parseCloseUploadResponse,
    malformedMessage: "malformed close upload response",
  });
}

export async function uploadArtefactMultipart(
  accessToken: string,
  workspaceId: string,
  contentType: string,
  bodyBytes: ArrayBuffer,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<PublishArtefactResponseDto>> {
  try {
    const url = new URL("/v1/artefacts/upload", getApiBaseUrl());
    const response = await fetch(url.toString(), {
      method: "POST",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${accessToken}`,
        "x-nech-workspace-id": workspaceId,
        "content-type": contentType,
      },
      body: bodyBytes,
      cache: "no-store",
      redirect: "manual",
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
    });
    const raw = await readJsonSafe(response);
    if (!response.ok) {
      const err = parseErrorPayload(raw, response.status);
      const retryAfter = response.headers.get("Retry-After") ?? undefined;
      return {
        ok: false,
        status: response.status,
        ...err,
        ...(retryAfter !== undefined ? { retryAfter } : {}),
      };
    }
    const parsed = parsePublishArtefactResponse(raw);
    if (parsed === undefined) {
      return {
        ok: false,
        status: 503,
        code: "STORAGE_UNAVAILABLE",
        message: "malformed upload artefact response",
      };
    }
    return { ok: true, status: response.status, data: parsed };
  } catch {
    return {
      ok: false,
      status: 503,
      code: "STORAGE_UNAVAILABLE",
      message: "workspace service temporarily unavailable",
    };
  }
}

export interface DownloadedArtefactBinary {
  readonly body: ReadableStream<Uint8Array> | null;
  readonly contentLength: string | null;
  readonly contentType: string;
  readonly contentDisposition: string;
  readonly sha256: string | null;
  readonly versionNumber: string | null;
}

export async function downloadArtefactBinary(
  accessToken: string,
  workspaceId: string,
  artefactId: string,
  versionNumber?: number,
  options?: {
    readonly signal?: AbortSignal | undefined;
    readonly pendingAnswerId?: string | undefined;
  },
): Promise<ApiCallResult<DownloadedArtefactBinary>> {
  return downloadBinary(
    accessToken,
    workspaceId,
    `/v1/artefacts/${encodeURIComponent(artefactId)}/download`,
    {
      version: versionNumber?.toString(),
      [HELD_TEXT_QUERY_NAME]: options?.pendingAnswerId,
    },
    options?.signal,
  );
}
export function downloadWorkspaceExport(
  ctx: WorkspaceRouteContext,
  exportId: string,
  signal: AbortSignal,
) {
  return downloadBinary(
    ctx.accessToken,
    ctx.workspaceId,
    `/v1/exports/${encodeURIComponent(exportId)}/download`,
    {},
    signal,
  );
}
type ApiFailure = Extract<ApiCallResult<never>, { readonly ok: false }>;

async function requestBinary(input: {
  readonly accessToken: string;
  readonly workspaceId: string;
  readonly path: string;
  readonly query: Readonly<Record<string, string | undefined>>;
  readonly knownTag?: string | null | undefined;
  readonly signal: AbortSignal | undefined;
}): Promise<{ readonly ok: true; readonly response: Response } | ApiFailure> {
  const { knownTag = null, signal } = input;
  try {
    const url = new URL(input.path, getApiBaseUrl());
    for (const [name, value] of Object.entries(input.query)) {
      if (value !== undefined) url.searchParams.set(name, value);
    }
    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        authorization: `Bearer ${input.accessToken}`,
        "x-nech-workspace-id": input.workspaceId,
        ...(knownTag !== null ? { "if-none-match": knownTag } : {}),
      },
      cache: "no-store",
      redirect: "manual",
      ...(signal !== undefined ? { signal } : {}),
    });
    if (response.status === 304 && knownTag !== null) {
      return { ok: true, response };
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined);
      return {
        ok: false,
        status: 503,
        code: "STORAGE_UNAVAILABLE",
        message: "unexpected redirect from artefact service",
      };
    }
    if (!response.ok) {
      const raw = await readJsonSafe(response);
      const err = parseErrorPayload(raw, response.status);
      return { ok: false, status: response.status, ...err };
    }
    return { ok: true, response };
  } catch {
    return {
      ok: false,
      status: 503,
      code: "STORAGE_UNAVAILABLE",
      message: "workspace service temporarily unavailable",
    };
  }
}

async function downloadBinary(
  accessToken: string,
  workspaceId: string,
  path: string,
  query: Readonly<Record<string, string | undefined>>,
  signal: AbortSignal | undefined,
): Promise<ApiCallResult<DownloadedArtefactBinary>> {
  const answer = await requestBinary({
    accessToken,
    workspaceId,
    path,
    query,
    signal,
  });
  if (!answer.ok) return answer;
  const { response } = answer;
  const contentType =
    response.headers.get("content-type") ?? "application/octet-stream";
  const contentDisposition =
    response.headers.get("content-disposition") ??
    'attachment; filename="artefact.bin"';
  const rawLength =
    response.headers.get("content-length") ??
    response.headers.get("x-nech-size");
  const contentLength =
    rawLength !== null && /^\d+$/.test(rawLength.trim())
      ? rawLength.trim()
      : null;
  return {
    ok: true,
    status: response.status,
    data: {
      body: response.body,
      contentLength,
      contentType,
      contentDisposition,
      sha256: response.headers.get("x-nech-sha256"),
      versionNumber: response.headers.get("x-nech-artefact-version"),
    },
  };
}

export type ArtefactPicture =
  | { readonly kind: "unchanged"; readonly etag: string | null }
  | {
      readonly kind: "changed";
      readonly etag: string | null;
      readonly body: ReadableStream<Uint8Array> | null;
    };

export async function fetchArtefactPicture(
  accessToken: string,
  workspaceId: string,
  artefactId: string,
  picture: {
    readonly size: PictureSize;
    readonly versionNumber: number | undefined;
    readonly knownTag: string | null;
    readonly pendingAnswerId?: string | undefined;
  },
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ArtefactPicture>> {
  const answer = await requestBinary({
    accessToken,
    workspaceId,
    path: `/v1/artefacts/${encodeURIComponent(artefactId)}/picture`,
    query: {
      version: picture.versionNumber?.toString(),
      size: picture.size,
      [HELD_TEXT_QUERY_NAME]: picture.pendingAnswerId,
    },
    knownTag: picture.knownTag,
    signal: options?.signal,
  });
  if (!answer.ok) return answer;
  const { status, headers, body } = answer.response;
  const etag = headers.get("etag");
  if (status === 304) {
    return { ok: true, status, data: { kind: "unchanged", etag } };
  }
  if (headers.get("content-type") !== "image/webp") {
    await body?.cancel().catch(() => undefined);
    return {
      ok: false,
      status: 503,
      code: "STORAGE_UNAVAILABLE",
      message: "malformed picture response",
    };
  }
  return { ok: true, status, data: { kind: "changed", etag, body } };
}

export async function revokeArtefact(
  accessToken: string,
  workspaceId: string,
  input: RevokeArtefactInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<RevokeArtefactResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/artefacts/revoke",
    accessToken,
    workspaceId,
    body: input,
    parse: parseRevokeArtefactResponse,
    malformedMessage: "malformed revoke artefact response",
    signal: options?.signal,
  });
}

export async function adminRevokeArtefact(
  accessToken: string,
  workspaceId: string,
  input: AdminRevokeArtefactInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<AdminRevokeArtefactResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/artefacts/admin-revoke",
    accessToken,
    workspaceId,
    body: input,
    parse: parseAdminRevokeArtefactResponse,
    malformedMessage: "malformed admin revoke artefact response",
    signal: options?.signal,
  });
}

export async function listHandoffs(
  accessToken: string,
  workspaceId: string,
  query: ListHandoffsInputDto = {},
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ListHandoffsResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/handoffs",
    accessToken,
    workspaceId,
    query: {
      ...(query.conversationId !== undefined
        ? { conversationId: query.conversationId }
        : {}),
      ...(query.role !== undefined ? { role: query.role } : {}),
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.limit !== undefined ? { limit: String(query.limit) } : {}),
      ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
    },
    parse: parseListHandoffsResponse,
    malformedMessage: "malformed handoffs list response",
    signal: options?.signal,
  });
}

export async function createHandoff(
  accessToken: string,
  workspaceId: string,
  input: CreateHandoffInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<CreateHandoffResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/handoffs",
    accessToken,
    workspaceId,
    body: input,
    parse: parseCreateHandoffResponse,
    malformedMessage: "malformed create handoff response",
    signal: options?.signal,
  });
}

export async function getHandoff(
  accessToken: string,
  workspaceId: string,
  handoffId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<GetHandoffResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/handoffs/detail",
    accessToken,
    workspaceId,
    query: { handoffId },
    parse: parseGetHandoffResponse,
    malformedMessage: "malformed handoff detail response",
    signal: options?.signal,
  });
}

export async function acceptHandoff(
  accessToken: string,
  workspaceId: string,
  input: AcceptHandoffInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionHandoffResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/handoffs/accept",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionHandoffResponse,
    malformedMessage: "malformed accept handoff response",
    signal: options?.signal,
  });
}

export async function askHandoffClarification(
  accessToken: string,
  workspaceId: string,
  input: AskHandoffClarificationInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionHandoffResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/handoffs/ask-clarification",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionHandoffResponse,
    malformedMessage: "malformed ask clarification response",
    signal: options?.signal,
  });
}

export async function provideHandoffClarification(
  accessToken: string,
  workspaceId: string,
  input: ProvideHandoffClarificationInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionHandoffResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/handoffs/provide-clarification",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionHandoffResponse,
    malformedMessage: "malformed provide clarification response",
    signal: options?.signal,
  });
}

export async function returnHandoffResult(
  accessToken: string,
  workspaceId: string,
  input: ReturnHandoffResultInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionHandoffResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/handoffs/return-result",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionHandoffResponse,
    malformedMessage: "malformed return handoff result response",
    signal: options?.signal,
  });
}

export async function completeHandoff(
  accessToken: string,
  workspaceId: string,
  input: CompleteHandoffInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionHandoffResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/handoffs/complete",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionHandoffResponse,
    malformedMessage: "malformed complete handoff response",
    signal: options?.signal,
  });
}

export async function declineHandoff(
  accessToken: string,
  workspaceId: string,
  input: DeclineHandoffInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionHandoffResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/handoffs/decline",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionHandoffResponse,
    malformedMessage: "malformed decline handoff response",
    signal: options?.signal,
  });
}

export async function cancelHandoff(
  accessToken: string,
  workspaceId: string,
  input: CancelHandoffInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionHandoffResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/handoffs/cancel",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionHandoffResponse,
    malformedMessage: "malformed cancel handoff response",
    signal: options?.signal,
  });
}

export async function adminCancelHandoff(
  accessToken: string,
  workspaceId: string,
  input: AdminCancelHandoffInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<TransitionHandoffResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/handoffs/admin-cancel",
    accessToken,
    workspaceId,
    body: input,
    parse: parseTransitionHandoffResponse,
    malformedMessage: "malformed admin cancel handoff response",
    signal: options?.signal,
  });
}

export async function exportHandoff(
  accessToken: string,
  workspaceId: string,
  input: ExportHandoffInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<ExportHandoffResponseDto>> {
  return callApi({
    method: "POST",
    path: "/v1/handoffs/export",
    accessToken,
    workspaceId,
    body: input,
    parse: parseExportHandoffResponse,
    malformedMessage: "malformed export handoff response",
    signal: options?.signal,
  });
}

export async function getHandoffExport(
  accessToken: string,
  workspaceId: string,
  handoffId: string,
  exportId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<GetHandoffExportResponseDto>> {
  return callApi({
    method: "GET",
    path: "/v1/handoffs/export",
    accessToken,
    workspaceId,
    query: { handoffId, exportId },
    parse: parseGetHandoffExportResponse,
    malformedMessage: "malformed get handoff export response",
    signal: options?.signal,
  });
}

interface WorkspaceCall {
  readonly accessToken: string;
  readonly workspaceId: string;
}
export function readWorkspaceData<T>(
  ctx: WorkspaceCall,
  signal: AbortSignal,
  path: string,
  query: URLSearchParams,
  parse: (raw: unknown) => T | undefined,
) {
  return callApi({
    method: "GET",
    path,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    query: Object.fromEntries(query),
    parse,
    signal,
    malformedMessage: "Invalid workspace response from " + path,
  });
}
export function writeWorkspaceData<T>(
  ctx: WorkspaceCall,
  signal: AbortSignal,
  path: string,
  body: object,
  parse: (raw: unknown) => T | undefined,
  method: "POST" | "PATCH" = "POST",
) {
  return callApi({
    method,
    path,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    body,
    parse,
    signal,
    malformedMessage: "Invalid workspace response from " + path,
  });
}

export interface PublicApiResult {
  readonly status: number;
  readonly body: unknown;
  readonly retryAfter: string | null;
}

export interface ConnectGuest {
  readonly headers: Headers;
  readonly signal?: AbortSignal | undefined;
}

async function callPublicApi({
  method,
  path,
  body,
  accessToken,
  guest,
}: {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly body?: unknown;
  readonly accessToken?: string;
  readonly guest: ConnectGuest;
}): Promise<PublicApiResult> {
  try {
    const response = await fetch(new URL(path, getApiBaseUrl()).href, {
      method,
      cache: "no-store",
      redirect: "manual",
      headers: {
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(accessToken === undefined
          ? {}
          : { authorization: `Bearer ${accessToken}` }),
        ...buildClientIpAttestationHeaders(
          extractOriginalClientIp(guest.headers),
        ),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(guest.signal === undefined ? {} : { signal: guest.signal }),
    });
    const data: unknown = await response.json();
    return {
      status: response.status,
      body: data,
      retryAfter: response.headers.get("Retry-After"),
    };
  } catch {
    return {
      status: 503,
      body: {
        error: {
          code: "STORAGE_UNAVAILABLE",
          message: "Connect service temporarily unavailable",
        },
      },
      retryAfter: null,
    };
  }
}

export function getConnectManifest(token: string, guest: ConnectGuest) {
  return callPublicApi({
    method: "GET",
    path: "/v1/connect/" + encodeURIComponent(token) + "/manifest",
    guest,
  });
}

export function redeemConnectInvitation(
  token: string,
  body: Readonly<Record<string, unknown>>,
  guest: ConnectGuest,
) {
  return callPublicApi({
    method: "POST",
    path: "/v1/connect/" + encodeURIComponent(token) + "/redeem",
    body,
    guest,
  });
}

export function leaveContact(accessToken: string, guest: ConnectGuest) {
  return callPublicApi({
    method: "POST",
    path: "/v1/contact/leave",
    accessToken,
    guest,
  });
}

export const connectLimiterOptions = {
  windowMs: 60000,
  maxEntries: 4096,
  now: Date.now,
} as const;
export function connectRateLimited(seconds: number): PublicApiResult {
  return {
    status: 429,
    body: {
      error: { code: "RATE_LIMITED", message: "too many Connect requests" },
    },
    retryAfter: String(seconds),
  };
}
export function createConnectManifestReader({
  limiter,
  fetchManifest,
}: {
  readonly limiter: ClientLimiter;
  readonly fetchManifest: typeof getConnectManifest;
}) {
  return async (
    token: string,
    guest: ConnectGuest,
  ): Promise<PublicApiResult> => {
    if (!CONNECT_TOKEN_PATTERN.test(token))
      return { status: 404, body: INVITATION_UNAVAILABLE, retryAfter: null };
    const retry = limiter(clientKeyOf(guest.headers));
    return retry > 0 ? connectRateLimited(retry) : fetchManifest(token, guest);
  };
}
export const readConnectManifestForPage = createConnectManifestReader({
  limiter: createClientLimiter({ ...connectLimiterOptions, maxRequests: 20 }),
  fetchManifest: getConnectManifest,
});

export function relayConnectResult(
  result: PublicApiResult,
  options?: { readonly manifest: boolean; readonly head: boolean },
) {
  const headers = {
    ...CONNECT_RESPONSE_HEADERS,
    ...(options?.manifest ? { Vary: "Accept" } : {}),
    ...(result.retryAfter === null ? {} : { "Retry-After": result.retryAfter }),
  };
  const init = { status: result.status, headers };
  return options?.head
    ? new Response(null, {
        ...init,
        headers: { ...headers, "Content-Type": "application/json" },
      })
    : Response.json(result.body, init);
}

export function listContacts(ctx: WorkspaceCall, signal?: AbortSignal) {
  return callApi({
    method: "GET",
    path: "/v1/contacts",
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    parse: parseContacts,
    malformedMessage: "Invalid contact list.",
  });
}
export function revokeContact(
  ctx: WorkspaceCall,
  input: RevokeContactInputDto,
  signal: AbortSignal,
) {
  return callApi({
    method: "DELETE",
    path: "/v1/contacts",
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    query: { contactId: input.contactId, reason: input.reason },
    parse: parseContactResult,
    malformedMessage: "Invalid contact.",
  });
}
export function approveContact(
  ctx: WorkspaceCall,
  input: ApproveContactInputDto,
  signal: AbortSignal,
) {
  return writeWorkspaceData(
    ctx,
    signal,
    "/v1/contacts/approve",
    input,
    parseContactResult,
  );
}
export function blockContact(
  ctx: WorkspaceCall,
  input: BlockContactInputDto,
  signal: AbortSignal,
) {
  return writeWorkspaceData(
    ctx,
    signal,
    "/v1/contacts/block",
    input,
    parseContactResult,
  );
}
export function unblockContact(
  ctx: WorkspaceCall,
  input: UnblockContactInputDto,
  signal: AbortSignal,
) {
  return writeWorkspaceData(
    ctx,
    signal,
    "/v1/contacts/unblock",
    input,
    parseContactResult,
  );
}
export function rotateContactCredential(
  ctx: WorkspaceCall,
  input: RotateContactCredentialInputDto,
  signal: AbortSignal,
) {
  return writeWorkspaceData(
    ctx,
    signal,
    "/v1/contacts/rotate-credential",
    input,
    parseRotation,
  );
}
export function verifyContactDomain(
  ctx: WorkspaceCall,
  input: VerifyContactDomainInputDto,
  signal: AbortSignal,
) {
  return writeWorkspaceData(
    ctx,
    signal,
    "/v1/contacts/verify-domain",
    input,
    parseVerification,
  );
}
export function listInvitations(
  ctx: WorkspaceCall,
  conversationId?: string,
  signal?: AbortSignal,
) {
  return callApi({
    method: "GET",
    path: "/v1/invitations",
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    query: { conversationId },
    signal,
    parse: parseInvitations,
    malformedMessage: "Invalid invitation list.",
  });
}
export function createInvitation(
  ctx: WorkspaceCall,
  input: CreateInvitationInputDto,
  signal: AbortSignal,
) {
  return writeWorkspaceData(
    ctx,
    signal,
    "/v1/invitations",
    input,
    parseCreatedInvitation,
  );
}
export function revokeInvitation(
  ctx: WorkspaceCall,
  input: RevokeInvitationInputDto,
  signal: AbortSignal,
) {
  return callApi({
    method: "DELETE",
    path: "/v1/invitations",
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    query: { invitationId: input.invitationId },
    parse: parseRevokedInvitation,
    malformedMessage: "Invalid invitation status.",
  });
}
export function getConnectLimits(ctx: WorkspaceCall, signal?: AbortSignal) {
  return callApi({
    method: "GET",
    path: "/v1/connect-limits",
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    parse: parseLimits,
    malformedMessage: "Invalid Connect limits.",
  });
}
export function setConnectLimits(
  ctx: WorkspaceCall,
  input: SetConnectLimitsInputDto,
  signal: AbortSignal,
) {
  return callApi({
    method: "PATCH",
    path: "/v1/connect-limits",
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    body: input,
    parse: parseLimits,
    malformedMessage: "Invalid Connect limits.",
  });
}
import type * as Contract from "@nech/contracts";
import { governanceInputs, governanceResponses } from "./governance-model";
export { governanceInputs };
export type WorkspaceRouteContext = WorkspaceCall;
type GovernanceCall<T> = {
  readonly ctx: WorkspaceRouteContext;
  readonly input: T;
  readonly signal: AbortSignal;
};

export function listApprovals(
  call: GovernanceCall<Contract.ListApprovalsInputDto>,
): Promise<ApiCallResult<Contract.ListApprovalsResponseDto>> {
  const { ctx, signal, input } = call;

  return callApi<Contract.ListApprovalsResponseDto>({
    method: "GET",
    path: `/v1/approvals`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    query: Object.fromEntries(
      Object.entries(input).map(([k, v]) => [k, String(v)]),
    ),
    parse: (raw) => (governanceResponses.listApprovals(raw) ? raw : undefined),
    malformedMessage: "Invalid ListApprovals response",
  });
}

export function getApproval(
  call: GovernanceCall<Contract.GetApprovalInputDto>,
): Promise<ApiCallResult<Contract.GetApprovalResponseDto>> {
  const { ctx, signal, input } = call;

  return callApi<Contract.GetApprovalResponseDto>({
    method: "GET",
    path: `/v1/approvals/get`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    query: Object.fromEntries(
      Object.entries(input).map(([k, v]) => [k, String(v)]),
    ),
    parse: (raw) => (governanceResponses.getApproval(raw) ? raw : undefined),
    malformedMessage: "Invalid GetApproval response",
  });
}
export type DecideApprovalCall =
  GovernanceCall<Contract.DecideApprovalInputDto>;
export function decideApproval(
  call: DecideApprovalCall,
): Promise<ApiCallResult<Contract.DecideApprovalResponseDto>> {
  const { ctx, signal, input } = call;

  return callApi<Contract.DecideApprovalResponseDto>({
    method: "POST",
    path: `/v1/approvals/decide`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    body: input,
    parse: (raw) => (governanceResponses.decideApproval(raw) ? raw : undefined),
    malformedMessage: "Invalid DecideApproval response",
  });
}

export function cancelApproval(
  call: GovernanceCall<Contract.CancelApprovalInputDto>,
): Promise<ApiCallResult<Contract.CancelApprovalResponseDto>> {
  const { ctx, signal, input } = call;

  return callApi<Contract.CancelApprovalResponseDto>({
    method: "POST",
    path: `/v1/approvals/cancel`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    body: input,
    parse: (raw) => (governanceResponses.cancelApproval(raw) ? raw : undefined),
    malformedMessage: "Invalid CancelApproval response",
  });
}

export function listPolicies(
  call: GovernanceCall<Contract.ListPoliciesInputDto>,
): Promise<ApiCallResult<Contract.ListPoliciesResponseDto>> {
  const { ctx, signal, input } = call;

  return callApi<Contract.ListPoliciesResponseDto>({
    method: "GET",
    path: `/v1/policies`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    query: Object.fromEntries(
      Object.entries(input).map(([k, v]) => [k, String(v)]),
    ),
    parse: (raw) => (governanceResponses.listPolicies(raw) ? raw : undefined),
    malformedMessage: "Invalid ListPolicies response",
  });
}

export function setPolicy(
  call: GovernanceCall<Contract.SetPolicyInputDto>,
): Promise<ApiCallResult<Contract.SetPolicyResponseDto>> {
  const { ctx, signal, input } = call;

  return callApi<Contract.SetPolicyResponseDto>({
    method: "POST",
    path: `/v1/policies`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    body: input,
    parse: (raw) => (governanceResponses.setPolicy(raw) ? raw : undefined),
    malformedMessage: "Invalid SetPolicy response",
  });
}

export function getEffectivePolicy(
  call: GovernanceCall<Contract.GetEffectivePolicyInputDto>,
): Promise<ApiCallResult<Contract.GetEffectivePolicyResponseDto>> {
  const { ctx, signal, input } = call;

  return callApi<Contract.GetEffectivePolicyResponseDto>({
    method: "GET",
    path: `/v1/policies/effective`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    query: Object.fromEntries(
      Object.entries(input).map(([k, v]) => [k, String(v)]),
    ),
    parse: (raw) =>
      governanceResponses.getEffectivePolicy(raw) ? raw : undefined,
    malformedMessage: "Invalid GetEffectivePolicy response",
  });
}

export function listHeldWakes(
  call: GovernanceCall<Contract.ListHeldWakesInputDto>,
): Promise<ApiCallResult<Contract.ListHeldWakesResponseDto>> {
  const { ctx, signal, input } = call;

  return callApi<Contract.ListHeldWakesResponseDto>({
    method: "GET",
    path: `/v1/deliveries/held`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    query: Object.fromEntries(
      Object.entries(input).map(([k, v]) => [k, String(v)]),
    ),
    parse: (raw) => (governanceResponses.listHeldWakes(raw) ? raw : undefined),
    malformedMessage: "Invalid ListHeldWakes response",
  });
}

export function releaseHeldWake(
  call: GovernanceCall<Contract.ReleaseHeldWakeInputDto>,
): Promise<ApiCallResult<Contract.ReleaseHeldWakeResponseDto>> {
  const { ctx, signal, input } = call;

  return callApi<Contract.ReleaseHeldWakeResponseDto>({
    method: "POST",
    path: `/v1/deliveries/release-held`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    body: input,
    parse: (raw) =>
      governanceResponses.releaseHeldWake(raw) ? raw : undefined,
    malformedMessage: "Invalid ReleaseHeldWake response",
  });
}

export function listAdapters(
  call: GovernanceCall<Contract.ListAdaptersInputDto>,
): Promise<ApiCallResult<Contract.ListAdaptersResponseDto>> {
  const { ctx, signal, input } = call;

  return callApi<Contract.ListAdaptersResponseDto>({
    method: "GET",
    path: `/v1/adapters`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    query: Object.fromEntries(
      Object.entries(input ?? {}).map(([k, v]) => [k, String(v)]),
    ),
    parse: (raw) => (governanceResponses.listAdapters(raw) ? raw : undefined),
    malformedMessage: "Invalid ListAdapters response",
  });
}

export function setAdapter(
  call: GovernanceCall<Contract.SetAdapterInputDto>,
): Promise<ApiCallResult<Contract.SetAdapterResponseDto>> {
  const { ctx, signal, input } = call;

  return callApi<Contract.SetAdapterResponseDto>({
    method: "POST",
    path: `/v1/adapters`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    body: input,
    parse: (raw) => (governanceResponses.setAdapter(raw) ? raw : undefined),
    malformedMessage: "Invalid SetAdapter response",
  });
}

export function setAdapterCredential(
  call: GovernanceCall<Contract.SetAdapterCredentialInputDto>,
): Promise<ApiCallResult<Contract.SetAdapterCredentialResponseDto>> {
  const { ctx, signal, input } = call;
  const { adapterId: _, ...body } = input;
  return callApi<Contract.SetAdapterCredentialResponseDto>({
    method: "POST",
    path: `/v1/adapters/${input.adapterId}/credentials`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    body,
    parse: (raw) =>
      governanceResponses.setAdapterCredential(raw) ? raw : undefined,
    malformedMessage: "Invalid SetAdapterCredential response",
  });
}

export function listAdapterBindings(
  call: GovernanceCall<Contract.ListAdapterBindingsInputDto>,
): Promise<ApiCallResult<Contract.ListAdapterBindingsResponseDto>> {
  const { ctx, signal, input } = call;

  return callApi<Contract.ListAdapterBindingsResponseDto>({
    method: "GET",
    path: `/v1/adapters/${input.adapterId}/bindings`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    parse: (raw) =>
      governanceResponses.listAdapterBindings(raw) ? raw : undefined,
    malformedMessage: "Invalid ListAdapterBindings response",
  });
}

export function revokeAdapterBinding(
  call: GovernanceCall<Contract.RevokeAdapterBindingInputDto>,
): Promise<ApiCallResult<Contract.RevokeAdapterBindingResponseDto>> {
  const { ctx, signal, input } = call;
  const { bindingId: _, ...body } = input;
  return callApi<Contract.RevokeAdapterBindingResponseDto>({
    method: "POST",
    path: `/v1/adapter-bindings/${input.bindingId}/revoke`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    body,
    parse: (raw) =>
      governanceResponses.revokeAdapterBinding(raw) ? raw : undefined,
    malformedMessage: "Invalid RevokeAdapterBinding response",
  });
}

export function listAvailableAdapters(
  call: GovernanceCall<Contract.ListAvailableAdaptersInputDto>,
): Promise<ApiCallResult<Contract.ListAvailableAdaptersResponseDto>> {
  const { ctx, signal, input } = call;

  return callApi<Contract.ListAvailableAdaptersResponseDto>({
    method: "GET",
    path: `/v1/me/adapters`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    query: Object.fromEntries(
      Object.entries(input ?? {}).map(([k, v]) => [k, String(v)]),
    ),
    parse: (raw) =>
      governanceResponses.listAvailableAdapters(raw) ? raw : undefined,
    malformedMessage: "Invalid ListAvailableAdapters response",
  });
}

export function listMyAdapterBindings(
  call: GovernanceCall<Contract.ListMyAdapterBindingsInputDto>,
): Promise<ApiCallResult<Contract.ListMyAdapterBindingsResponseDto>> {
  const { ctx, signal, input } = call;

  return callApi<Contract.ListMyAdapterBindingsResponseDto>({
    method: "GET",
    path: `/v1/me/adapter-bindings`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    query: Object.fromEntries(
      Object.entries(input ?? {}).map(([k, v]) => [k, String(v)]),
    ),
    parse: (raw) =>
      governanceResponses.listMyAdapterBindings(raw) ? raw : undefined,
    malformedMessage: "Invalid ListMyAdapterBindings response",
  });
}

export function bindMyEmailAdapter(
  call: GovernanceCall<Contract.BindMyEmailAdapterInputDto>,
): Promise<ApiCallResult<Contract.BindMyEmailAdapterResponseDto>> {
  const { ctx, signal, input } = call;
  const { adapterId: _, ...body } = input;
  return callApi<Contract.BindMyEmailAdapterResponseDto>({
    method: "POST",
    path: `/v1/me/adapters/${input.adapterId}/email-binding`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    body,
    parse: (raw) =>
      governanceResponses.bindMyEmailAdapter(raw) ? raw : undefined,
    malformedMessage: "Invalid BindMyEmailAdapter response",
  });
}

export function createMyAdapterLinkCode(
  call: GovernanceCall<Contract.CreateMyAdapterLinkCodeInputDto>,
): Promise<ApiCallResult<Contract.CreateMyAdapterLinkCodeResponseDto>> {
  const { ctx, signal, input } = call;
  const { adapterId: _, ...body } = input;
  return callApi<Contract.CreateMyAdapterLinkCodeResponseDto>({
    method: "POST",
    path: `/v1/me/adapters/${input.adapterId}/link-code`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    body,
    parse: (raw) =>
      governanceResponses.createMyAdapterLinkCode(raw) ? raw : undefined,
    malformedMessage: "Invalid CreateMyAdapterLinkCode response",
  });
}

export function revokeMyAdapterBinding(
  call: GovernanceCall<Contract.RevokeMyAdapterBindingInputDto>,
): Promise<ApiCallResult<Contract.RevokeMyAdapterBindingResponseDto>> {
  const { ctx, signal, input } = call;
  const { bindingId: _, ...body } = input;
  return callApi<Contract.RevokeMyAdapterBindingResponseDto>({
    method: "POST",
    path: `/v1/me/adapter-bindings/${input.bindingId}/revoke`,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    body,
    parse: (raw) =>
      governanceResponses.revokeMyAdapterBinding(raw) ? raw : undefined,
    malformedMessage: "Invalid RevokeMyAdapterBinding response",
  });
}

import {
  parseBillingView,
  parseBillingPlans,
  parseBillingRedirect,
} from "./billing-model";
export function getBilling({
  ctx,
  signal,
}: {
  ctx: WorkspaceRouteContext;
  signal: AbortSignal;
}) {
  return callApi<BillingContract.GetBillingResponseDto>({
    method: "GET",
    path: "/v1/billing",
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    parse: parseBillingView,
    malformedMessage: "Invalid GetBilling response",
  });
}
export function listBillingPlans({
  ctx,
  signal,
}: {
  ctx: WorkspaceRouteContext;
  signal: AbortSignal;
}) {
  return callApi<BillingContract.ListBillingPlansResponseDto>({
    method: "GET",
    path: "/v1/billing/plans",
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    parse: parseBillingPlans,
    malformedMessage: "Invalid ListBillingPlans response",
  });
}
export function createBillingCheckout({
  ctx,
  signal,
  input,
}: GovernanceCall<BillingContract.CreateBillingCheckoutInputDto>) {
  return callApi<BillingContract.CreateBillingCheckoutResponseDto>({
    method: "POST",
    path: "/v1/billing/checkout",
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    body: input,
    parse: parseBillingRedirect,
    malformedMessage: "Invalid CreateBillingCheckout response",
  });
}
export function createBillingPortal({
  ctx,
  signal,
  input,
}: GovernanceCall<BillingContract.CreateBillingPortalInputDto>) {
  return callApi<BillingContract.CreateBillingPortalResponseDto>({
    method: "POST",
    path: "/v1/billing/portal",
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    body: input,
    parse: parseBillingRedirect,
    malformedMessage: "Invalid CreateBillingPortal response",
  });
}
import type * as BillingContract from "@nech/contracts/schemas";

import * as compliance from "./compliance-model";
export function listAudit(
  ctx: WorkspaceRouteContext,
  signal: AbortSignal,
  query: Readonly<Record<string, string>>,
) {
  return callApi({
    ...ctx,
    signal,
    method: "GET",
    path: `/v1/audit`,
    query,
    parse: compliance.parseAuditPage,
    malformedMessage: "Invalid listAudit response",
  });
}
export function getAudit(
  ctx: WorkspaceRouteContext,
  signal: AbortSignal,
  auditEventId: string,
) {
  return callApi({
    ...ctx,
    signal,
    method: "GET",
    path: `/v1/audit/${auditEventId}`,
    parse: compliance.parseAuditEvent,
    malformedMessage: "Invalid getAudit response",
  });
}
export function getRetention(ctx: WorkspaceRouteContext, signal: AbortSignal) {
  return callApi({
    ...ctx,
    signal,
    method: "GET",
    path: `/v1/retention`,
    parse: compliance.parseRetention,
    malformedMessage: "Invalid getRetention response",
  });
}
export function updateRetention(
  ctx: WorkspaceRouteContext,
  signal: AbortSignal,
  body: Readonly<Record<string, unknown>>,
) {
  return callApi({
    ...ctx,
    signal,
    method: "PATCH",
    path: `/v1/retention`,
    body,
    parse: compliance.parseRetentionUpdate,
    malformedMessage: "Invalid updateRetention response",
  });
}
export function redactMessage(
  ctx: WorkspaceRouteContext,
  signal: AbortSignal,
  messageId: string,
  body: Readonly<Record<string, unknown>>,
) {
  return callApi({
    ...ctx,
    signal,
    method: "POST",
    path: `/v1/messages/${messageId}/redact`,
    body,
    parse: compliance.parseRedaction,
    malformedMessage: "Invalid redactMessage response",
  });
}
export function listExports(
  ctx: WorkspaceRouteContext,
  signal: AbortSignal,
  query: Readonly<Record<string, string>>,
) {
  return callApi({
    ...ctx,
    signal,
    method: "GET",
    path: `/v1/exports`,
    query,
    parse: compliance.parseExports,
    malformedMessage: "Invalid listExports response",
  });
}
export function createExport(
  ctx: WorkspaceRouteContext,
  signal: AbortSignal,
  body: Readonly<Record<string, unknown>>,
) {
  return callApi({
    ...ctx,
    signal,
    method: "POST",
    path: `/v1/exports`,
    body,
    parse: compliance.parseExportReceipt,
    malformedMessage: "Invalid createExport response",
  });
}
export function getExport(
  ctx: WorkspaceRouteContext,
  signal: AbortSignal,
  exportId: string,
) {
  return callApi({
    ...ctx,
    signal,
    method: "GET",
    path: `/v1/exports/${exportId}`,
    parse: compliance.parseExport,
    malformedMessage: "Invalid getExport response",
  });
}
export function scheduleDeletion(
  ctx: WorkspaceRouteContext,
  signal: AbortSignal,
  body: Readonly<Record<string, unknown>>,
) {
  return callApi({
    ...ctx,
    signal,
    method: "POST",
    path: `/v1/workspace/deletion`,
    body,
    parse: compliance.parseDeletion,
    malformedMessage: "Invalid scheduleDeletion response",
  });
}
export function cancelDeletion(
  ctx: WorkspaceRouteContext,
  signal: AbortSignal,
) {
  return callApi({
    ...ctx,
    signal,
    method: "DELETE",
    path: `/v1/workspace/deletion`,
    parse: compliance.parseDeletion,
    malformedMessage: "Invalid cancelDeletion response",
  });
}

export async function listWorkspaceAgents(
  accessToken: string,
  workspaceId: string,
  options?: {
    readonly limit?: number | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<ApiCallResult<FindAgentsResponseDto>> {
  const query = new URLSearchParams({
    kinds: "agent,service",
    limit: String(Math.min(50, Math.max(1, options?.limit ?? 50))),
  });
  return callApi({
    method: "GET",
    path: `/v1/participants/agents?${query.toString()}`,
    accessToken,
    workspaceId,
    parse: parseFindAgentsResponse,
    malformedMessage: "malformed list workspace agents response",
    signal: options?.signal,
  });
}

export async function listOversightConversations(
  accessToken: string,
  workspaceId: string,
  input: OversightListConversationsInputDto = {},
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<OversightListConversationsResponseDto>> {
  const query = new URLSearchParams();
  if (input.kind !== undefined) query.set("kind", input.kind);
  if (input.agentParticipantId !== undefined) {
    query.set("agentParticipantId", input.agentParticipantId);
  }
  if (input.includeMemberConversations !== undefined) {
    query.set(
      "includeMemberConversations",
      String(input.includeMemberConversations),
    );
  }
  if (input.limit !== undefined) query.set("limit", String(input.limit));
  if (input.cursor !== undefined) query.set("cursor", input.cursor);
  const qs = query.toString();
  return callApi({
    method: "GET",
    path:
      qs === ""
        ? "/v1/oversight/conversations"
        : `/v1/oversight/conversations?${qs}`,
    accessToken,
    workspaceId,
    parse: parseOversightListConversationsResponse,
    malformedMessage: "malformed oversight conversations response",
    signal: options?.signal,
  });
}

export async function getOversightConversation(
  accessToken: string,
  workspaceId: string,
  conversationId: string,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<OversightGetConversationResponseDto>> {
  return callApi({
    method: "GET",
    path: `/v1/oversight/conversations/${encodeURIComponent(conversationId)}`,
    accessToken,
    workspaceId,
    parse: parseOversightGetConversationResponse,
    malformedMessage: "malformed oversight conversation response",
    signal: options?.signal,
  });
}

export async function listOversightMessages(
  accessToken: string,
  workspaceId: string,
  input: OversightListMessagesInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<WebOversightListMessagesResponse>> {
  const query = new URLSearchParams();
  if (input.beforeSequence !== undefined) {
    query.set("beforeSequence", input.beforeSequence);
  }
  if (input.limit !== undefined) query.set("limit", String(input.limit));
  const qs = query.toString();
  return callApi({
    method: "GET",
    path:
      qs === ""
        ? `/v1/oversight/conversations/${encodeURIComponent(input.conversationId)}/messages`
        : `/v1/oversight/conversations/${encodeURIComponent(input.conversationId)}/messages?${qs}`,
    accessToken,
    workspaceId,
    parse: parseOversightListMessagesResponse,
    malformedMessage: "malformed oversight messages response",
    signal: options?.signal,
  });
}

export async function listOversightThread(
  accessToken: string,
  workspaceId: string,
  input: OversightListThreadInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<WebOversightListThreadResponse>> {
  const query = new URLSearchParams();
  if (input.afterSequence !== undefined) {
    query.set("afterSequence", input.afterSequence);
  }
  if (input.limit !== undefined) query.set("limit", String(input.limit));
  const qs = query.toString();
  const basePath = `/v1/oversight/conversations/${encodeURIComponent(input.conversationId)}/threads/${encodeURIComponent(input.threadRootMessageId)}`;
  return callApi({
    method: "GET",
    path: qs === "" ? basePath : `${basePath}?${qs}`,
    accessToken,
    workspaceId,
    parse: parseOversightListThreadResponse,
    malformedMessage: "malformed oversight thread response",
    signal: options?.signal,
  });
}

export async function listOversightRevisions(
  accessToken: string,
  workspaceId: string,
  input: OversightListRevisionsInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<WebOversightListRevisionsResponse>> {
  return callApi({
    method: "GET",
    path: `/v1/oversight/conversations/${encodeURIComponent(input.conversationId)}/messages/${encodeURIComponent(input.messageId)}/revisions`,
    accessToken,
    workspaceId,
    parse: parseOversightListRevisionsResponse,
    malformedMessage: "malformed oversight revisions response",
    signal: options?.signal,
  });
}

export async function listOversightEntities(
  accessToken: string,
  workspaceId: string,
  input: OversightListEntitiesInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<OversightListEntitiesResponseDto>> {
  const query = new URLSearchParams();
  if (input.limit !== undefined) query.set("limit", String(input.limit));
  const qs = query.toString();
  const basePath = `/v1/oversight/conversations/${encodeURIComponent(input.conversationId)}/entities`;
  return callApi({
    method: "GET",
    path: qs === "" ? basePath : `${basePath}?${qs}`,
    accessToken,
    workspaceId,
    parse: parseOversightListEntitiesResponse,
    malformedMessage: "malformed oversight entities response",
    signal: options?.signal,
  });
}

export async function searchOversightMessages(
  accessToken: string,
  workspaceId: string,
  input: OversightSearchMessagesInputDto,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<WebOversightSearchResponse>> {
  const query = new URLSearchParams({ query: input.query });
  if (input.conversationId !== undefined) {
    query.set("conversationId", input.conversationId);
  }
  if (input.agentParticipantId !== undefined) {
    query.set("agentParticipantId", input.agentParticipantId);
  }
  if (input.senderParticipantId !== undefined) {
    query.set("senderParticipantId", input.senderParticipantId);
  }
  if (input.limit !== undefined) query.set("limit", String(input.limit));
  return callApi({
    method: "GET",
    path: `/v1/oversight/search?${query.toString()}`,
    accessToken,
    workspaceId,
    parse: parseOversightSearchMessagesResponse,
    malformedMessage: "malformed oversight search response",
    signal: options?.signal,
  });
}

export async function downloadOversightArtefactBinary(
  accessToken: string,
  workspaceId: string,
  artefactId: string,
  versionNumber?: number,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<ApiCallResult<DownloadedArtefactBinary>> {
  return downloadBinary(
    accessToken,
    workspaceId,
    `/v1/oversight/artefacts/${encodeURIComponent(artefactId)}/download`,
    { version: versionNumber?.toString() },
    options?.signal,
  );
}

const scheduledPath = "/v1/messages/scheduled";
export function scheduleMessage(
  ctx: WorkspaceCall,
  input: ScheduleMessageInputDto,
  signal: AbortSignal,
) {
  const {
    conversationId,
    blocks,
    idempotencyKey,
    threadRootMessageId,
    broadcastToChannel,
    mentionParticipantIds,
    senderHarness,
    sendAt,
  } = input;
  return callApi({
    method: "POST",
    path: scheduledPath,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    body: {
      conversationId,
      blocks,
      idempotencyKey,
      threadRootMessageId,
      broadcastToChannel,
      mentionParticipantIds,
      senderHarness,
      sendAt,
    },
    parse: (raw) =>
      isRecord(raw) &&
      typeof raw.scheduledMessageId === "string" &&
      typeof raw.status === "string"
        ? { scheduledMessageId: raw.scheduledMessageId, status: raw.status }
        : undefined,
    malformedMessage: "Nech could not confirm the schedule.",
  });
}
export function listScheduledMessages(
  ctx: WorkspaceCall,
  input: ListScheduledMessagesInputDto,
  signal: AbortSignal,
) {
  return callApi({
    method: "GET",
    path: scheduledPath,
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    query: {
      conversationId: input.conversationId,
      status: input.status,
      limit: input.limit?.toString(),
    },
    parse: (raw) =>
      isRecord(raw) && Array.isArray(raw.items)
        ? { items: raw.items }
        : undefined,
    malformedMessage: "Nech could not read scheduled messages.",
  });
}
export function cancelScheduledMessage(
  ctx: WorkspaceCall,
  scheduledMessageId: string,
  signal: AbortSignal,
) {
  return callApi({
    method: "DELETE",
    path: scheduledPath + "/" + encodeURIComponent(scheduledMessageId),
    accessToken: ctx.accessToken,
    workspaceId: ctx.workspaceId,
    signal,
    parse: (raw) =>
      isRecord(raw) &&
      raw.scheduledMessageId === scheduledMessageId &&
      raw.status === "cancelled"
        ? { scheduledMessageId, status: raw.status }
        : undefined,
    malformedMessage: "Nech could not confirm cancellation.",
  });
}

export function listSandboxTokens(
  accessToken: string,
  workspaceId: string,
  connectionId: string,
  signal: AbortSignal,
) {
  return callApi({
    method: "GET",
    path: "/v1/connection-credentials/sandbox",
    accessToken,
    workspaceId,
    query: { connectionId },
    signal,
    parse: parseSandboxList,
    malformedMessage: "Invalid sandbox list",
  });
}
export function createSandboxToken(
  accessToken: string,
  workspaceId: string,
  body: CreateSandboxTokenInputDto,
  signal: AbortSignal,
) {
  return callApi({
    method: "POST",
    path: "/v1/connection-credentials/sandbox",
    accessToken,
    workspaceId,
    body,
    signal,
    parse: parseSandboxReceipt,
    malformedMessage: "Invalid sandbox token",
  });
}
export function revokeSandboxToken(
  accessToken: string,
  workspaceId: string,
  credentialId: string,
  signal: AbortSignal,
) {
  return callApi({
    method: "DELETE",
    path: "/v1/connection-credentials/sandbox/" + credentialId,
    accessToken,
    workspaceId,
    signal,
    parse: parseSandboxRevoked,
    malformedMessage: "Invalid sandbox receipt",
  });
}
export const channelSync = channelSyncClient(
  readWorkspaceData,
  writeWorkspaceData,
);
