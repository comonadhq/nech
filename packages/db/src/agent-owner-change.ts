import {
  parseIdempotencyKey,
  parseParticipantId,
  type ConversationId,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
  type OutboxId,
} from "@nech/auth";
import {
  describeOwnerChange,
  type OwnerChangeMessage,
  type OwnerChangePerson,
} from "@nech/contracts";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { DbFailure } from "./billing";
import { createDirectMessageInTx } from "./conversations";
import { appendMessageInTx } from "./messaging";
import {
  adminUpdateParticipantProfileInTx,
  applyParticipantTxTimeouts,
  mapPgErrorToStorageFailure,
  type AdminUpdateParticipantProfileInputRecord,
  type ParticipantMutationFailure,
  type ParticipantProfileRecord,
} from "./participants";
import { isRecord, type RlsTx, type StorageFailure } from "./rls";
import { participants } from "./schema/workspaces";

export interface OwnerMessageRecord {
  readonly recipientParticipantId: ParticipantId;
  readonly text: string;
  readonly sent: boolean;
  readonly outboxId: OutboxId | null;
}

export interface AdminUpdatedParticipantRecord extends ParticipantProfileRecord {
  readonly ownerChange?: {
    readonly effect: string;
    readonly messages: readonly OwnerMessageRecord[];
  };
}

type MessageFailure = Extract<
  | Awaited<ReturnType<typeof createDirectMessageInTx>>
  | Awaited<ReturnType<typeof appendMessageInTx>>,
  { readonly ok: false }
>["error"];

class MessageRefused extends Error {
  constructor(
    readonly recipientId: ParticipantId,
    readonly failure: MessageFailure,
  ) {
    super(failure._tag);
  }
}

async function lockAgentInTx(tx: RlsTx, agentId: ParticipantId) {
  const [row] = await tx.execute(
    sql`select display_name, owner_participant_id, profile_revision from private.lock_agent_access_in_tx(${agentId}::uuid)`,
  );
  if (!isRecord(row)) return null;
  const { display_name: name, profile_revision: revision } = row;
  if (typeof name !== "string" || typeof revision !== "number") {
    throw new Error("corrupt lock_agent_access_in_tx response");
  }
  if (typeof row.owner_participant_id !== "string") {
    return { name, revision, ownerId: null };
  }
  const owner = parseParticipantId(row.owner_participant_id);
  if (!owner.ok) throw new Error(owner.error);
  return { name, revision, ownerId: owner.value };
}

async function readPeopleInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  ids: readonly (ParticipantId | null)[],
) {
  const rows = await tx
    .select({ id: participants.id, displayName: participants.displayName })
    .from(participants)
    .where(
      and(
        eq(participants.workspaceId, principal.workspaceId),
        inArray(
          participants.id,
          ids.filter((id) => id !== null),
        ),
      ),
    );
  return (
    id: ParticipantId | null,
  ): OwnerChangePerson<ParticipantId> | null => {
    const row = rows.find((candidate) => candidate.id === id);
    return id === null || row === undefined
      ? null
      : { participantId: id, displayName: row.displayName };
  };
}

function refused(
  recipientId: ParticipantId,
  failure: MessageFailure,
): MessageRefused {
  return new MessageRefused(recipientId, failure);
}

async function sendTogetherInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  key: string,
  messages: readonly OwnerChangeMessage<ParticipantId>[],
): Promise<ReadonlyMap<ParticipantId, OutboxId | null>> {
  const conversations = new Map<ParticipantId, ConversationId>();
  for (const recipient of messages
    .map(({ recipientParticipantId }) => recipientParticipantId)
    .sort()) {
    const opened = await createDirectMessageInTx(tx, principal, {
      participantIds: [recipient],
    });
    if (!opened.ok) throw refused(recipient, opened.error);
    conversations.set(recipient, opened.value.conversationId);
  }
  await tx.execute(
    sql`select private.lock_own_direct_messages_in_tx(${`{${[...conversations.values()].join(",")}}`}::uuid[])`,
  );

  const outboxIds = new Map<ParticipantId, OutboxId | null>();
  for (const { recipientParticipantId: recipient, text } of messages) {
    const conversationId = conversations.get(recipient);
    const idempotencyKey = parseIdempotencyKey(`${key}:${recipient}`);
    if (conversationId === undefined || !idempotencyKey.ok) {
      throw new Error("owner message has no conversation or key");
    }
    const posted = await appendMessageInTx(tx, principal, {
      conversationId,
      idempotencyKey: idempotencyKey.value,
      blocks: [{ type: "text", text }],
    }).catch((error: unknown) => {
      const failure = mapPgErrorToStorageFailure(error);
      if (failure._tag === "StorageUnavailable") throw error;
      throw refused(recipient, failure);
    });
    if (!posted.ok) throw refused(recipient, posted.error);
    outboxIds.set(recipient, posted.value.outboxId ?? null);
  }
  return outboxIds;
}

