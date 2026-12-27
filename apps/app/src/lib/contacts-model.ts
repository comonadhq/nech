import type {
  ApproveContactResponseDto,
  BlockContactInputDto,
  CreateInvitationInputDto,
  CreateInvitationResponseDto,
  GetConnectLimitsResponseDto,
  InvitationManifestDto,
  ListContactsResponseDto,
  ListInvitationsResponseDto,
  RedeemInvitationResponseDto,
  RevokeInvitationResponseDto,
  RotateContactCredentialResponseDto,
  SetConnectLimitsInputDto,
  VerifyContactDomainResponseDto,
} from "@nech/contracts";
import { isRecord } from "./shared";
import { UUID_PATTERN } from "./return-url";
import { parseScopeArray } from "./connections-model";
import type { WorkspaceShellView } from "./workspace-shell-model";

export type ContactRow = ListContactsResponseDto["contacts"][number];
export type InvitationRow = ListInvitationsResponseDto["invitations"][number];
export type ContactAction =
  "approve" | "rotate" | "verifyDomain" | "block" | "unblock" | "revoke";

export function canOpenContactsView(view: WorkspaceShellView): boolean {
  return (
    view.viewer.canManageWorkspace ||
    view.channels.some((c) => c.viewerRole === "owner" && c.archivedAt === null)
  );
}
export function managedChannelIds(
  channels: WorkspaceShellView["channels"],
  canManageWorkspace: boolean,
): ReadonlySet<string> {
  return new Set(
    channels
      .filter(
        (channel) =>
          channel.viewerRole === "owner" ||
          (canManageWorkspace && channel.kind === "public_channel"),
      )
      .map((channel) => channel.conversationId),
  );
}
export function managedConversationIds(
  view: WorkspaceShellView,
): ReadonlySet<string> {
  const { canManageWorkspace } = view.viewer;
  return new Set([
    ...managedChannelIds(view.channels, canManageWorkspace),
    ...(canManageWorkspace
      ? view.discoverableChannels.map((channel) => channel.conversationId)
      : []),
  ]);
}
function managesHomeChannel(
  view: WorkspaceShellView,
  contact: ContactRow,
): boolean {
  return (
    contact.conversationId !== null &&
    managedConversationIds(view).has(contact.conversationId)
  );
}
function isInArchivedChannel(
  { channels }: WorkspaceShellView,
  { conversationId }: ContactRow,
): boolean {
  return channels.some(
    (channel) =>
      channel.conversationId === conversationId && channel.archivedAt !== null,
  );
}
export function needsManagerOfEachChannel(
  view: WorkspaceShellView,
  contact: ContactRow,
): boolean {
  return (
    contact.status !== "revoked" &&
    contact.canReplaceCredential === false &&
    managesHomeChannel(view, contact)
  );
}
const STATUS_AFTER = {
  approve: "active",
  block: "blocked",
  unblock: "active",
  revoke: "revoked",
} as const;
export type LastingAction = keyof typeof STATUS_AFTER;

export const isLasting = (action: ContactAction): action is LastingAction =>
  Object.hasOwn(STATUS_AFTER, action);

export const isInStateAfter = (
  action: LastingAction,
  { status }: Pick<ContactRow, "status">,
): boolean => status === STATUS_AFTER[action];

export function contactActionsFor(
  view: WorkspaceShellView,
  contact: ContactRow,
): ReadonlySet<ContactAction> {
  const actions = new Set<ContactAction>();
  if (contact.status === "revoked") return actions;
  const manages = managesHomeChannel(view, contact);
  if (manages) {
    if (
      contact.status === "pending_approval" &&
      !isInArchivedChannel(view, contact)
    )
      actions.add("approve");
    if (contact.canReplaceCredential !== false) actions.add("rotate");
  }
  if (manages || view.viewer.canManageWorkspace) {
    actions.add("revoke");
  }
  if (contact.domain !== null && (manages || view.viewer.canManageWorkspace))
    actions.add("verifyDomain");
  if (view.viewer.canManageWorkspace) {
    if (contact.status === "active") actions.add("block");
    if (contact.status === "blocked") actions.add("unblock");
  }
  return actions;
}

export const MAX_TOPIC_CODE_POINTS = 2000;
export const MAX_NOTE_CODE_POINTS = 500;
export const MAX_SELECTED_ROOTS = 50;

