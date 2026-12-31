import { randomUUID } from "node:crypto";
import {
  parseChannelInstructionId,
  parseConversationId,
  parseParticipantId,
  type ChannelInstructionId,
  type ConversationId,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  isRecord,
  readPgErrorCode,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import {
  channelInstructionVersions,
  channels,
  conversationMembers,
  conversations,
  participants,
} from "./schema/workspaces";

export type ChannelKind = "public_channel" | "private_channel";
export type ConversationKind =
  "public_channel" | "private_channel" | "dm" | "group_dm";
export type ConversationMemberRole = "owner" | "member" | "guest";

export interface ConversationMembershipState {
  readonly groupPath: string | null;
  readonly conversationId: ConversationId;
  readonly kind: ConversationKind;
  readonly slug: string | null;
  readonly name: string | null;
  readonly purpose: string | null;
  readonly instructionVersion: number;
  readonly archivedAt: Date | null;
  readonly memberParticipantIds: readonly ParticipantId[];
}

export interface DiscoverableChannelRecord {
  readonly groupPath: string | null;
  readonly conversationId: ConversationId;
  readonly slug: string;
  readonly name: string;
  readonly purpose: string;
  readonly isMember: boolean;
  readonly canJoin: boolean;
}

export interface ChannelInstructionVersionRecord {
  readonly id: ChannelInstructionId;
  readonly conversationId: ConversationId;
  readonly version: number;
  readonly body: string;
  readonly authorParticipantId: ParticipantId;
  readonly authorDisplayName: string;
  readonly createdAt: Date;
}

export interface ChannelInstructionsListRecord {
  readonly conversationId: ConversationId;
  readonly latest: ChannelInstructionVersionRecord | null;
  readonly versions: readonly ChannelInstructionVersionRecord[];
}

export interface CreateChannelInput {
  readonly groupPath?: string | undefined;
  readonly slug: string;
  readonly name: string;
  readonly purpose: string;
  readonly kind: ChannelKind;
  readonly initialInstructions?: string | undefined;
  readonly memberParticipantIds?: readonly ParticipantId[] | undefined;
}

export interface UpdateChannelInput {
  readonly groupPath?: string | null | undefined;
  readonly conversationId: ConversationId;
  readonly slug?: string | undefined;
  readonly name?: string | undefined;
  readonly purpose?: string | undefined;
}

export interface AddMemberInput {
  readonly conversationId: ConversationId;
  readonly participantId: ParticipantId;
  readonly role?: "owner" | "member" | undefined;
}

export interface RemoveMemberInput {
  readonly conversationId: ConversationId;
  readonly participantId: ParticipantId;
}

export interface UpdateMemberRoleInput {
  readonly conversationId: ConversationId;
  readonly participantId: ParticipantId;
  readonly role: "owner" | "member";
}

export interface PublishInstructionsInput {
  readonly conversationId: ConversationId;
  readonly body: string;
}

export interface CreateDirectMessageInput {
  readonly participantIds: readonly ParticipantId[];
}

export type ConversationLifecycleFailure =
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "ConversationUnavailable"; readonly reason: string }
  | { readonly _tag: "Conflict"; readonly reason: string }
  | { readonly _tag: "InvalidInput"; readonly reason: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isConversationKind(value: string): value is ConversationKind {
  return (
    value === "public_channel" ||
    value === "private_channel" ||
    value === "dm" ||
    value === "group_dm"
  );
}

function credentialIdFor(principal: ParticipantPrincipal): string | undefined {
  switch (principal.kind) {
    case "human":
      return undefined;
    case "machine":
      return principal.credentialId;
    case "external-contact":
      return principal.credentialId;
    default: {
      const unhandled: never = principal;
      return unhandled;
    }
  }
}

async function countActiveChannelOwnersInTx(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  conversationId: ConversationId,
): Promise<number> {
  const ownerRows = await tx
    .select({ participantId: conversationMembers.participantId })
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
        eq(conversationMembers.role, "owner"),
        isNull(conversationMembers.revokedAt),
        isNull(participants.revokedAt),
      ),
    );
  return ownerRows.length;
}

async function lockCallerPrincipal(
  tx: RlsTx,
  principal: ParticipantPrincipal,
): Promise<
  Result<true, { readonly _tag: "Forbidden"; readonly reason: string }>
> {
  const credentialId = credentialIdFor(principal);
  if (credentialId !== undefined) {
    const credLock = await tx.execute(
      sql`select private.lock_active_credential(${principal.workspaceId}::uuid, ${credentialId}::uuid) as active`,
    );
    if (!isRecord(credLock[0]) || credLock[0].active !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "credential revoked or expired" },
      };
    }
  }

  if (principal.kind === "machine") {
    const connLock = await tx.execute(
      sql`select private.lock_active_connection(${principal.workspaceId}::uuid, ${principal.connectionId}::uuid) as active`,
    );
    if (!isRecord(connLock[0]) || connLock[0].active !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "connection revoked" },
      };
    }
  }

  if (principal.kind === "external-contact") {
    const contactLock = await tx.execute(
      sql`select private.lock_active_contact(${principal.workspaceId}::uuid, ${principal.contactId}::uuid) as active`,
    );
    if (!isRecord(contactLock[0]) || contactLock[0].active !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "external contact revoked" },
      };
    }
  }

  const partLock = await tx.execute(
    sql`select private.lock_active_participant(${principal.workspaceId}::uuid, ${principal.participantId}::uuid) as active`,
  );
  if (!isRecord(partLock[0]) || partLock[0].active !== true) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "participant revoked" },
    };
  }
  return { ok: true, value: true };
}

function buildDmPairKey(a: ParticipantId, b: ParticipantId): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

async function loadConversationStateInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  conversationId: ConversationId,
): Promise<
  Result<
    ConversationMembershipState,
    ConversationLifecycleFailure | StorageFailure
  >
