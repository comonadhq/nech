import { createHash, randomUUID } from "node:crypto";
import {
  parseConversationId,
  parseMessageId,
  parseOutboxId,
  type ConnectionId,
  type ConversationId,
  type IdempotencyKey,
  type MessageId,
  type OutboxId,
  type ParticipantPrincipal,
  type Result,
  type WorkerPrincipal,
} from "@nech/auth";
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  isRecord,
  parseOptionalDate,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import {
  conversationMembers,
  conversations,
  inboxItems,
  messages,
  outboxEvents,
  participants,
} from "./schema/workspaces";

export interface TextBlock {
  readonly type: "text";
  readonly text: string;
}

export interface WebhookEventToClaim {
  readonly provider: "chatgpt" | "grok";
  readonly connectionId: ConnectionId;
  readonly eventId: string;
}

export interface MessageToAppend {
  readonly conversationId: ConversationId;
  readonly idempotencyKey: IdempotencyKey;
  readonly blocks: readonly TextBlock[];
  readonly webhookEvent?: WebhookEventToClaim | undefined;
}

export interface PostedMessage {
  readonly id: MessageId;
  readonly conversationId: ConversationId;
  readonly sequence: bigint;
  readonly postedAt: Date;
  readonly outboxId: OutboxId | undefined;
  readonly inboxCount: number;
  readonly replayed: boolean;
}

export type AppendFailure =
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "ConversationUnavailable"; readonly reason: string }
  | { readonly _tag: "IdempotencyConflict"; readonly reason: string };

export interface PendingDeliveryRecord {
  readonly outboxId: OutboxId;
  readonly messageId: MessageId;
  readonly conversationId: ConversationId;
  readonly sequence: bigint;
  readonly status: string;
}

export type DeliveryLoadFailure =
  | StorageFailure
  | { readonly _tag: "OutboxUnavailable"; readonly reason: string };