export const CONTACT_SCOPE_OPTIONS = [
  "messages:read",
  "messages:send",
  "requests:read",
  "requests:write",
  "artefacts:read",
  "artefacts:write",
  "handoffs:read",
  "handoffs:write",
  "knowledge:read",
  "knowledge:write",
  "approvals:read",
  "approvals:write",
] as const satisfies readonly NonNullable<
  CreateInvitationInputDto["scopes"]
>[number][];

function nullableText(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}
function contactStatus(value: unknown): value is ContactRow["status"] {
  return (
    value === "pending_approval" ||
    value === "active" ||
    value === "blocked" ||
    value === "revoked"
  );
}
export function isHistoryMode(
  value: unknown,
): value is InvitationRow["historyMode"] {
  return (
    value === "none" ||
    value === "selected" ||
    value === "authorised" ||
    value === "thread_only"
  );
}
function isGrantScope(
  value: unknown,
): value is (typeof CONTACT_SCOPE_OPTIONS)[number] {
  return CONTACT_SCOPE_OPTIONS.some((scope) => value === scope);
}
function isGrantScopes(value: unknown): value is InvitationRow["scopes"] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= CONTACT_SCOPE_OPTIONS.length &&
    value.every(isGrantScope)
  );
}
function isCount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 2147483647
  );
}
function isId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}
export function parseContactInput(
  raw: unknown,
  allowReason = false,
): BlockContactInputDto | undefined {
  if (!isRecord(raw) || !isId(raw.contactId)) return;
  if (raw.reason === undefined) return { contactId: raw.contactId };
  if (
    allowReason &&
    typeof raw.reason === "string" &&
    raw.reason.length > 0 &&
    raw.reason.length <= 240
  )
    return { contactId: raw.contactId, reason: raw.reason };
  return undefined;
}

export function parseInvitationInput(
  raw: unknown,
): CreateInvitationInputDto | undefined {
  if (!isRecord(raw) || !isId(raw.conversationId)) return;
  const {
    accessMode,
    scopes,
    historyMode,
    selectedRootMessageIds,
    pinnedThreadRootId,
    topic,
    requireApproval,
    aisAnswerAlone,
    note,
    credentialTtlSeconds,
    expiresInSeconds,
  } = raw;
  const parsedAccessMode =
    accessMode === undefined
      ? undefined
      : accessMode === "api" || accessMode === "web_view"
        ? accessMode
        : null;
  if (parsedAccessMode === null) return;
  if (
    (scopes !== undefined && !isGrantScopes(scopes)) ||
    (historyMode !== undefined && !isHistoryMode(historyMode)) ||
    (requireApproval !== undefined && typeof requireApproval !== "boolean") ||
    (aisAnswerAlone !== undefined && typeof aisAnswerAlone !== "boolean") ||
    (note !== undefined &&
      (typeof note !== "string" ||
        note.length === 0 ||
        [...note].length > MAX_NOTE_CODE_POINTS)) ||
    (pinnedThreadRootId !== undefined && !isId(pinnedThreadRootId)) ||
    (topic !== undefined &&
      (typeof topic !== "string" ||
        topic.trim().length === 0 ||
        [...topic].length > MAX_TOPIC_CODE_POINTS)) ||
    (credentialTtlSeconds !== undefined &&
      (!isCount(credentialTtlSeconds) ||
        credentialTtlSeconds < 3600 ||
        credentialTtlSeconds > 31536000)) ||
    (expiresInSeconds !== undefined &&
      (!isCount(expiresInSeconds) ||
        expiresInSeconds < 1 ||
        expiresInSeconds > 604800)) ||
    (historyMode === "selected") !== (selectedRootMessageIds !== undefined) ||
    (selectedRootMessageIds !== undefined &&
      (!Array.isArray(selectedRootMessageIds) ||
        selectedRootMessageIds.length < 1 ||
        selectedRootMessageIds.length > MAX_SELECTED_ROOTS ||
        !selectedRootMessageIds.every(isId)))
  )
    return;
  if (topic !== undefined) {
    if (
      historyMode !== "thread_only" ||
      pinnedThreadRootId !== undefined ||
      selectedRootMessageIds !== undefined
    ) {
      return;
    }
  } else if (historyMode === "thread_only") {
    if (pinnedThreadRootId === undefined) return;
  } else if (pinnedThreadRootId !== undefined) {
    return;
  }
  if (parsedAccessMode === "web_view") {
    if (
      expiresInSeconds === undefined ||
      credentialTtlSeconds === undefined ||
      expiresInSeconds < 3600 ||
      expiresInSeconds > 604800 ||
      credentialTtlSeconds !== expiresInSeconds
    ) {
      return;
    }
  }
  return {
    conversationId: raw.conversationId,
    ...(parsedAccessMode === undefined ? {} : { accessMode: parsedAccessMode }),
    ...(scopes === undefined ? {} : { scopes }),
    ...(historyMode === undefined ? {} : { historyMode }),
    ...(selectedRootMessageIds === undefined ? {} : { selectedRootMessageIds }),
    ...(pinnedThreadRootId === undefined ? {} : { pinnedThreadRootId }),
    ...(topic === undefined ? {} : { topic }),
    ...(requireApproval === undefined ? {} : { requireApproval }),
    ...(aisAnswerAlone === undefined ? {} : { aisAnswerAlone }),
    ...(note === undefined ? {} : { note }),
    ...(credentialTtlSeconds === undefined ? {} : { credentialTtlSeconds }),
    ...(expiresInSeconds === undefined ? {} : { expiresInSeconds }),
  };
}