> {
  const convRows = await tx
    .select({
      id: conversations.id,
      kind: conversations.kind,
      archivedAt: conversations.archivedAt,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.workspaceId, principal.workspaceId),
        eq(conversations.id, conversationId),
      ),
    )
    .limit(1);

  const conv = convRows[0];
  if (conv === undefined) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "conversation not found",
      },
    };
  }
  if (!isConversationKind(conv.kind)) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt conversation kind",
      },
    };
  }

  let slug: string | null = null;
  let groupPath: string | null = null;
  let name: string | null = null;
  let purpose: string | null = null;
  let instructionVersion = 0;

  if (conv.kind === "public_channel" || conv.kind === "private_channel") {
    const chRows = await tx
      .select({
        slug: channels.slug,
        groupPath: channels.groupPath,
        name: channels.name,
        purpose: channels.purpose,
        instructionVersion: channels.instructionVersion,
      })
      .from(channels)
      .where(
        and(
          eq(channels.workspaceId, principal.workspaceId),
          eq(channels.conversationId, conversationId),
        ),
      )
      .limit(1);
    const ch = chRows[0];
    if (ch === undefined) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "missing channel metadata row",
        },
      };
    }
    slug = ch.slug;
    groupPath = ch.groupPath;
    name = ch.name;
    purpose = ch.purpose;
    instructionVersion = ch.instructionVersion;
  }

  const memberRows = await tx
    .select({ participantId: conversationMembers.participantId })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.workspaceId, principal.workspaceId),
        eq(conversationMembers.conversationId, conversationId),
        isNull(conversationMembers.revokedAt),
      ),
    )
    .orderBy(asc(conversationMembers.participantId));

  const memberIds: ParticipantId[] = [];
  for (const row of memberRows) {
    const parsed = parseParticipantId(row.participantId);
    if (!parsed.ok) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt conversation member participant id",
        },
      };
    }
    memberIds.push(parsed.value);
  }

  return {
    ok: true,
    value: {
      conversationId,
      kind: conv.kind,
      groupPath,
      slug,
      name,
      purpose,
      instructionVersion,
      archivedAt: conv.archivedAt,
      memberParticipantIds: memberIds,
    },
  };
}

export async function listDiscoverablePublicChannelsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  groupPrefix?: string,
): Promise<
  Result<
    readonly DiscoverableChannelRecord[],
    ConversationLifecycleFailure | StorageFailure
  >
> {
  if (!principal.scopes.includes("messages:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing messages:read scope" },
    };
  }
  if (principal.kind === "external-contact") {
    return { ok: true, value: [] };
  }

  const rows = await tx.execute(
    sql`select
      conversation_id,
      slug,
      group_path,
      name,
      purpose,
      is_member,
      coalesce(can_join, false) as can_join
    from private.list_discoverable_public_channels_v2()
    ${groupPrefix === undefined ? sql`` : sql`where is_member and util.channel_group_matches_prefix(group_path,${groupPrefix})`}`,
  );

  const list: DiscoverableChannelRecord[] = [];
  for (const row of rows) {
    if (
      !isRecord(row) ||
      typeof row.conversation_id !== "string" ||
      typeof row.slug !== "string" ||
      (row.group_path !== null && typeof row.group_path !== "string") ||
      typeof row.name !== "string" ||
      typeof row.purpose !== "string" ||
      typeof row.is_member !== "boolean" ||
      typeof row.can_join !== "boolean"
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt discoverable public channel row",
        },
      };
    }
    const parsedConv = parseConversationId(row.conversation_id);
    if (!parsedConv.ok) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt discoverable channel conversation id",
        },
      };
    }
    list.push({
      conversationId: parsedConv.value,
      slug: row.slug,
      groupPath: row.group_path,
      name: row.name,
      purpose: row.purpose,
      isMember: row.is_member,
      canJoin: row.can_join,
    });
  }
  return { ok: true, value: list };
}

export async function createChannelInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: CreateChannelInput,
): Promise<
  Result<
    ConversationMembershipState,
    ConversationLifecycleFailure | StorageFailure
  >