export function hashMessagePayload(blocks: readonly TextBlock[]): string {
  const canonical = blocks.map((block) => ({
    type: block.type,
    text: block.text,
  }));
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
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

export async function appendMessageInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: MessageToAppend,
): Promise<Result<PostedMessage, AppendFailure | StorageFailure>> {
  if (!principal.scopes.includes("messages:send")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing messages:send scope" },
    };
  }

  const credentialId = credentialIdFor(principal);
  if (credentialId !== undefined) {
    const lockRows = await tx.execute(
      sql`select private.lock_active_credential(${principal.workspaceId}::uuid, ${credentialId}::uuid) as active`,
    );
    const firstLock = lockRows[0];
    if (!isRecord(firstLock) || firstLock.active !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "credential revoked or expired" },
      };
    }
  }

  if (principal.kind === "machine") {
    const connectionLock = await tx.execute(
      sql`select private.lock_active_connection(${principal.workspaceId}::uuid, ${principal.connectionId}::uuid) as active`,
    );
    const firstConnection = connectionLock[0];
    if (!isRecord(firstConnection) || firstConnection.active !== true) {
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
    const firstContact = contactLock[0];
    if (!isRecord(firstContact) || firstContact.active !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "external contact revoked" },
      };
    }
  }

  const participantLock = await tx.execute(
    sql`select private.lock_active_participant(${principal.workspaceId}::uuid, ${principal.participantId}::uuid) as active`,
  );
  const firstParticipant = participantLock[0];
  if (!isRecord(firstParticipant) || firstParticipant.active !== true) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "participant revoked" },
    };
  }

  const lockedConversation = await tx.execute(
    sql`select id, kind, archived_at, dm_pair_key
      from public.conversations
      where workspace_id = ${principal.workspaceId}::uuid
        and id = ${input.conversationId}::uuid
      for update`,
  );
  const lockedRow = lockedConversation[0];

  const memberLock = await tx.execute(
    sql`select private.lock_active_membership(${principal.workspaceId}::uuid, ${input.conversationId}::uuid, ${principal.participantId}::uuid) as active`,
  );
  const firstMember = memberLock[0];
  if (!isRecord(firstMember) || firstMember.active !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "participant is not an active conversation member",
      },
    };
  }

  if (!isRecord(lockedRow)) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "conversation not found",
      },
    };
  }
  if (lockedRow.archived_at !== null && lockedRow.archived_at !== undefined) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "conversation is archived",
      },
    };
  }
  if (lockedRow.kind === "dm") {
    if (typeof lockedRow.dm_pair_key !== "string") {
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "direct message pair is unavailable",
        },
      };
    }
    const pairParts = lockedRow.dm_pair_key.split(":");
    const peerId =
      pairParts[0] === principal.participantId ? pairParts[1] : pairParts[0];
    if (peerId === undefined || peerId === principal.participantId) {
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "direct message peer is unavailable",
        },
      };
    }
    const peerLock = await tx.execute(
      sql`select private.lock_target_participant(${principal.workspaceId}::uuid, ${peerId}::uuid) as active`,
    );
    const firstPeer = peerLock[0];
    if (!isRecord(firstPeer) || firstPeer.active !== true) {
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "direct message participant is revoked",
        },
      };
    }
    const openCheck = await tx.execute(
      sql`select private.is_conversation_open(${principal.workspaceId}::uuid, ${input.conversationId}::uuid) as open`,
    );
    const firstOpen = openCheck[0];
    if (!isRecord(firstOpen) || firstOpen.open !== true) {
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "direct message participant is revoked",
        },
      };
    }
  }

  if (input.webhookEvent !== undefined) {
    if (
      principal.kind !== "machine" ||
      principal.connectionId !== input.webhookEvent.connectionId
    ) {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "webhook event requires matching machine connection principal",
        },
      };
    }
    const claimRows = await tx.execute(
      sql`select private.claim_webhook_event(
        ${principal.workspaceId}::uuid,
        ${input.webhookEvent.connectionId}::uuid,
        ${input.webhookEvent.provider},
        ${input.webhookEvent.eventId},
        ${input.conversationId}::uuid
      ) as outcome`,
    );
    const firstClaim = claimRows[0];
    const outcome = isRecord(firstClaim) ? firstClaim.outcome : undefined;
    if (outcome === "duplicate") {
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason: "duplicate webhook event rejected",
        },
      };
    }
    if (outcome !== "claimed") {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "webhook event authorization failed",
        },
      };
    }
  }

  const payloadHash = hashMessagePayload(input.blocks);

  const existingRows = await tx.execute(
    sql`select
        id,
        conversation_id,
        sequence::text as sequence,
        payload_hash,
        posted_at
      from private.lookup_idempotent_message(
        ${principal.workspaceId}::uuid,
        ${input.conversationId}::uuid,
        ${input.idempotencyKey}
      )`,
  );

  const existing = existingRows[0];
  if (existing !== undefined) {
    if (input.webhookEvent !== undefined) {
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason: "duplicate webhook event rejected",
        },
      };
    }
    if (
      !isRecord(existing) ||
      typeof existing.id !== "string" ||
      typeof existing.conversation_id !== "string" ||
      typeof existing.sequence !== "string" ||
      typeof existing.payload_hash !== "string"
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt idempotent lookup row",
        },
      };
    }
    if (existing.payload_hash !== payloadHash) {
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason: "idempotency key reused with different payload",
        },
      };
    }
    const parsedId = parseMessageId(existing.id);
    const parsedConv = parseConversationId(existing.conversation_id);
    const parsedPostedAt = parseOptionalDate(existing.posted_at);
    if (
      !parsedId.ok ||
      !parsedConv.ok ||
      !parsedPostedAt.ok ||
      parsedPostedAt.value === null
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt stored message identifiers",
        },
      };
    }
    return {
      ok: true,
      value: {
        id: parsedId.value,
        conversationId: parsedConv.value,
        sequence: BigInt(existing.sequence),
        postedAt: parsedPostedAt.value,
        outboxId: undefined,
        inboxCount: 0,
        replayed: true,
      },
    };
  }

  const [updatedConversation] = await tx
    .update(conversations)
    .set({ lastSequence: sql`${conversations.lastSequence} + 1` })
    .where(
      and(
        eq(conversations.workspaceId, principal.workspaceId),
        eq(conversations.id, input.conversationId),
      ),
    )
    .returning({ lastSequence: conversations.lastSequence });

  if (updatedConversation === undefined) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "failed to allocate sequence",
      },
    };
  }

  const rawMessageId = randomUUID();
  const postedAt = new Date();
  await tx.insert(messages).values({
    id: rawMessageId,
    workspaceId: principal.workspaceId,
    conversationId: input.conversationId,
    senderParticipantId: principal.participantId,
    sequence: updatedConversation.lastSequence,
    idempotencyKey: input.idempotencyKey,
    payloadHash,
    blocks: [...input.blocks],
    postedAt,
  });

  const memberRows = await tx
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
        eq(conversationMembers.workspaceId, principal.workspaceId),
        eq(conversationMembers.conversationId, input.conversationId),
        isNull(conversationMembers.revokedAt),
        isNull(participants.revokedAt),
      ),
    );

  const recipients = memberRows.filter(
    (member) => member.participantId !== principal.participantId,
  );
  if (recipients.length > 0) {
    await tx.insert(inboxItems).values(
      recipients.map((recipient) => ({
        workspaceId: principal.workspaceId,
        conversationId: input.conversationId,
        messageId: rawMessageId,
        recipientParticipantId: recipient.participantId,
      })),
    );
  }

  const rawOutboxId = randomUUID();
  await tx.insert(outboxEvents).values({
    id: rawOutboxId,
    workspaceId: principal.workspaceId,
    conversationId: input.conversationId,
    messageId: rawMessageId,
    eventType: "message.appended",
    status: "pending",
  });

  const parsedId = parseMessageId(rawMessageId);
  const parsedOutbox = parseOutboxId(rawOutboxId);
  if (!parsedId.ok || !parsedOutbox.ok) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt inserted message identifiers",
      },
    };
  }

  return {
    ok: true,
    value: {
      id: parsedId.value,
      conversationId: input.conversationId,
      sequence: updatedConversation.lastSequence,
      postedAt,
      outboxId: parsedOutbox.value,
      inboxCount: recipients.length,
      replayed: false,
    },
  };
}