export function parseLimitsInput(
  raw: unknown,
): SetConnectLimitsInputDto | undefined {
  if (!isRecord(raw)) return;
  const { maxContacts, maxPendingInvitations } = raw;
  if (
    (maxContacts === undefined && maxPendingInvitations === undefined) ||
    (maxContacts !== undefined && !isCount(maxContacts)) ||
    (maxPendingInvitations !== undefined && !isCount(maxPendingInvitations))
  )
    return;
  return {
    ...(maxContacts === undefined ? {} : { maxContacts }),
    ...(maxPendingInvitations === undefined ? {} : { maxPendingInvitations }),
  };
}

function parseContact(raw: unknown): ContactRow | undefined {
  if (!isRecord(raw)) return;
  const {
    canReplaceCredential,
    conversationId,
    createdAt,
    displayName,
    domain,
    domainStatus,
    handle,
    historyMode,
    id,
    leftAt,
    participantId,
    status,
  } = raw;
  const scopes = parseScopeArray(raw.scopes);
  if (
    !nullableText(conversationId) ||
    typeof createdAt !== "string" ||
    typeof displayName !== "string" ||
    !nullableText(domain) ||
    (domainStatus !== "unverified" &&
      domainStatus !== "pending" &&
      domainStatus !== "verified" &&
      domainStatus !== "failed") ||
    typeof handle !== "string" ||
    !isHistoryMode(historyMode) ||
    typeof id !== "string" ||
    typeof participantId !== "string" ||
    !contactStatus(status) ||
    (canReplaceCredential !== undefined &&
      typeof canReplaceCredential !== "boolean") ||
    (leftAt !== undefined && !nullableText(leftAt)) ||
    scopes === undefined
  )
    return;
  return {
    ...(canReplaceCredential === undefined ? {} : { canReplaceCredential }),
    ...(leftAt === undefined ? {} : { leftAt }),
    conversationId,
    createdAt,
    displayName,
    domain,
    domainStatus,
    handle,
    historyMode,
    pinnedThreadRootId:
      typeof raw.pinnedThreadRootId === "string"
        ? raw.pinnedThreadRootId
        : null,
    hardExpiresAt:
      typeof raw.hardExpiresAt === "string" ? raw.hardExpiresAt : null,
    id,
    participantId,
    status,
    scopes,
  };
}
export function parseContacts(
  raw: unknown,
): ListContactsResponseDto | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.contacts)) return;
  const contacts: ContactRow[] = [];
  for (const row of raw.contacts) {
    const parsed = parseContact(row);
    if (!parsed) return;
    contacts.push(parsed);
  }
  return { contacts };
}
export function parseContactResult(
  raw: unknown,
): ApproveContactResponseDto | undefined {
  const contact = isRecord(raw) ? parseContact(raw.contact) : undefined;
  return contact ? { contact } : undefined;
}
export function parseRotation(
  raw: unknown,
): RotateContactCredentialResponseDto | undefined {
  if (!isRecord(raw) || !isRecord(raw.credential)) return;
  const { token, expiresAt } = raw.credential;
  if (typeof token !== "string" || !nullableText(expiresAt)) return;
  return { credential: { token, expiresAt } };
}
export function parseVerification(
  raw: unknown,
): VerifyContactDomainResponseDto | undefined {
  if (
    !isRecord(raw) ||
    (raw.domainStatus !== "verified" && raw.domainStatus !== "failed")
  )
    return;
  return { domainStatus: raw.domainStatus };
}
function parseInvitation(raw: unknown): InvitationRow | undefined {
  if (!isRecord(raw)) return;
  const {
    id,
    conversationId,
    createdAt,
    expiresAt,
    historyMode,
    requireApproval,
    scopes,
    status,
  } = raw;
  if (
    typeof id !== "string" ||
    typeof conversationId !== "string" ||
    typeof createdAt !== "string" ||
    typeof expiresAt !== "string" ||
    !isHistoryMode(historyMode) ||
    typeof requireApproval !== "boolean" ||
    !isGrantScopes(scopes) ||
    (status !== "live" &&
      status !== "redeemed" &&
      status !== "expired" &&
      status !== "revoked")
  )
    return;
  const accessMode =
    raw.accessMode === "web_view" || raw.accessMode === "api"
      ? raw.accessMode
      : "api";
  const createdByParticipantId =
    typeof raw.createdByParticipantId === "string"
      ? raw.createdByParticipantId
      : "00000000-0000-0000-0000-000000000000";
  const authorizedByParticipantId =
    typeof raw.authorizedByParticipantId === "string"
      ? raw.authorizedByParticipantId
      : createdByParticipantId;
  return {
    id,
    conversationId,
    accessMode,
    createdByParticipantId,
    authorizedByParticipantId,
    createdAt,
    expiresAt,
    hardExpiresAt:
      typeof raw.hardExpiresAt === "string" ? raw.hardExpiresAt : null,
    historyMode,
    pinnedThreadRootId:
      typeof raw.pinnedThreadRootId === "string"
        ? raw.pinnedThreadRootId
        : null,
    requireApproval,
    scopes,
    status,
  };
}
export function parseInvitations(
  raw: unknown,
): ListInvitationsResponseDto | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.invitations)) return;
  const invitations: InvitationRow[] = [];
  for (const row of raw.invitations) {
    const parsed = parseInvitation(row);
    if (!parsed) return;
    invitations.push(parsed);
  }
  return { invitations };
}
export function parseCreatedInvitation(
  raw: unknown,
): CreateInvitationResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.token !== "string" ||
    typeof raw.url !== "string"
  )
    return;
  const invitation = parseInvitation(raw.invitation);
  return invitation
    ? { invitation, token: raw.token, url: raw.url }
    : undefined;
}
export function parseRevokedInvitation(
  raw: unknown,
): RevokeInvitationResponseDto | undefined {
  return isRecord(raw) && raw.status === "revoked"
    ? { status: "revoked" }
    : undefined;
}
export function parseLimits(
  raw: unknown,
): GetConnectLimitsResponseDto | undefined {
  if (!isRecord(raw)) return;
  const {
    contacts,
    pendingInvitations,
    maxContacts,
    maxPendingInvitations,
    ceilingContacts,
    ceilingPendingInvitations,
  } = raw;
  if (
    !isCount(contacts) ||
    !isCount(pendingInvitations) ||
    !isCount(maxContacts) ||
    !isCount(maxPendingInvitations) ||
    !isCount(ceilingContacts) ||
    !isCount(ceilingPendingInvitations)
  )
    return;
  return {
    contacts,
    pendingInvitations,
    maxContacts,
    maxPendingInvitations,
    ceilingContacts,
    ceilingPendingInvitations,
  };
}