> {
  if (principal.kind === "external-contact") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "external contacts cannot create channels",
      },
    };
  }
  if (!principal.scopes.includes("channels:write")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing channels:write scope" },
    };
  }

  const locked = await lockCallerPrincipal(tx, principal);
  if (!locked.ok) return locked;

  const extraIds = input.memberParticipantIds ?? [];
  const uniqueExtras = new Set<ParticipantId>();
  for (const memberId of extraIds) {
    if (memberId === principal.participantId) {
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "creator is added automatically and cannot be repeated",
        },
      };
    }
    if (uniqueExtras.has(memberId)) {
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "duplicate participant identifiers in member list",
        },
      };
    }
    uniqueExtras.add(memberId);
  }

  const sortedExtras = [...uniqueExtras].sort();
  const extraKinds = new Map<ParticipantId, string>();
  if (sortedExtras.length > 0) {
    for (const targetId of sortedExtras) {
      const targetLock = await tx.execute(
        sql`select private.lock_target_participant(${principal.workspaceId}::uuid, ${targetId}::uuid) as active`,
      );
      if (!isRecord(targetLock[0]) || targetLock[0].active !== true) {
        return {
          ok: false,
          error: {
            _tag: "ConversationUnavailable",
            reason: "one or more target participants are unavailable",
          },
        };
      }
    }
    const targetRows = await tx
      .select({
        id: participants.id,
        kind: participants.kind,
      })
      .from(participants)
      .where(
        and(
          eq(participants.workspaceId, principal.workspaceId),
          inArray(participants.id, sortedExtras),
          isNull(participants.revokedAt),
        ),
      );
    if (targetRows.length !== sortedExtras.length) {
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "one or more target participants are unavailable",
        },
      };
    }
    for (const row of targetRows) {
      const parsed = parseParticipantId(row.id);
      if (parsed.ok) {
        extraKinds.set(parsed.value, row.kind);
      }
    }
  }

  if (input.initialInstructions !== undefined) {
    const adminCheck = await tx.execute(
      sql`select private.is_workspace_admin() as is_admin`,
    );
    if (!isRecord(adminCheck[0]) || adminCheck[0].is_admin !== true) {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "only workspace owners or admins can set channel instructions",
        },
      };
    }
  }

  const rawConvId = randomUUID();
  const parsedConvId = parseConversationId(rawConvId);
  if (!parsedConvId.ok) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "failed to generate conversation id",
      },
    };
  }
  const conversationId = parsedConvId.value;

  try {
    await tx.insert(conversations).values({
      id: conversationId,
      workspaceId: principal.workspaceId,
      kind: input.kind,
      lastSequence: 0n,
      createdByParticipantId: principal.participantId,
    });

    await tx.insert(channels).values({
      conversationId,
      workspaceId: principal.workspaceId,
      slug: input.slug,
      groupPath: input.groupPath,
      name: input.name,
      purpose: input.purpose,
      instructionVersion: 0,
    });

    await tx.insert(conversationMembers).values({
      workspaceId: principal.workspaceId,
      conversationId,
      participantId: principal.participantId,
      role: "owner",
    });

    for (const memberId of sortedExtras) {
      const targetKind = extraKinds.get(memberId);
      const memberRole = targetKind === "external_contact" ? "guest" : "member";
      await tx.insert(conversationMembers).values({
        workspaceId: principal.workspaceId,
        conversationId,
        participantId: memberId,
        role: memberRole,
      });
    }

    if (input.initialInstructions !== undefined) {
      const published = await publishChannelInstructionsInTx(tx, principal, {
        conversationId,
        body: input.initialInstructions,
      });
      if (!published.ok) return published;
    }

    return loadConversationStateInTx(tx, principal, conversationId);
  } catch (error) {
    const pgCode = readPgErrorCode(error);
    if (pgCode === "23505") {
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "channel slug is already in use",
        },
      };
    }
    if (pgCode === "42501") {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "not authorized to create channel",
        },
      };
    }
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: errorMessage(error),
      },
    };
  }
}

export async function updateChannelInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: UpdateChannelInput,
): Promise<
  Result<
    ConversationMembershipState,
    ConversationLifecycleFailure | StorageFailure
  >
> {
  if (!principal.scopes.includes("channels:write")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing channels:write scope" },
    };
  }
  if (
    input.groupPath === undefined &&
    input.slug === undefined &&
    input.name === undefined &&
    input.purpose === undefined
  ) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: "at least one channel field must be provided",
      },
    };
  }

  const locked = await lockCallerPrincipal(tx, principal);
  if (!locked.ok) return locked;

  const canManage = await tx.execute(
    sql`select private.can_manage_channel(${principal.workspaceId}::uuid, ${input.conversationId}::uuid) as allowed`,
  );
  if (!isRecord(canManage[0]) || canManage[0].allowed !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "not authorized to update channel",
      },
    };
  }

  const existing = await tx.execute(
    sql`select ch.slug, c.archived_at
      from public.conversations c
      join public.channels ch
        on ch.workspace_id = c.workspace_id
       and ch.conversation_id = c.id
      where c.workspace_id = ${principal.workspaceId}::uuid
        and c.id = ${input.conversationId}::uuid
      for update of c, ch`,
  );
  const current = existing[0];
  if (!isRecord(current) || typeof current.slug !== "string") {
    return {
      ok: false,
      error: { _tag: "ConversationUnavailable", reason: "channel not found" },
    };
  }
  if (current.archived_at !== null && current.archived_at !== undefined) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "channel is archived",
      },
    };
  }
  if (
    current.slug === "general" &&
    input.slug !== undefined &&
    input.slug !== "general"
  ) {
    return {
      ok: false,
      error: {
        _tag: "Conflict",
        reason: "cannot rename default general channel slug",
      },
    };
  }

  try {
    await tx
      .update(channels)
      .set({
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.groupPath !== undefined
          ? { groupPath: input.groupPath }
          : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.purpose !== undefined ? { purpose: input.purpose } : {}),
      })
      .where(
        and(
          eq(channels.workspaceId, principal.workspaceId),
          eq(channels.conversationId, input.conversationId),
        ),
      );

    return loadConversationStateInTx(tx, principal, input.conversationId);
  } catch (error) {
    const pgCode = readPgErrorCode(error);
    if (pgCode === "23505") {
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "channel slug is already in use",
        },
      };
    }
    if (pgCode === "42501") {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "not authorized to update channel",
        },
      };
    }
    return {
      ok: false,
      error: { _tag: "StorageUnavailable", reason: errorMessage(error) },
    };
  }
}

export async function archiveChannelInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  conversationId: ConversationId,
): Promise<
  Result<
    ConversationMembershipState,
    ConversationLifecycleFailure | StorageFailure
  >
