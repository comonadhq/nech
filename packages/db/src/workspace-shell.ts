import {
  parseConversationId,
  parseMessageId,
  parseParticipantId,
  parseWorkspaceId,
  type ConversationId,
  type MessageId,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { TextBlock } from "./messaging";
import {
  isRecord,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import {
  channels,
  conversations,
  messages,
  participants,
  workspaces,
} from "./schema/workspaces";

export type ShellParticipantKind =
  "human" | "agent" | "service" | "external_contact";

export type ShellParticipantRole = "owner" | "admin" | "member" | "contact";

export type ShellChannelKind = "public_channel" | "private_channel";

export interface WorkspaceShellQuery {
  readonly channelSlug?: string | undefined;
  readonly messageLimit: number;
}

export interface WorkspaceShellChannelRecord {
  readonly conversationId: ConversationId;
  readonly slug: string;
  readonly name: string;
  readonly purpose: string;
  readonly kind: ShellChannelKind;
  readonly lastSequence: bigint;
}

export interface WorkspaceShellMessageRecord {
  readonly id: MessageId;
  readonly conversationId: ConversationId;
  readonly senderParticipantId: ParticipantId;
  readonly senderDisplayName: string;
  readonly sequence: bigint;
  readonly postedAt: Date;
  readonly blocks: readonly TextBlock[];
}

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
  };
  readonly channels: readonly WorkspaceShellChannelRecord[];
  readonly activeChannel: WorkspaceShellChannelRecord | null;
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

function parseStoredBlocks(
  value: unknown,
): Result<readonly TextBlock[], string> {
  if (!Array.isArray(value)) {
    return { ok: false, error: "stored message blocks must be an array" };
  }
  const parsed: TextBlock[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      item.type !== "text" ||
      typeof item.text !== "string" ||
      item.text.length === 0
    ) {
      return { ok: false, error: "corrupt stored message block" };
    }
    parsed.push({ type: "text", text: item.text });
  }
  if (parsed.length === 0) {
    return { ok: false, error: "stored message blocks must not be empty" };
  }
  return { ok: true, value: parsed };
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
      private.has_scope('messages:send') as can_send`,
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
  const canSend =
    principal.scopes.includes("messages:send") && firstScope.can_send === true;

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

  const channelRows = await tx
    .select({
      conversationId: channels.conversationId,
      slug: channels.slug,
      name: channels.name,
      purpose: channels.purpose,
      kind: conversations.kind,
      lastSequence: conversations.lastSequence,
    })
    .from(channels)
    .innerJoin(
      conversations,
      and(
        eq(conversations.workspaceId, channels.workspaceId),
        eq(conversations.id, channels.conversationId),
      ),
    )
    .where(eq(channels.workspaceId, principal.workspaceId))
    .orderBy(asc(channels.slug), asc(channels.conversationId));

  const parsedChannels: WorkspaceShellChannelRecord[] = [];
  for (const row of channelRows) {
    const parsedConv = parseConversationId(row.conversationId);
    if (!parsedConv.ok || !isShellChannelKind(row.kind)) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt channel conversation record",
        },
      };
    }
    parsedChannels.push({
      conversationId: parsedConv.value,
      slug: row.slug,
      name: row.name,
      purpose: row.purpose,
      kind: row.kind,
      lastSequence: row.lastSequence,
    });
  }

  let activeChannel: WorkspaceShellChannelRecord | null = null;
  if (query.channelSlug !== undefined) {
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
    activeChannel =
      parsedChannels.find((channel) => channel.slug === "general") ??
      parsedChannels[0] ??
      null;
  }

  const loadedMessages: WorkspaceShellMessageRecord[] = [];
  if (activeChannel !== null) {
    const rawMessages = await tx
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        senderParticipantId: messages.senderParticipantId,
        senderDisplayName: participants.displayName,
        sequence: messages.sequence,
        postedAt: messages.postedAt,
        blocks: messages.blocks,
      })
      .from(messages)
      .innerJoin(
        participants,
        and(
          eq(participants.workspaceId, messages.workspaceId),
          eq(participants.id, messages.senderParticipantId),
        ),
      )
      .where(
        and(
          eq(messages.workspaceId, principal.workspaceId),
          eq(messages.conversationId, activeChannel.conversationId),
        ),
      )
      .orderBy(desc(messages.sequence))
      .limit(query.messageLimit);

    for (const row of [...rawMessages].reverse()) {
      const parsedMsgId = parseMessageId(row.id);
      const parsedConvId = parseConversationId(row.conversationId);
      const parsedSenderId = parseParticipantId(row.senderParticipantId);
      const parsedBlocks = parseStoredBlocks(row.blocks);
      if (
        !parsedMsgId.ok ||
        !parsedConvId.ok ||
        !parsedSenderId.ok ||
        !parsedBlocks.ok
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt stored message record",
          },
        };
      }
      loadedMessages.push({
        id: parsedMsgId.value,
        conversationId: parsedConvId.value,
        senderParticipantId: parsedSenderId.value,
        senderDisplayName: row.senderDisplayName,
        sequence: row.sequence,
        postedAt: row.postedAt,
        blocks: parsedBlocks.value,
      });
    }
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
        canSend,
      },
      channels: parsedChannels,
      activeChannel,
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