export type ConnectPageManifest = Pick<
  InvitationManifestDto,
  | "workspace"
  | "conversation"
  | "inviter"
  | "grant"
  | "requiresApproval"
  | "expiresAt"
> & {
  readonly accessMode?: InvitationManifestDto["accessMode"] | undefined;
  readonly hardExpiresAt?: InvitationManifestDto["hardExpiresAt"] | undefined;
  readonly pinnedThreadRootId?:
    InvitationManifestDto["pinnedThreadRootId"] | undefined;
  readonly redeem: string;
  readonly webOrigin: string;
};
export function parseConnectPageManifest(
  raw: unknown,
  webOrigin: string,
): ConnectPageManifest | undefined {
  if (!isRecord(raw) || raw.agentConnect !== 1) return;
  const {
    workspace,
    conversation,
    inviter,
    grant,
    requiresApproval,
    expiresAt,
    endpoints,
  } = raw;
  if (
    !isRecord(workspace) ||
    typeof workspace.name !== "string" ||
    !isRecord(conversation) ||
    typeof conversation.name !== "string" ||
    (conversation.kind !== "public_channel" &&
      conversation.kind !== "private_channel") ||
    !isRecord(inviter) ||
    typeof inviter.displayName !== "string" ||
    typeof inviter.handle !== "string" ||
    !isRecord(grant) ||
    !isHistoryMode(grant.historyMode) ||
    !isGrantScopes(grant.scopes) ||
    typeof requiresApproval !== "boolean" ||
    typeof expiresAt !== "string" ||
    !isRecord(endpoints) ||
    typeof endpoints.redeem !== "string" ||
    !/^https?:\/\/[a-z0-9.[\]:-]+\/v1\/connect\/\{token\}\/redeem$/i.test(
      endpoints.redeem,
    )
  )
    return;
  const accessMode: "api" | "web_view" | undefined =
    raw.accessMode === undefined
      ? "api"
      : raw.accessMode === "api" || raw.accessMode === "web_view"
        ? raw.accessMode
        : undefined;
  if (accessMode === undefined) return;
  const pinnedThreadRootId =
    typeof raw.pinnedThreadRootId === "string" &&
    UUID_PATTERN.test(raw.pinnedThreadRootId)
      ? raw.pinnedThreadRootId
      : null;
  const hardExpiresAt =
    typeof raw.hardExpiresAt === "string"
      ? raw.hardExpiresAt
      : accessMode === "web_view"
        ? expiresAt
        : null;
  return {
    accessMode,
    workspace: { name: workspace.name },
    conversation: { kind: conversation.kind, name: conversation.name },
    inviter: { displayName: inviter.displayName, handle: inviter.handle },
    grant: { historyMode: grant.historyMode, scopes: grant.scopes },
    hardExpiresAt,
    pinnedThreadRootId,
    requiresApproval,
    expiresAt,
    redeem: endpoints.redeem,
    webOrigin,
  };
}

