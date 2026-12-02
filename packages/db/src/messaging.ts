import { createHash, randomUUID } from "node:crypto";
import {
  parseConversationId,
  parseMessageId,
  parseOutboxId,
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

export interface MessageToAppend {
  readonly conversationId: ConversationId;
  readonly idempotencyKey: IdempotencyKey;
  readonly blocks: readonly TextBlock[];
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

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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
      return principal.authentication.kind === "participant-token"
        ? principal.authentication.credentialId
        : undefined;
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

  const lockedConversation = await tx.execute(
    sql`select id
      from public.conversations
      where workspace_id = ${principal.workspaceId}::uuid
        and id = ${input.conversationId}::uuid
      for update`,
  );
  if (lockedConversation.length === 0) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "conversation not found",
      },
    };
  }

  const payloadHash = hashMessagePayload(input.blocks);

  const existingRows = await tx
    .select({
      id: messages.id,
      conversationId: messages.conversationId,
      sequence: messages.sequence,
      payloadHash: messages.payloadHash,
      postedAt: messages.postedAt,
    })
    .from(messages)
    .where(
      and(
        eq(messages.workspaceId, principal.workspaceId),
        eq(messages.conversationId, input.conversationId),
        eq(messages.senderParticipantId, principal.participantId),
        eq(messages.idempotencyKey, input.idempotencyKey),
      ),
    )
    .limit(1);

  const existing = existingRows[0];
  if (existing !== undefined) {
    if (existing.payloadHash !== payloadHash) {
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason: "idempotency key reused with different payload",
        },
      };
    }
    const parsedId = parseMessageId(existing.id);
    const parsedConv = parseConversationId(existing.conversationId);
    if (!parsedId.ok || !parsedConv.ok) {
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
        sequence: existing.sequence,
        postedAt: existing.postedAt,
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

  const [insertedMessage] = await tx
    .insert(messages)
    .values({
      workspaceId: principal.workspaceId,
      conversationId: input.conversationId,
      senderParticipantId: principal.participantId,
      sequence: updatedConversation.lastSequence,
      idempotencyKey: input.idempotencyKey,
      payloadHash,
      blocks: [...input.blocks],
    })
    .returning({
      id: messages.id,
      conversationId: messages.conversationId,
      sequence: messages.sequence,
      postedAt: messages.postedAt,
    });

  if (insertedMessage === undefined) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "message insert returned no row",
      },
    };
  }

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
        messageId: insertedMessage.id,
        recipientParticipantId: recipient.participantId,
      })),
    );
  }

  const rawOutboxId = randomUUID();
  await tx.insert(outboxEvents).values({
    id: rawOutboxId,
    workspaceId: principal.workspaceId,
    conversationId: input.conversationId,
    messageId: insertedMessage.id,
    eventType: "message.appended",
    status: "pending",
  });

  const parsedId = parseMessageId(insertedMessage.id);
  const parsedConv = parseConversationId(insertedMessage.conversationId);
  const parsedOutbox = parseOutboxId(rawOutboxId);
  if (!parsedId.ok || !parsedConv.ok || !parsedOutbox.ok) {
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
      conversationId: parsedConv.value,
      sequence: insertedMessage.sequence,
      postedAt: insertedMessage.postedAt,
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
