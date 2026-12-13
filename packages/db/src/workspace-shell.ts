import {
  parseConversationId,
  parseParticipantId,
  parseWorkspaceId,
  type ConversationId,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  listChannelInstructionsInTx,
  listDiscoverablePublicChannelsInTx,
  type ChannelInstructionsListRecord,
  type ConversationMemberRole,
  type DiscoverableChannelRecord,
} from "./conversations";
import {
  hydrateConversationMessagesInTx,
  parseBigIntString,
  type ConversationMessageRecord,
} from "./messaging";
import {
  isRecord,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import {
  channels,
  conversationMembers,
  conversations,
  inboxItems,
  messageMentions,
  messages,
  participants,
  workspaces,
} from "./schema/workspaces";

export type ShellParticipantKind =
  "human" | "agent" | "service" | "external_contact";

export type ShellParticipantRole = "owner" | "admin" | "member" | "contact";

export type ShellChannelKind = "public_channel" | "private_channel";

export type ShellDirectMessageKind = "dm" | "group_dm";

export interface WorkspaceShellQuery {
  readonly channelSlug?: string | undefined;
  readonly conversationId?: ConversationId | undefined;
  readonly messageLimit: number;
}

export interface WorkspaceShellChannelRecord {
  readonly conversationId: ConversationId;
  readonly slug: string;
  readonly name: string;
  readonly purpose: string;
  readonly kind: ShellChannelKind;
  readonly lastSequence: bigint;
  readonly lastReadSequence: bigint;
  readonly unreadCount: number;
  readonly unreadMentionCount: number;
  readonly instructionVersion: number;
  readonly archivedAt: Date | null;
  readonly viewerRole: ConversationMemberRole;
}

export interface WorkspaceShellParticipantRecord {
  readonly participantId: ParticipantId;
  readonly displayName: string;
  readonly kind: ShellParticipantKind;
  readonly role: ShellParticipantRole;
}

export interface WorkspaceShellConversationMemberRecord {
  readonly participantId: ParticipantId;
  readonly displayName: string;
  readonly kind: ShellParticipantKind;
  readonly workspaceRole: ShellParticipantRole;
  readonly conversationRole: ConversationMemberRole;
}

export interface WorkspaceShellDirectMessageRecord {
  readonly conversationId: ConversationId;
  readonly kind: ShellDirectMessageKind;
  readonly lastSequence: bigint;
  readonly lastReadSequence: bigint;
  readonly unreadCount: number;
  readonly unreadMentionCount: number;
  readonly participants: readonly {
    readonly participantId: ParticipantId;
    readonly displayName: string;
    readonly kind: ShellParticipantKind;
  }[];
}

export type WorkspaceShellActiveConversationRecord =
  | {
      readonly kind: "channel";
      readonly channel: WorkspaceShellChannelRecord;
      readonly instructions: ChannelInstructionsListRecord;
      readonly members: readonly WorkspaceShellConversationMemberRecord[];
    }
  | {
      readonly kind: "direct_message";
      readonly directMessage: WorkspaceShellDirectMessageRecord;
      readonly members: readonly WorkspaceShellConversationMemberRecord[];
    };

export type WorkspaceShellMessageRecord = ConversationMessageRecord;

export interface WorkspaceShellRecord {
  readonly workspace: {
    readonly id: WorkspaceId;
    readonly slug: string;
    readonly name: string;
  };
  readonly viewer: {
    readonly participantId: ParticipantId;
    readonly displayName: string;
    readonly kind: ShellParticipantKind;
    readonly role: ShellParticipantRole;
    readonly canSend: boolean;
    readonly canManageWorkspace: boolean;
    readonly canCreateChannel: boolean;
    readonly canCreateDm: boolean;
  };
  readonly channels: readonly WorkspaceShellChannelRecord[];
  readonly discoverableChannels: readonly DiscoverableChannelRecord[];
  readonly directMessages: readonly WorkspaceShellDirectMessageRecord[];
  readonly participants: readonly WorkspaceShellParticipantRecord[];
  readonly activeChannel: WorkspaceShellChannelRecord | null;
  readonly activeConversation: WorkspaceShellActiveConversationRecord | null;
  readonly messages: readonly WorkspaceShellMessageRecord[];
}

export type WorkspaceShellLoadFailure =
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "ConversationUnavailable"; readonly reason: string };