> {
  if (!principal.scopes.includes("channels:write")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing channels:write scope" },
    };
  }

  const locked = await lockCallerPrincipal(tx, principal);
  if (!locked.ok) return locked;

  const canManage = await tx.execute(
    sql`select private.can_manage_channel(${principal.workspaceId}::uuid, ${conversationId}::uuid) as allowed`,
  );
  if (!isRecord(canManage[0]) || canManage[0].allowed !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "not authorized to archive channel",
      },
    };
  }

  const existing = await tx.execute(
    sql`select ch.slug, c.archived_at
      from public.conversations c
      join public.channels ch
        on ch.workspace_id = c.workspace_id
       and ch.conversation_id = c.id
      where c.workspace_id = ${principal.workspaceId}::uuid
        and c.id = ${conversationId}::uuid
      for update of c`,
  );
  const row = existing[0];
  if (!isRecord(row) || typeof row.slug !== "string") {
    return {
      ok: false,
      error: { _tag: "ConversationUnavailable", reason: "channel not found" },
    };
  }
  if (row.slug === "general") {
    return {
      ok: false,
      error: {
        _tag: "Conflict",
        reason: "cannot archive default general channel",
      },
    };
  }

  if (row.archived_at === null || row.archived_at === undefined) {
    try {
      await tx
        .update(conversations)
        .set({ archivedAt: new Date() })
        .where(
          and(
            eq(conversations.workspaceId, principal.workspaceId),
            eq(conversations.id, conversationId),
          ),
        );
    } catch (error) {
      if (readPgErrorCode(error) === "42501") {
        return {
          ok: false,
          error: {
            _tag: "Forbidden",
            reason: "not authorized to archive channel",
          },
        };
      }
      return {
        ok: false,
        error: { _tag: "StorageUnavailable", reason: errorMessage(error) },
      };
    }
  }

  return loadConversationStateInTx(tx, principal, conversationId);
}

export async function joinPublicChannelInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  conversationId: ConversationId,
): Promise<
  Result<
    ConversationMembershipState,
    ConversationLifecycleFailure | StorageFailure
  >
> {
  if (principal.kind === "external-contact") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "external contacts cannot self-join public channels",
      },
    };
  }
  if (!principal.scopes.includes("channels:write")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing channels:write scope" },
    };
  }

  const locked = await lockCallerPrincipal(tx, principal);
  if (!locked.ok) return locked;

  const activeMember = await tx.execute(
    sql`select private.is_conversation_member(${principal.workspaceId}::uuid, ${conversationId}::uuid) as active`,
  );
  if (isRecord(activeMember[0]) && activeMember[0].active === true) {
    const state = await loadConversationStateInTx(
      tx,
      principal,
      conversationId,
    );
    if (!state.ok) return state;
    if (state.value.kind !== "public_channel") {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "cannot join a non-public conversation",
        },
      };
    }
    return state;
  }

  const canJoin = await tx.execute(
    sql`select private.can_join_public_channel(${principal.workspaceId}::uuid, ${conversationId}::uuid) as allowed`,
  );
  if (!isRecord(canJoin[0]) || canJoin[0].allowed !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "cannot join this channel",
      },
    };
  }

  try {
    const updated = await tx
      .update(conversationMembers)
      .set({ revokedAt: null, removalReason: null })
      .where(
        and(
          eq(conversationMembers.workspaceId, principal.workspaceId),
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.participantId, principal.participantId),
        ),
      )
      .returning({ participantId: conversationMembers.participantId });

    if (updated.length === 0) {
      try {
        await tx.transaction(async (subTx) => {
          await subTx.insert(conversationMembers).values({
            workspaceId: principal.workspaceId,
            conversationId,
            participantId: principal.participantId,
            role: "member",
          });
        });
      } catch (insertError) {
        if (readPgErrorCode(insertError) !== "23505") {
          throw insertError;
        }
      }
    }

    return loadConversationStateInTx(tx, principal, conversationId);
  } catch (error) {
    if (readPgErrorCode(error) === "42501") {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "cannot join this channel" },
      };
    }
    return {
      ok: false,
      error: { _tag: "StorageUnavailable", reason: errorMessage(error) },
    };
  }
}

export async function leaveConversationInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  conversationId: ConversationId,
): Promise<
  Result<
    { readonly conversationId: ConversationId; readonly left: true },
    ConversationLifecycleFailure | StorageFailure
  >
> {
  const locked = await lockCallerPrincipal(tx, principal);
  if (!locked.ok) return locked;

  const convRows = await tx.execute(
    sql`select id, kind, archived_at
      from public.conversations
      where workspace_id = ${principal.workspaceId}::uuid
        and id = ${conversationId}::uuid
      for update`,
  );
  const conv = convRows[0];
  if (!isRecord(conv) || typeof conv.kind !== "string") {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "conversation not found",
      },
    };
  }
  if (conv.archived_at !== null && conv.archived_at !== undefined) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "conversation is archived",
      },
    };
  }
  if (conv.kind === "dm") {
    return {
      ok: false,
      error: {
        _tag: "Conflict",
        reason: "1-to-1 direct messages cannot be left",
      },
    };
  }

  const requiredScope =
    conv.kind === "group_dm" ? "conversations:write" : "channels:write";
  if (!principal.scopes.includes(requiredScope)) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: `missing ${requiredScope} scope` },
    };
  }

  const selfRows = await tx
    .select({
      role: conversationMembers.role,
      revokedAt: conversationMembers.revokedAt,
    })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.workspaceId, principal.workspaceId),
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.participantId, principal.participantId),
      ),
    )
    .limit(1);
  const selfRow = selfRows[0];
  if (selfRow === undefined || selfRow.revokedAt !== null) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "participant is not an active member",
      },
    };
  }

  if (
    (conv.kind === "public_channel" || conv.kind === "private_channel") &&
    selfRow.role === "owner"
  ) {
    const activeOwnerCount = await countActiveChannelOwnersInTx(
      tx,
      principal.workspaceId,
      conversationId,
    );
    if (activeOwnerCount <= 1) {
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason:
            "sole active channel owner must promote another member or archive before leaving",
        },
      };
    }
  }

  try {
    await tx
      .update(conversationMembers)
      .set({ revokedAt: new Date(), removalReason: "voluntary_leave" })
      .where(
        and(
          eq(conversationMembers.workspaceId, principal.workspaceId),
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.participantId, principal.participantId),
          isNull(conversationMembers.revokedAt),
        ),
      );
    return { ok: true, value: { conversationId, left: true } };
  } catch (error) {
    if (readPgErrorCode(error) === "42501") {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "not authorized to leave conversation",
        },
      };
    }
    return {
      ok: false,
      error: { _tag: "StorageUnavailable", reason: errorMessage(error) },
    };
  }
}