async function sendOwnerMessagesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  agentId: ParticipantId,
  revision: number,
  messages: readonly OwnerChangeMessage<ParticipantId>[],
): Promise<Result<readonly OwnerMessageRecord[], StorageFailure>> {
  const refusals = new Map<ParticipantId, MessageFailure>();
  for (;;) {
    const permitted = messages.filter(
      ({ recipientParticipantId }) => !refusals.has(recipientParticipantId),
    );
    try {
      const outboxIds =
        permitted.length === 0
          ? new Map<ParticipantId, OutboxId | null>()
          : await tx.transaction((savepoint) =>
              sendTogetherInTx(
                savepoint,
                principal,
                `owner-change:${agentId}:${revision}`,
                permitted,
              ),
            );
      for (const [recipientId, failure] of refusals) {
        await tx.execute(
          sql`select private.record_owner_message_not_sent_in_tx(${agentId}::uuid, ${recipientId}::uuid, ${failure._tag}::text)`,
        );
      }
      return {
        ok: true,
        value: messages.map((message) => ({
          ...message,
          sent: outboxIds.has(message.recipientParticipantId),
          outboxId: outboxIds.get(message.recipientParticipantId) ?? null,
        })),
      };
    } catch (error) {
      if (!(error instanceof MessageRefused)) {
        return { ok: false, error: mapPgErrorToStorageFailure(error) };
      }
      if (error.failure._tag === "StorageUnavailable") {
        return { ok: false, error: error.failure };
      }
      refusals.set(error.recipientId, error.failure);
    }
  }
}

export async function adminUpdateParticipantInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: AdminUpdateParticipantProfileInputRecord,
): Promise<
  Result<AdminUpdatedParticipantRecord, ParticipantMutationFailure | DbFailure>
> {
  if (principal.kind !== "human" || input.setOwnerParticipantId !== true) {
    return adminUpdateParticipantProfileInTx(tx, principal, input);
  }
  const nextOwnerId = input.ownerParticipantId ?? null;
  try {
    await applyParticipantTxTimeouts(tx);
    const agent = await lockAgentInTx(tx, input.participantId);
    if (agent === null || agent.ownerId === nextOwnerId) {
      return adminUpdateParticipantProfileInTx(tx, principal, input);
    }
    const person = await readPeopleInTx(tx, principal, [
      principal.participantId,
      agent.ownerId,
      nextOwnerId,
    ]);
    const changedBy = person(principal.participantId);
    const nextOwner = person(nextOwnerId);
    if (changedBy === null || (nextOwnerId !== null && nextOwner === null)) {
      return adminUpdateParticipantProfileInTx(tx, principal, input);
    }
    const { effect, messages } = describeOwnerChange({
      agentName: agent.name,
      changedBy,
      previousOwner: person(agent.ownerId),
      nextOwner,
    });
    const sent = await sendOwnerMessagesInTx(
      tx,
      principal,
      input.participantId,
      agent.revision,
      messages,
    );
    if (!sent.ok) return sent;
    const updated = await adminUpdateParticipantProfileInTx(
      tx,
      principal,
      input,
    );
    return updated.ok
      ? {
          ok: true,
          value: {
            ...updated.value,
            ownerChange: { effect, messages: sent.value },
          },
        }
      : updated;
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}