function isShellParticipantKind(value: string): value is ShellParticipantKind {
  return (
    value === "human" ||
    value === "agent" ||
    value === "service" ||
    value === "external_contact"
  );
}

function isShellParticipantRole(value: string): value is ShellParticipantRole {
  return (
    value === "owner" ||
    value === "admin" ||
    value === "member" ||
    value === "contact"
  );
}

function isShellChannelKind(value: string): value is ShellChannelKind {
  return value === "public_channel" || value === "private_channel";
}

function isShellDirectMessageKind(
  value: string,
): value is ShellDirectMessageKind {
  return value === "dm" || value === "group_dm";
}

function isConversationMemberRole(
  value: string,
): value is ConversationMemberRole {
  return value === "owner" || value === "member" || value === "guest";
}

async function loadUnreadStatsByConversationInTx(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  viewerParticipantId: ParticipantId,
): Promise<{
  readonly unreadByConversation: ReadonlyMap<string, number>;
  readonly unreadMentionsByConversation: ReadonlyMap<string, number>;
}> {
  const [unreadRows, unreadMentionRows] = await Promise.all([
    tx
      .select({
        conversationId: inboxItems.conversationId,
        count: sql<number>`count(*)::integer`,
      })
      .from(inboxItems)
      .innerJoin(
        messages,
        and(
          eq(messages.workspaceId, inboxItems.workspaceId),
          eq(messages.conversationId, inboxItems.conversationId),
          eq(messages.id, inboxItems.messageId),
        ),
      )
      .where(
        and(
          eq(inboxItems.workspaceId, workspaceId),
          eq(inboxItems.recipientParticipantId, viewerParticipantId),
          isNull(inboxItems.readAt),
          isNull(messages.deletedAt),
        ),
      )
      .groupBy(inboxItems.conversationId),
    tx
      .select({
        conversationId: inboxItems.conversationId,
        count: sql<number>`count(*)::integer`,
      })
      .from(inboxItems)
      .innerJoin(
        messages,
        and(
          eq(messages.workspaceId, inboxItems.workspaceId),
          eq(messages.conversationId, inboxItems.conversationId),
          eq(messages.id, inboxItems.messageId),
        ),
      )
      .innerJoin(
        messageMentions,
        and(
          eq(messageMentions.workspaceId, messages.workspaceId),
          eq(messageMentions.conversationId, messages.conversationId),
          eq(messageMentions.messageId, messages.id),
          eq(messageMentions.mentionedParticipantId, viewerParticipantId),
        ),
      )
      .where(
        and(
          eq(inboxItems.workspaceId, workspaceId),
          eq(inboxItems.recipientParticipantId, viewerParticipantId),
          isNull(inboxItems.readAt),
          isNull(messages.deletedAt),
        ),
      )
      .groupBy(inboxItems.conversationId),
  ]);

  const unreadByConversation = new Map<string, number>();
  for (const row of unreadRows) {
    unreadByConversation.set(row.conversationId, Number(row.count));
  }
  const unreadMentionsByConversation = new Map<string, number>();
  for (const row of unreadMentionRows) {
    unreadMentionsByConversation.set(row.conversationId, Number(row.count));
  }
  return { unreadByConversation, unreadMentionsByConversation };
}

async function loadActiveMembersInTx(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  conversationId: ConversationId,
): Promise<
  Result<readonly WorkspaceShellConversationMemberRecord[], StorageFailure>