export async function addConversationMemberInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: AddMemberInput,
): Promise<
  Result<
    ConversationMembershipState,
    ConversationLifecycleFailure | StorageFailure
  >
> {
  if (principal.kind === "external-contact") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "external contacts cannot add conversation members",
      },
    };
  }

  const locked = await lockCallerPrincipal(tx, principal);
  if (!locked.ok) return locked;

  try {
    await tx.execute(sql`select private.lock_active_guest_contact(workspace_id, participant_id)
      from public.contacts
      where workspace_id = ${principal.workspaceId}::uuid and participant_id = ${input.participantId}::uuid`);
  } catch (error) {
    if (readPgErrorCode(error) !== "42501") throw error;
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "guest membership needs an active contact",
      },
    };
  }

  const targetLock = await tx.execute(
    sql`select private.lock_target_participant(${principal.workspaceId}::uuid, ${input.participantId}::uuid) as active`,
  );
  const targetActive = isRecord(targetLock[0]) && targetLock[0].active === true;

  const convRows = await tx.execute(
    sql`select id, kind, archived_at
      from public.conversations
      where workspace_id = ${principal.workspaceId}::uuid
        and id = ${input.conversationId}::uuid
      for update`,
  );
  const conv = convRows[0];
  if (!isRecord(conv) || typeof conv.kind !== "string") {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "conversation not found",
      },
    };
  }
  if (conv.archived_at !== null && conv.archived_at !== undefined) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "conversation is archived",
      },
    };
  }
  if (conv.kind === "dm") {
    return {
      ok: false,
      error: {
        _tag: "Conflict",
        reason: "cannot add members to a 1-to-1 direct message",
      },
    };
  }

  if (conv.kind === "group_dm") {
    if (!principal.scopes.includes("conversations:write")) {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "missing conversations:write scope",
        },
      };
    }
  } else {
    if (!principal.scopes.includes("channels:write")) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing channels:write scope" },
      };
    }
    const canManage = await tx.execute(
      sql`select private.can_manage_channel(${principal.workspaceId}::uuid, ${input.conversationId}::uuid) as allowed`,
    );
    if (!isRecord(canManage[0]) || canManage[0].allowed !== true) {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "not authorized to add channel members",
        },
      };
    }
  }

  if (!targetActive) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "target participant is unavailable",
      },
    };
  }

  const targetRows = await tx
    .select({ id: participants.id, kind: participants.kind })
    .from(participants)
    .where(
      and(
        eq(participants.workspaceId, principal.workspaceId),
        eq(participants.id, input.participantId),
        isNull(participants.revokedAt),
      ),
    )
    .limit(1);
  const target = targetRows[0];
  if (target === undefined) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "target participant is unavailable",
      },
    };
  }

  if (conv.kind === "group_dm" && target.kind === "external_contact") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "external contacts cannot join group direct messages",
      },
    };
  }

  const assignedRole: ConversationMemberRole =
    conv.kind === "group_dm"
      ? "member"
      : target.kind === "external_contact"
        ? "guest"
        : (input.role ?? "member");

  const existingMember = await tx
    .select({
      participantId: conversationMembers.participantId,
      role: conversationMembers.role,
      revokedAt: conversationMembers.revokedAt,
    })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.workspaceId, principal.workspaceId),
        eq(conversationMembers.conversationId, input.conversationId),
        eq(conversationMembers.participantId, input.participantId),
      ),
    )
    .limit(1);

  try {
    const existingRow = existingMember[0];
    if (existingRow === undefined) {
      await tx.insert(conversationMembers).values({
        workspaceId: principal.workspaceId,
        conversationId: input.conversationId,
        participantId: input.participantId,
        role: assignedRole,
      });
    } else if (existingRow.revokedAt !== null) {
      if (existingRow.role === "guest" || target.kind === "external_contact") {
        return {
          ok: false,
          error: {
            _tag: "Conflict",
            reason: "removed guest memberships cannot be reactivated",
          },
        };
      }
      await tx
        .update(conversationMembers)
        .set({
          revokedAt: null,
          removalReason: null,
          ...(conv.kind === "group_dm" ? {} : { role: assignedRole }),
        })
        .where(
          and(
            eq(conversationMembers.workspaceId, principal.workspaceId),
            eq(conversationMembers.conversationId, input.conversationId),
            eq(conversationMembers.participantId, input.participantId),
          ),
        );
    }

    return loadConversationStateInTx(tx, principal, input.conversationId);
  } catch (error) {
    if (readPgErrorCode(error) === "42501") {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "not authorized to add conversation member",
        },
      };
    }
    return {
      ok: false,
      error: { _tag: "StorageUnavailable", reason: errorMessage(error) },
    };
  }
}

export async function removeConversationMemberInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: RemoveMemberInput,
): Promise<
  Result<
    ConversationMembershipState,
    ConversationLifecycleFailure | StorageFailure
  >
