import {
  parseIdempotencyKey,
  parseParticipantId,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
  type OutboxId,
} from "@nech/auth";
import { describeOwnerChange, type OwnerChangePerson } from "@nech/contracts";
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
import { isRecord, type RlsTx } from "./rls";
import { participants } from "./schema/workspaces";

export interface OwnerMessageRecord {
  readonly recipientParticipantId: ParticipantId;
  readonly text: string;
  readonly sent: boolean;
  readonly outboxId: OutboxId | null;
}

export interface AdminUpdatedParticipantRecord extends ParticipantProfileRecord {
  readonly ownerChange?: { readonly messages: readonly OwnerMessageRecord[] };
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

async function lockAgentOwnerInTx(tx: RlsTx, agentId: ParticipantId) {
  const [row] = await tx.execute(
    sql`select owner_participant_id from private.lock_agent_access_in_tx(${agentId}::uuid)`,
  );
  if (!isRecord(row)) return null;
  if (typeof row.owner_participant_id !== "string") return { id: null };
  const owner = parseParticipantId(row.owner_participant_id);
  if (!owner.ok) throw new Error(owner.error);
  return { id: owner.value };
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

async function sendOwnerMessageInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  recipient: ParticipantId,
  text: string,
  key: string,
): Promise<Result<OutboxId | null, MessageFailure>> {
  const idempotencyKey = parseIdempotencyKey(key);
  if (!idempotencyKey.ok) {
    return {
      ok: false,
      error: { _tag: "StorageUnavailable", reason: idempotencyKey.error },
    };
  }
  try {
    return await tx.transaction(async (savepoint) => {
      const conversation = await createDirectMessageInTx(savepoint, principal, {
        participantIds: [recipient],
      });
      if (!conversation.ok) throw new MessageRefused(conversation.error);
      const posted = await appendMessageInTx(savepoint, principal, {
        conversationId: conversation.value.conversationId,
        idempotencyKey: idempotencyKey.value,
        blocks: [{ type: "text", text }],
      });
      if (!posted.ok) throw new MessageRefused(posted.error);
      return { ok: true, value: posted.value.outboxId ?? null };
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
  try {
    await applyParticipantTxTimeouts(tx);
    const before = await lockAgentOwnerInTx(tx, input.participantId);
    const updated = await adminUpdateParticipantProfileInTx(
      tx,
      principal,
      input,
    );
    if (!updated.ok) return updated;
    const profile = updated.value;
    if (before === null || before.id === profile.ownerParticipantId) {
      return updated;
    }
    const person = await readPeopleInTx(tx, principal, [
      principal.participantId,
      before.id,
      profile.ownerParticipantId,
    ]);
    const changedBy = person(principal.participantId);
    if (changedBy === null) throw new Error("the caller is not readable");

    const messages: OwnerMessageRecord[] = [];
    for (const message of describeOwnerChange({
      agentName: profile.displayName,
      changedBy,
      previousOwner: person(before.id),
      nextOwner: person(profile.ownerParticipantId),
    })) {
      const sent = await sendOwnerMessageInTx(
        tx,
        principal,
        message.recipientParticipantId,
        message.text,
        `owner-change:${profile.participantId}:${profile.profileRevision}:${message.recipientParticipantId}`,
      );
      if (!sent.ok) {
        if (sent.error._tag === "StorageUnavailable") {
          return { ok: false, error: sent.error };
        }
        await tx.execute(
          sql`select private.record_owner_message_not_sent_in_tx(${profile.participantId}::uuid, ${message.recipientParticipantId}::uuid, ${sent.error._tag}::text)`,
        );
      }
      messages.push({
        ...message,
        sent: sent.ok,
        outboxId: sent.ok ? sent.value : null,
      });
    }
    return { ok: true, value: { ...profile, ownerChange: { messages } } };
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}