> {
  const rows = await tx
    .select({
      participantId: conversationMembers.participantId,
      conversationRole: conversationMembers.role,
      displayName: participants.displayName,
      kind: participants.kind,
      workspaceRole: participants.role,
    })
    .from(conversationMembers)
    .innerJoin(
      participants,
      and(
        eq(participants.workspaceId, conversationMembers.workspaceId),
        eq(participants.id, conversationMembers.participantId),
      ),
    )
    .where(
      and(
        eq(conversationMembers.workspaceId, workspaceId),
        eq(conversationMembers.conversationId, conversationId),
        isNull(conversationMembers.revokedAt),
        isNull(participants.revokedAt),
      ),
    )
    .orderBy(asc(participants.displayName), asc(participants.id));

  const members: WorkspaceShellConversationMemberRecord[] = [];
  for (const row of rows) {
    const parsedId = parseParticipantId(row.participantId);
    if (
      !parsedId.ok ||
      !isShellParticipantKind(row.kind) ||
      !isShellParticipantRole(row.workspaceRole) ||
      !isConversationMemberRole(row.conversationRole)
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt active conversation member row",
        },
      };
    }
    members.push({
      participantId: parsedId.value,
      displayName: row.displayName,
      kind: row.kind,
      workspaceRole: row.workspaceRole,
      conversationRole: row.conversationRole,
    });
  }
  return { ok: true, value: members };
}

export async function loadWorkspaceShellInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: WorkspaceShellQuery,
): Promise<
  Result<WorkspaceShellRecord, WorkspaceShellLoadFailure | StorageFailure>
