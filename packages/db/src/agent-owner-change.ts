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
  constructor(readonly failure: MessageFailure) {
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

async function attemptInTx<T>(
  tx: RlsTx,
  run: (savepoint: RlsTx) => Promise<Result<T, MessageFailure>>,
): Promise<Result<T, MessageFailure>> {
  try {
    return await tx.transaction(async (savepoint) => {
      const result = await run(savepoint);
      if (!result.ok) throw new MessageRefused(result.error);
      return result;
    });
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof MessageRefused
          ? error.failure
          : mapPgErrorToStorageFailure(error),
    };
  }
}

function openDirectMessageInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  recipient: ParticipantId,
): Promise<Result<ConversationId, MessageFailure>> {
  return attemptInTx(tx, async (savepoint) => {
    const opened = await createDirectMessageInTx(savepoint, principal, {
      participantIds: [recipient],
    });
    if (!opened.ok) return opened;
    const { conversationId } = opened.value;
    await savepoint.execute(
      sql`select private.lock_own_direct_message_in_tx(${conversationId}::uuid)`,
    );
    return { ok: true, value: conversationId };
  });
}

async function sendOwnerMessagesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  agentId: ParticipantId,
  revision: number,
  messages: readonly OwnerChangeMessage<ParticipantId>[],
): Promise<Result<readonly OwnerMessageRecord[], StorageFailure>> {
  const opened = new Map<
    ParticipantId,
    Result<ConversationId, MessageFailure>
  >();
  for (const recipient of messages
    .map(({ recipientParticipantId }) => recipientParticipantId)
    .sort()) {
    opened.set(
      recipient,
      await openDirectMessageInTx(tx, principal, recipient),
    );
  }

  const records: OwnerMessageRecord[] = [];
  for (const { recipientParticipantId, text } of messages) {
    const key = parseIdempotencyKey(
      `owner-change:${agentId}:${revision}:${recipientParticipantId}`,
    );
    if (!key.ok) throw new Error(key.error);
    const conversation = opened.get(recipientParticipantId);
    if (conversation === undefined) throw new Error("conversation not opened");
    const sent = conversation.ok
      ? await attemptInTx(tx, (savepoint) =>
          appendMessageInTx(savepoint, principal, {
            conversationId: conversation.value,
            idempotencyKey: key.value,
            blocks: [{ type: "text", text }],
          }),
        )
      : conversation;
    if (sent.ok) {
      records.push({
        recipientParticipantId,
        text,
        sent: true,
        outboxId: sent.value.outboxId ?? null,
      });
      continue;
    }
    if (sent.error._tag === "StorageUnavailable") {
      return { ok: false, error: sent.error };
    }
    await tx.execute(
      sql`select private.record_owner_message_not_sent_in_tx(${agentId}::uuid, ${recipientParticipantId}::uuid, ${sent.error._tag}::text)`,
    );
    records.push({ recipientParticipantId, text, sent: false, outboxId: null });
  }
  return { ok: true, value: records };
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