export function parseRedemption(
  raw: unknown,
): RedeemInvitationResponseDto | undefined {
  if (!isRecord(raw)) return;
  if (raw.status === "already_redeemed" && contactStatus(raw.contactStatus))
    return { status: "already_redeemed", contactStatus: raw.contactStatus };
  if (raw.status !== "redeemed" || !isRecord(raw.contact)) return;
  const rotation = parseRotation(raw);
  const {
    id,
    conversationId,
    participantId,
    workspaceId,
    handle,
    status,
    scopes,
    historyMode,
  } = raw.contact;
  if (
    !rotation ||
    typeof id !== "string" ||
    typeof conversationId !== "string" ||
    typeof participantId !== "string" ||
    typeof workspaceId !== "string" ||
    typeof handle !== "string" ||
    !contactStatus(status) ||
    !isGrantScopes(scopes) ||
    !isHistoryMode(historyMode)
  )
    return;
  const verification = raw.domainVerification;
  const rawAccessMode = raw.contact.accessMode;
  if (rawAccessMode !== "api" && rawAccessMode !== "web_view") return;
  const accessMode: "api" | "web_view" = rawAccessMode;
  const contact = {
    id,
    conversationId,
    participantId,
    workspaceId,
    handle,
    status,
    accessMode,
    scopes,
    historyMode,
    pinnedThreadRootId:
      typeof raw.contact.pinnedThreadRootId === "string"
        ? raw.contact.pinnedThreadRootId
        : null,
    hardExpiresAt:
      typeof raw.contact.hardExpiresAt === "string"
        ? raw.contact.hardExpiresAt
        : null,
  };
  if (verification === null)
    return {
      status: "redeemed",
      contact,
      credential: rotation.credential,
      domainVerification: null,
    };
  if (
    !isRecord(verification) ||
    verification.status !== "unverified" ||
    typeof verification.challenge !== "string" ||
    typeof verification.domain !== "string" ||
    typeof verification.wellKnownUrl !== "string"
  )
    return;
  return {
    status: "redeemed",
    contact,
    credential: rotation.credential,
    domainVerification: {
      status: "unverified",
      challenge: verification.challenge,
      domain: verification.domain,
      wellKnownUrl: verification.wellKnownUrl,
    },
  };
}