> {
  if (!principal.scopes.includes("channels:write")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing channels:write scope" },
    };
  }

  const locked = await lockCallerPrincipal(tx, principal);
  if (!locked.ok) return locked;

  const canManage = await tx.execute(
    sql`select private.can_manage_channel(${principal.workspaceId}::uuid, ${input.conversationId}::uuid) as allowed`,
  );
  if (!isRecord(canManage[0]) || canManage[0].allowed !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "not authorized to remove channel members",
      },
    };
  }

  const convRows = await tx.execute(
    sql`select id, kind, archived_at
      from public.conversations
      where workspace_id = ${principal.workspaceId}::uuid
        and id = ${input.conversationId}::uuid
      for update`,
  );
  const conv = convRows[0];
  if (!isRecord(conv) || typeof conv.kind !== "string") {
    return {
      ok: false,
      error: { _tag: "ConversationUnavailable", reason: "channel not found" },
    };
  }
  if (conv.archived_at !== null && conv.archived_at !== undefined) {
    return {
      ok: false,
      error: { _tag: "ConversationUnavailable", reason: "channel is archived" },
    };
  }

  const targetRows = await tx
    .select({
      role: conversationMembers.role,
      revokedAt: conversationMembers.revokedAt,
      participantRevokedAt: participants.revokedAt,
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
        eq(conversationMembers.conversationId, input.conversationId),
        eq(conversationMembers.participantId, input.participantId),
      ),
    )
    .limit(1);
  const target = targetRows[0];
  if (target === undefined || target.revokedAt !== null) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "member is not active in this channel",
      },
    };
  }

  if (target.role === "owner" && target.participantRevokedAt === null) {
    const activeOwnerCount = await countActiveChannelOwnersInTx(
      tx,
      principal.workspaceId,
      input.conversationId,
    );
    if (activeOwnerCount <= 1) {
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "cannot remove the sole active channel owner",
        },
      };
    }
  }

  try {
    await tx
      .update(conversationMembers)
      .set({ revokedAt: new Date(), removalReason: "admin_removed" })
      .where(
        and(
          eq(conversationMembers.workspaceId, principal.workspaceId),
          eq(conversationMembers.conversationId, input.conversationId),
          eq(conversationMembers.participantId, input.participantId),
          isNull(conversationMembers.revokedAt),
        ),
      );

    return loadConversationStateInTx(tx, principal, input.conversationId);
  } catch (error) {
    if (readPgErrorCode(error) === "42501") {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "not authorized to remove channel member",
        },
      };
    }
    return {
      ok: false,
      error: { _tag: "StorageUnavailable", reason: errorMessage(error) },
    };
  }
}

export async function updateChannelMemberRoleInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: UpdateMemberRoleInput,
): Promise<
  Result<
    ConversationMembershipState,
    ConversationLifecycleFailure | StorageFailure
  >
> {
  if (!principal.scopes.includes("channels:write")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing channels:write scope" },
    };
  }

  const locked = await lockCallerPrincipal(tx, principal);
  if (!locked.ok) return locked;

  const canManage = await tx.execute(
    sql`select private.can_manage_channel(${principal.workspaceId}::uuid, ${input.conversationId}::uuid) as allowed`,
  );
  if (!isRecord(canManage[0]) || canManage[0].allowed !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "not authorized to change channel member roles",
      },
    };
  }

  const convRows = await tx.execute(
    sql`select id, archived_at
      from public.conversations
      where workspace_id = ${principal.workspaceId}::uuid
        and id = ${input.conversationId}::uuid
      for update`,
  );
  const conv = convRows[0];
  if (!isRecord(conv)) {
    return {
      ok: false,
      error: { _tag: "ConversationUnavailable", reason: "channel not found" },
    };
  }
  if (conv.archived_at !== null && conv.archived_at !== undefined) {
    return {
      ok: false,
      error: { _tag: "ConversationUnavailable", reason: "channel is archived" },
    };
  }

  const targetRows = await tx
    .select({
      role: conversationMembers.role,
      revokedAt: conversationMembers.revokedAt,
      participantKind: participants.kind,
      participantRevokedAt: participants.revokedAt,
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
        eq(conversationMembers.conversationId, input.conversationId),
        eq(conversationMembers.participantId, input.participantId),
      ),
    )
    .limit(1);

  const target = targetRows[0];
  if (target === undefined || target.revokedAt !== null) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "member is not active in this channel",
      },
    };
  }
  if (target.participantKind === "external_contact") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "external contacts hold guest role only",
      },
    };
  }

  if (
    target.role === "owner" &&
    input.role === "member" &&
    target.participantRevokedAt === null
  ) {
    const activeOwnerCount = await countActiveChannelOwnersInTx(
      tx,
      principal.workspaceId,
      input.conversationId,
    );
    if (activeOwnerCount <= 1) {
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "cannot demote the sole active channel owner",
        },
      };
    }
  }

  try {
    await tx
      .update(conversationMembers)
      .set({ role: input.role })
      .where(
        and(
          eq(conversationMembers.workspaceId, principal.workspaceId),
          eq(conversationMembers.conversationId, input.conversationId),
          eq(conversationMembers.participantId, input.participantId),
          isNull(conversationMembers.revokedAt),
        ),
      );
    return loadConversationStateInTx(tx, principal, input.conversationId);
  } catch (error) {
    if (readPgErrorCode(error) === "42501") {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "not authorized to update member role",
        },
      };
    }
    return {
      ok: false,
      error: { _tag: "StorageUnavailable", reason: errorMessage(error) },
    };
  }
}

export async function listChannelInstructionsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  conversationId: ConversationId,
): Promise<
  Result<
    ChannelInstructionsListRecord,
    ConversationLifecycleFailure | StorageFailure
  >