export async function appendMessage(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: MessageToAppend,
): Promise<Result<PostedMessage, AppendFailure | StorageFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    appendMessageInTx(tx, principal, input),
  );
}

export async function loadOutboxForWorker(
  rlsDb: RlsDb,
  principal: WorkerPrincipal,
): Promise<Result<PendingDeliveryRecord, DeliveryLoadFailure>> {
  return withRlsTransaction<PendingDeliveryRecord, DeliveryLoadFailure>(
    rlsDb,
    principal,
    async (tx) => {
      const outboxRows = await tx
        .select({
          id: outboxEvents.id,
          messageId: outboxEvents.messageId,
          conversationId: outboxEvents.conversationId,
          status: outboxEvents.status,
        })
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.workspaceId, principal.workspaceId),
            eq(outboxEvents.id, principal.outboxId),
          ),
        )
        .limit(1);

      const outboxRow = outboxRows[0];
      if (outboxRow === undefined) {
        return {
          ok: false,
          error: {
            _tag: "OutboxUnavailable",
            reason: "outbox row not visible",
          },
        };
      }

      const messageRows = await tx
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          sequence: messages.sequence,
        })
        .from(messages)
        .where(
          and(
            eq(messages.workspaceId, principal.workspaceId),
            eq(messages.id, outboxRow.messageId),
          ),
        )
        .limit(1);

      const messageRow = messageRows[0];
      if (messageRow === undefined) {
        return {
          ok: false,
          error: {
            _tag: "OutboxUnavailable",
            reason: "message row not visible",
          },
        };
      }

      const parsedOutbox = parseOutboxId(outboxRow.id);
      const parsedMessage = parseMessageId(messageRow.id);
      const parsedConversation = parseConversationId(messageRow.conversationId);
      if (!parsedOutbox.ok || !parsedMessage.ok || !parsedConversation.ok) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt worker outbox identifiers",
          },
        };
      }

      return {
        ok: true,
        value: {
          outboxId: parsedOutbox.value,
          messageId: parsedMessage.value,
          conversationId: parsedConversation.value,
          sequence: messageRow.sequence,
          status: outboxRow.status,
        },
      };
    },
  );
}