> {
  if (!principal.scopes.includes("messages:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing messages:read scope" },
    };
  }

  const scopeRows = await tx.execute(
    sql`select
      private.has_scope('messages:read') as can_read,
      private.has_scope('messages:send') as can_send,
      private.has_scope('channels:write') as can_write_channels,
      private.has_scope('conversations:write') as can_write_conversations`,
  );
  const firstScope = scopeRows[0];
  if (!isRecord(firstScope) || firstScope.can_read !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "principal lacks active messages:read scope",
      },
    };
  }
  const baseCanSend =
    principal.scopes.includes("messages:send") && firstScope.can_send === true;
  const canCreateChannel =
    principal.kind !== "external-contact" &&
    principal.scopes.includes("channels:write") &&
    firstScope.can_write_channels === true;
  const canCreateDm =
    principal.kind !== "external-contact" &&
    principal.scopes.includes("conversations:write") &&
    firstScope.can_write_conversations === true;

  const workspaceRows = await tx
    .select({
      id: workspaces.id,
      slug: workspaces.slug,
      name: workspaces.name,
    })
    .from(workspaces)
    .where(eq(workspaces.id, principal.workspaceId))
    .limit(1);
  const workspaceRow = workspaceRows[0];
  if (workspaceRow === undefined) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "workspace not accessible" },
    };
  }
  const parsedWorkspaceId = parseWorkspaceId(workspaceRow.id);
  if (!parsedWorkspaceId.ok) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt workspace identifier",
      },
    };
  }

  const viewerRows = await tx
    .select({
      id: participants.id,
      displayName: participants.displayName,
      kind: participants.kind,
      role: participants.role,
    })
    .from(participants)
    .where(
      and(
        eq(participants.workspaceId, principal.workspaceId),
        eq(participants.id, principal.participantId),
        isNull(participants.revokedAt),
      ),
    )
    .limit(1);
  const viewerRow = viewerRows[0];
  if (viewerRow === undefined) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "participant revoked" },
    };
  }
  const parsedViewerId = parseParticipantId(viewerRow.id);
  if (
    !parsedViewerId.ok ||
    !isShellParticipantKind(viewerRow.kind) ||
    !isShellParticipantRole(viewerRow.role)
  ) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt viewer participant record",
      },
    };
  }

  const { unreadByConversation, unreadMentionsByConversation } =
    await loadUnreadStatsByConversationInTx(
      tx,
      principal.workspaceId,
      principal.participantId,
    );

  const cursorRows = await tx.execute(
    sql`select
      conversation_id::text as conversation_id,
      last_read_sequence::text as last_read_sequence
    from private.list_own_read_cursors()`,
  );
  const readCursorByConversation = new Map<string, bigint>();
  for (const row of cursorRows) {
    if (!isRecord(row) || typeof row.conversation_id !== "string") {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt read cursor row",
        },
      };
    }
    const parsedCursor = parseBigIntString(row.last_read_sequence);
    if (!parsedCursor.ok) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt read cursor sequence",
        },
      };
    }
    readCursorByConversation.set(row.conversation_id, parsedCursor.value);
  }

  const channelRows = await tx
    .select({
      conversationId: channels.conversationId,
      slug: channels.slug,
      name: channels.name,
      purpose: channels.purpose,
      instructionVersion: channels.instructionVersion,
      kind: conversations.kind,
      lastSequence: conversations.lastSequence,
      archivedAt: conversations.archivedAt,
      viewerRole: conversationMembers.role,
    })
    .from(channels)
    .innerJoin(
      conversations,
      and(
        eq(conversations.workspaceId, channels.workspaceId),
        eq(conversations.id, channels.conversationId),
      ),
    )
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.workspaceId, channels.workspaceId),
        eq(conversationMembers.conversationId, channels.conversationId),
        eq(conversationMembers.participantId, principal.participantId),
        isNull(conversationMembers.revokedAt),
      ),
    )
    .where(eq(channels.workspaceId, principal.workspaceId))
    .orderBy(asc(channels.slug), asc(channels.conversationId));

  const parsedChannels: WorkspaceShellChannelRecord[] = [];
  for (const row of channelRows) {
    const parsedConv = parseConversationId(row.conversationId);
    if (
      !parsedConv.ok ||
      !isShellChannelKind(row.kind) ||
      !isConversationMemberRole(row.viewerRole)
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt channel conversation record",
        },
      };
    }
    const lastReadSequence = readCursorByConversation.get(row.conversationId);
    if (lastReadSequence === undefined) {
      continue;
    }
    parsedChannels.push({
      conversationId: parsedConv.value,
      slug: row.slug,
      name: row.name,
      purpose: row.purpose,
      kind: row.kind,
      lastSequence: row.lastSequence,
      lastReadSequence,
      unreadCount: unreadByConversation.get(row.conversationId) ?? 0,
      unreadMentionCount:
        unreadMentionsByConversation.get(row.conversationId) ?? 0,
      instructionVersion: row.instructionVersion,
      archivedAt: row.archivedAt,
      viewerRole: row.viewerRole,
    });
  }

  const discoverableResult = await listDiscoverablePublicChannelsInTx(
    tx,
    principal,
  );
  if (!discoverableResult.ok) {
    if (
      discoverableResult.error._tag === "Forbidden" ||
      discoverableResult.error._tag === "StorageUnavailable"
    ) {
      return { ok: false, error: discoverableResult.error };
    }
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: discoverableResult.error.reason,
      },
    };
  }

  const dmConvRows = await tx
    .select({
      conversationId: conversations.id,
      kind: conversations.kind,
      lastSequence: conversations.lastSequence,
    })
    .from(conversations)
    .innerJoin(
      conversationMembers,
      and(
        eq(conversationMembers.workspaceId, conversations.workspaceId),
        eq(conversationMembers.conversationId, conversations.id),
        eq(conversationMembers.participantId, principal.participantId),
        isNull(conversationMembers.revokedAt),
      ),
    )
    .where(
      and(
        eq(conversations.workspaceId, principal.workspaceId),
        inArray(conversations.kind, ["dm", "group_dm"]),
        isNull(conversations.archivedAt),
      ),
    )
    .orderBy(desc(conversations.updatedAt), asc(conversations.id));

  const dmConvIds = dmConvRows.map((row) => row.conversationId);
  const dmMembersByConv = new Map<
    string,
    {
      readonly participantId: ParticipantId;
      readonly displayName: string;
      readonly kind: ShellParticipantKind;
    }[]
  >();

  if (dmConvIds.length > 0) {
    const dmMemberRows = await tx
      .select({
        conversationId: conversationMembers.conversationId,
        participantId: conversationMembers.participantId,
        displayName: participants.displayName,
        kind: participants.kind,
      })
      .from(conversationMembers)
      .innerJoin(
        participants,
        and(
          eq(participants.workspaceId, conversationMembers.workspaceId),
          eq(participants.id, conversationMembers.participantId),
        ),
      )
      .where(
        and(
          eq(conversationMembers.workspaceId, principal.workspaceId),
          inArray(conversationMembers.conversationId, dmConvIds),
          isNull(conversationMembers.revokedAt),
          isNull(participants.revokedAt),
        ),
      )
      .orderBy(asc(participants.displayName), asc(participants.id));

    for (const row of dmMemberRows) {
      const parsedId = parseParticipantId(row.participantId);
      if (!parsedId.ok || !isShellParticipantKind(row.kind)) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt direct message participant row",
          },
        };
      }
      const list = dmMembersByConv.get(row.conversationId) ?? [];
      list.push({
        participantId: parsedId.value,
        displayName: row.displayName,
        kind: row.kind,
      });
      dmMembersByConv.set(row.conversationId, list);
    }
  }

  const directMessages: WorkspaceShellDirectMessageRecord[] = [];
  for (const row of dmConvRows) {
    const parsedConv = parseConversationId(row.conversationId);
    if (!parsedConv.ok || !isShellDirectMessageKind(row.kind)) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt direct message conversation row",
        },
      };
    }
    const members = dmMembersByConv.get(row.conversationId) ?? [];
    if (row.kind === "dm" && members.length < 2) {
      continue;
    }
    const lastReadSequence = readCursorByConversation.get(row.conversationId);
    if (lastReadSequence === undefined) {
      continue;
    }
    directMessages.push({
      conversationId: parsedConv.value,
      kind: row.kind,
      lastSequence: row.lastSequence,
      lastReadSequence,
      unreadCount: unreadByConversation.get(row.conversationId) ?? 0,
      unreadMentionCount:
        unreadMentionsByConversation.get(row.conversationId) ?? 0,
      participants: members,
    });
  }

  const participantRows = await tx
    .select({
      id: participants.id,
      displayName: participants.displayName,
      kind: participants.kind,
      role: participants.role,
    })
    .from(participants)
    .where(
      and(
        eq(participants.workspaceId, principal.workspaceId),
        isNull(participants.revokedAt),
      ),
    )
    .orderBy(asc(participants.displayName), asc(participants.id));

  const visibleParticipants: WorkspaceShellParticipantRecord[] = [];
  for (const row of participantRows) {
    const parsedId = parseParticipantId(row.id);
    if (
      !parsedId.ok ||
      !isShellParticipantKind(row.kind) ||
      !isShellParticipantRole(row.role)
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt workspace participant row",
        },
      };
    }
    visibleParticipants.push({
      participantId: parsedId.value,
      displayName: row.displayName,
      kind: row.kind,
      role: row.role,
    });
  }

  let activeChannel: WorkspaceShellChannelRecord | null = null;
  let activeDm: WorkspaceShellDirectMessageRecord | null = null;

  if (query.conversationId !== undefined) {
    const matchedChannel = parsedChannels.find(
      (channel) => channel.conversationId === query.conversationId,
    );
    if (matchedChannel !== undefined) {
      activeChannel = matchedChannel;
    } else {
      const matchedDm = directMessages.find(
        (dm) => dm.conversationId === query.conversationId,
      );
      if (matchedDm === undefined) {
        return {
          ok: false,
          error: {
            _tag: "ConversationUnavailable",
            reason: "conversation not found",
          },
        };
      }
      activeDm = matchedDm;
    }
  } else if (query.channelSlug !== undefined) {
    const matched = parsedChannels.find(
      (channel) => channel.slug === query.channelSlug,
    );
    if (matched === undefined) {
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "channel not found",
        },
      };
    }
    activeChannel = matched;
  } else {
    const openChannels = parsedChannels.filter(
      (channel) => channel.archivedAt === null,
    );
    activeChannel =
      openChannels.find((channel) => channel.slug === "general") ??
      openChannels[0] ??
      null;
  }

  let activeConversation: WorkspaceShellActiveConversationRecord | null = null;
  let activeConversationId: ConversationId | null = null;
  let activeIsArchived = false;

  if (activeChannel !== null) {
    activeConversationId = activeChannel.conversationId;
    activeIsArchived = activeChannel.archivedAt !== null;
    const [membersResult, instructionsResult] = await Promise.all([
      loadActiveMembersInTx(
        tx,
        principal.workspaceId,
        activeChannel.conversationId,
      ),
      listChannelInstructionsInTx(tx, principal, activeChannel.conversationId),
    ]);
    if (!membersResult.ok) return membersResult;
    if (!instructionsResult.ok) {
      if (
        instructionsResult.error._tag === "Forbidden" ||
        instructionsResult.error._tag === "ConversationUnavailable" ||
        instructionsResult.error._tag === "StorageUnavailable"
      ) {
        return { ok: false, error: instructionsResult.error };
      }
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: instructionsResult.error.reason,
        },
      };
    }
    activeConversation = {
      kind: "channel",
      channel: activeChannel,
      instructions: instructionsResult.value,
      members: membersResult.value,
    };
  } else if (activeDm !== null) {
    activeConversationId = activeDm.conversationId;
    const membersResult = await loadActiveMembersInTx(
      tx,
      principal.workspaceId,
      activeDm.conversationId,
    );
    if (!membersResult.ok) return membersResult;
    activeConversation = {
      kind: "direct_message",
      directMessage: activeDm,
      members: membersResult.value,
    };
  }

  let loadedMessages: readonly WorkspaceShellMessageRecord[] = [];
  if (activeConversationId !== null) {
    const rawMessages = await tx
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        senderParticipantId: messages.senderParticipantId,
        senderDisplayName: participants.displayName,
        sequence: messages.sequence,
        kind: messages.kind,
        requestId: messages.requestId,
        handoffId: messages.handoffId,
        knowledgeRequestId: messages.knowledgeRequestId,
        correlationId: messages.correlationId,
        causationId: messages.causationId,
        postedAt: messages.postedAt,
        threadRootMessageId: messages.threadRootMessageId,
        broadcastToChannel: messages.broadcastToChannel,
        revisionCount: messages.revisionCount,
        editedAt: messages.editedAt,
        deletedAt: messages.deletedAt,
        blocks: messages.blocks,
      })
      .from(messages)
      .leftJoin(
        participants,
        and(
          eq(participants.workspaceId, messages.workspaceId),
          eq(participants.id, messages.senderParticipantId),
        ),
      )
      .where(
        and(
          eq(messages.workspaceId, principal.workspaceId),
          eq(messages.conversationId, activeConversationId),
          or(
            isNull(messages.threadRootMessageId),
            eq(messages.broadcastToChannel, true),
          ),
        ),
      )
      .orderBy(desc(messages.sequence), desc(messages.id))
      .limit(query.messageLimit);

    const hydrated = await hydrateConversationMessagesInTx(
      tx,
      principal.workspaceId,
      [...rawMessages].reverse(),
    );
    if (!hydrated.ok) return hydrated;
    loadedMessages = hydrated.value;
  }

  return {
    ok: true,
    value: {
      workspace: {
        id: parsedWorkspaceId.value,
        slug: workspaceRow.slug,
        name: workspaceRow.name,
      },
      viewer: {
        participantId: parsedViewerId.value,
        displayName: viewerRow.displayName,
        kind: viewerRow.kind,
        role: viewerRow.role,
        canSend: baseCanSend && !activeIsArchived,
        canManageWorkspace:
          viewerRow.kind === "human" &&
          (viewerRow.role === "owner" || viewerRow.role === "admin"),
        canCreateChannel,
        canCreateDm,
      },
      channels: parsedChannels,
      discoverableChannels: discoverableResult.value,
      directMessages,
      participants: visibleParticipants,
      activeChannel,
      activeConversation,
      messages: loadedMessages,
    },
  };
}

export async function loadWorkspaceShell(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: WorkspaceShellQuery,
): Promise<
  Result<WorkspaceShellRecord, WorkspaceShellLoadFailure | StorageFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    loadWorkspaceShellInTx(tx, principal, query),
  );
}