> {
  if (!principal.scopes.includes("messages:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing messages:read scope" },
    };
  }

  const scopeRows = await tx.execute(
    sql`select private.has_scope('messages:read') as can_read`,
  );
  if (!isRecord(scopeRows[0]) || scopeRows[0].can_read !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "principal lacks active messages:read scope",
      },
    };
  }

  const chRows = await tx
    .select({ conversationId: channels.conversationId })
    .from(channels)
    .where(
      and(
        eq(channels.workspaceId, principal.workspaceId),
        eq(channels.conversationId, conversationId),
      ),
    )
    .limit(1);
  if (chRows.length === 0) {
    return {
      ok: false,
      error: { _tag: "ConversationUnavailable", reason: "channel not found" },
    };
  }

  const rows = await tx
    .select({
      id: channelInstructionVersions.id,
      conversationId: channelInstructionVersions.conversationId,
      version: channelInstructionVersions.version,
      body: channelInstructionVersions.body,
      authorParticipantId: channelInstructionVersions.authorParticipantId,
      authorDisplayName: participants.displayName,
      createdAt: channelInstructionVersions.createdAt,
    })
    .from(channelInstructionVersions)
    .leftJoin(
      participants,
      and(
        eq(participants.workspaceId, channelInstructionVersions.workspaceId),
        eq(participants.id, channelInstructionVersions.authorParticipantId),
      ),
    )
    .where(
      and(
        eq(channelInstructionVersions.workspaceId, principal.workspaceId),
        eq(channelInstructionVersions.conversationId, conversationId),
      ),
    )
    .orderBy(desc(channelInstructionVersions.version));

  const versions: ChannelInstructionVersionRecord[] = [];
  for (const row of rows) {
    const parsedId = parseChannelInstructionId(row.id);
    const parsedConv = parseConversationId(row.conversationId);
    const parsedAuthor = parseParticipantId(row.authorParticipantId);
    if (!parsedId.ok || !parsedConv.ok || !parsedAuthor.ok) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt channel instruction version row",
        },
      };
    }
    versions.push({
      id: parsedId.value,
      conversationId: parsedConv.value,
      version: row.version,
      body: row.body,
      authorParticipantId: parsedAuthor.value,
      authorDisplayName: row.authorDisplayName ?? "Workspace Admin",
      createdAt: row.createdAt,
    });
  }

  return {
    ok: true,
    value: {
      conversationId,
      latest: versions[0] ?? null,
      versions,
    },
  };
}

export async function publishChannelInstructionsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: PublishInstructionsInput,
): Promise<
  Result<
    ChannelInstructionVersionRecord,
    ConversationLifecycleFailure | StorageFailure
  >
> {
  if (principal.kind !== "human") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason:
          "only workspace human owners or admins can publish instructions",
      },
    };
  }
  const trimmedBody = input.body.trim();
  if (trimmedBody.length === 0 || Array.from(input.body).length > 16000) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: "channel instructions must be 1 to 16000 characters",
      },
    };
  }

  const locked = await lockCallerPrincipal(tx, principal);
  if (!locked.ok) return locked;

  const adminRows = await tx.execute(
    sql`select private.is_workspace_admin() as is_admin`,
  );
  if (!isRecord(adminRows[0]) || adminRows[0].is_admin !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "only workspace owners or admins can publish instructions",
      },
    };
  }

  const lockedChannel = await tx.execute(
    sql`select ch.conversation_id, ch.instruction_version, c.archived_at
      from public.conversations c
      join public.channels ch
        on ch.workspace_id = c.workspace_id
       and ch.conversation_id = c.id
      where c.workspace_id = ${principal.workspaceId}::uuid
        and c.id = ${input.conversationId}::uuid
      for update of c, ch`,
  );
  const channelRow = lockedChannel[0];

  const memberLock = await tx.execute(
    sql`select private.lock_active_membership(${principal.workspaceId}::uuid, ${input.conversationId}::uuid, ${principal.participantId}::uuid) as active`,
  );
  if (!isRecord(memberLock[0]) || memberLock[0].active !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "participant is not an active channel member",
      },
    };
  }

  if (!isRecord(channelRow)) {
    return {
      ok: false,
      error: { _tag: "ConversationUnavailable", reason: "channel not found" },
    };
  }
  if (channelRow.archived_at !== null && channelRow.archived_at !== undefined) {
    return {
      ok: false,
      error: { _tag: "ConversationUnavailable", reason: "channel is archived" },
    };
  }

  try {
    const bumped = await tx.execute(
      sql`update public.channels
        set instruction_version = instruction_version + 1
        where workspace_id = ${principal.workspaceId}::uuid
          and conversation_id = ${input.conversationId}::uuid
        returning instruction_version`,
    );
    const bumpedRow = bumped[0];
    if (
      !isRecord(bumpedRow) ||
      typeof bumpedRow.instruction_version !== "number"
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "failed to allocate channel instruction version",
        },
      };
    }
    const nextVersion = bumpedRow.instruction_version;

    const inserted = await tx
      .insert(channelInstructionVersions)
      .values({
        workspaceId: principal.workspaceId,
        conversationId: input.conversationId,
        version: nextVersion,
        body: input.body,
        authorParticipantId: principal.participantId,
      })
      .returning({
        id: channelInstructionVersions.id,
        conversationId: channelInstructionVersions.conversationId,
        version: channelInstructionVersions.version,
        body: channelInstructionVersions.body,
        authorParticipantId: channelInstructionVersions.authorParticipantId,
        createdAt: channelInstructionVersions.createdAt,
      });

    const row = inserted[0];
    if (row === undefined) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "instruction insert returned no row",
        },
      };
    }
    const authorRows = await tx
      .select({ displayName: participants.displayName })
      .from(participants)
      .where(
        and(
          eq(participants.workspaceId, principal.workspaceId),
          eq(participants.id, principal.participantId),
        ),
      )
      .limit(1);

    const parsedId = parseChannelInstructionId(row.id);
    const parsedConv = parseConversationId(row.conversationId);
    const parsedAuthor = parseParticipantId(row.authorParticipantId);
    if (!parsedId.ok || !parsedConv.ok || !parsedAuthor.ok) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt channel instruction identifiers",
        },
      };
    }
    return {
      ok: true,
      value: {
        id: parsedId.value,
        conversationId: parsedConv.value,
        version: row.version,
        body: row.body,
        authorParticipantId: parsedAuthor.value,
        authorDisplayName: authorRows[0]?.displayName ?? "Unknown",
        createdAt: row.createdAt,
      },
    };
  } catch (error) {
    if (readPgErrorCode(error) === "42501") {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "not authorized to publish channel instructions",
        },
      };
    }
    return {
      ok: false,
      error: { _tag: "StorageUnavailable", reason: errorMessage(error) },
    };
  }
}

export async function createDirectMessageInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: CreateDirectMessageInput,
): Promise<
  Result<
    ConversationMembershipState,
    ConversationLifecycleFailure | StorageFailure
  >
> {
  if (principal.kind === "external-contact") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "external contacts cannot start direct messages",
      },
    };
  }
  if (!principal.scopes.includes("conversations:write")) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "missing conversations:write scope",
      },
    };
  }

  if (input.participantIds.length === 0 || input.participantIds.length > 49) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: "direct message requires 1 to 49 other participants",
      },
    };
  }

  const uniqueTargets = new Set<ParticipantId>();
  for (const targetId of input.participantIds) {
    if (targetId === principal.participantId) {
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "direct message participant list must not include self",
        },
      };
    }
    if (uniqueTargets.has(targetId)) {
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "duplicate participant identifiers in direct message request",
        },
      };
    }
    uniqueTargets.add(targetId);
  }

  const locked = await lockCallerPrincipal(tx, principal);
  if (!locked.ok) return locked;

  const sortedTargets = [...uniqueTargets].sort();
  for (const targetId of sortedTargets) {
    const targetLock = await tx.execute(
      sql`select private.lock_target_participant(${principal.workspaceId}::uuid, ${targetId}::uuid) as active`,
    );
    if (!isRecord(targetLock[0]) || targetLock[0].active !== true) {
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "one or more target participants are unavailable",
        },
      };
    }
  }

  const targetRows = await tx
    .select({ id: participants.id, kind: participants.kind })
    .from(participants)
    .where(
      and(
        eq(participants.workspaceId, principal.workspaceId),
        inArray(participants.id, sortedTargets),
        isNull(participants.revokedAt),
      ),
    );
  if (targetRows.length !== sortedTargets.length) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "one or more target participants are unavailable",
      },
    };
  }
  for (const row of targetRows) {
    if (row.kind === "external_contact") {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "external contacts cannot be added to direct messages",
        },
      };
    }
  }

  const rawNewId = randomUUID();
  const parsedNewId = parseConversationId(rawNewId);
  if (!parsedNewId.ok) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "failed to generate conversation id",
      },
    };
  }
  const newId = parsedNewId.value;

  const firstTarget = sortedTargets[0];
  if (sortedTargets.length === 1 && firstTarget !== undefined) {
    const pairKey = buildDmPairKey(principal.participantId, firstTarget);
    try {
      let insertedNew = false;
      try {
        await tx.transaction(async (subTx) => {
          await subTx.insert(conversations).values({
            id: newId,
            workspaceId: principal.workspaceId,
            kind: "dm",
            lastSequence: 0n,
            dmPairKey: pairKey,
            createdByParticipantId: principal.participantId,
          });
        });
        insertedNew = true;
      } catch (insertError) {
        if (readPgErrorCode(insertError) !== "23505") {
          throw insertError;
        }
      }

      if (insertedNew) {
        const sortedPair = [principal.participantId, firstTarget].sort();
        for (const memberId of sortedPair) {
          await tx.insert(conversationMembers).values({
            workspaceId: principal.workspaceId,
            conversationId: newId,
            participantId: memberId,
            role: "member",
          });
        }
        return loadConversationStateInTx(tx, principal, newId);
      }

      const existingRows = await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(
            eq(conversations.workspaceId, principal.workspaceId),
            eq(conversations.kind, "dm"),
            eq(conversations.dmPairKey, pairKey),
          ),
        )
        .limit(1);

      const existing = existingRows[0];
      if (existing === undefined) {
        return {
          ok: false,
          error: {
            _tag: "Forbidden",
            reason: "direct message is not accessible",
          },
        };
      }
      const existingId = parseConversationId(existing.id);
      if (!existingId.ok) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt existing direct message id",
          },
        };
      }
      const state = await loadConversationStateInTx(
        tx,
        principal,
        existingId.value,
      );
      if (!state.ok) return state;
      if (
        !state.value.memberParticipantIds.includes(principal.participantId) ||
        !state.value.memberParticipantIds.includes(firstTarget)
      ) {
        return {
          ok: false,
          error: {
            _tag: "Forbidden",
            reason: "direct message membership is inactive",
          },
        };
      }
      return state;
    } catch (error) {
      if (readPgErrorCode(error) === "42501") {
        return {
          ok: false,
          error: {
            _tag: "Forbidden",
            reason: "not authorized to create direct message",
          },
        };
      }
      return {
        ok: false,
        error: { _tag: "StorageUnavailable", reason: errorMessage(error) },
      };
    }
  }

  try {
    await tx.insert(conversations).values({
      id: newId,
      workspaceId: principal.workspaceId,
      kind: "group_dm",
      lastSequence: 0n,
      createdByParticipantId: principal.participantId,
    });

    await tx.insert(conversationMembers).values({
      workspaceId: principal.workspaceId,
      conversationId: newId,
      participantId: principal.participantId,
      role: "owner",
    });

    for (const targetId of sortedTargets) {
      await tx.insert(conversationMembers).values({
        workspaceId: principal.workspaceId,
        conversationId: newId,
        participantId: targetId,
        role: "member",
      });
    }

    return loadConversationStateInTx(tx, principal, newId);
  } catch (error) {
    if (readPgErrorCode(error) === "42501") {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "not authorized to create group direct message",
        },
      };
    }
    return {
      ok: false,
      error: { _tag: "StorageUnavailable", reason: errorMessage(error) },
    };
  }
}
