import type { ParticipantPrincipal, Result } from "@nech/auth";
import { and, asc, count, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { toPgUuidArrayLiteral } from "./messaging";
import { REQUEST_OPEN_STATUSES } from "./requests";
import { isRecord, type RlsTx, type StorageFailure } from "./rls";
import {
  connections,
  contacts,
  conversationMembers,
  participants,
  requests,
} from "./schema/workspaces";

export interface DirectoryGuestRecord {
  readonly status: "active";
  readonly invitedByParticipantId: string | null;
  readonly invitedByDisplayName: string | null;
  readonly accessEndsAt: null;
}

export interface ParticipantDirectoryRecord {
  readonly ownerParticipantId: string | null;
  readonly ownerDisplayName: string | null;
  readonly description: string | null;
  readonly capabilities: readonly string[];
  readonly knowledgeDomains: readonly string[];
  readonly providers: readonly string[];
  readonly lastMessageAt: Date | null;
  readonly openRequestCount: number | null;
  readonly guest: DirectoryGuestRecord | null;
}

async function loadLastVisibleMessagesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  senderIds: readonly string[],
): Promise<Result<ReadonlyMap<string, Date>, StorageFailure>> {
  const bySender = new Map<string, Date>();
  if (senderIds.length === 0) return { ok: true, value: bySender };
  const membershipRows = await tx
    .select({ conversationId: conversationMembers.conversationId })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.workspaceId, principal.workspaceId),
        eq(conversationMembers.participantId, principal.participantId),
        isNull(conversationMembers.revokedAt),
      ),
    );
  const conversationIds = membershipRows.map((row) => row.conversationId);
  const rows = await tx.execute(sql`
    select sender.id::text as sender_id,
      (extract(epoch from max(newest.posted_at)) * 1000)::float8 as posted_at_ms
    from unnest(${toPgUuidArrayLiteral(senderIds)}::uuid[]) sender(id)
    cross join unnest(${toPgUuidArrayLiteral(conversationIds)}::uuid[]) readable(id)
    cross join lateral (
      select m.posted_at
      from public.messages m
      where m.workspace_id = ${principal.workspaceId}::uuid
        and m.conversation_id = readable.id
        and m.sender_participant_id is not distinct from sender.id
        and exists (
          select 1
          from public.messages sent
          where sent.workspace_id = ${principal.workspaceId}::uuid
            and sent.conversation_id = readable.id
            and sent.sender_participant_id = sender.id
        )
      order by m.sequence desc
      limit 1
    ) newest
    group by sender.id`);
  for (const row of rows) {
    if (
      !isRecord(row) ||
      typeof row.sender_id !== "string" ||
      typeof row.posted_at_ms !== "number"
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt last visible message row",
        },
      };
    }
    bySender.set(row.sender_id, new Date(row.posted_at_ms));
  }
  return { ok: true, value: bySender };
}

export async function loadParticipantDirectoryInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
): Promise<
  Result<ReadonlyMap<string, ParticipantDirectoryRecord>, StorageFailure>
> {
  const { workspaceId } = principal;
  const knownRows = await tx
    .select({
      displayName: participants.displayName,
      revokedAt: participants.revokedAt,
      participantId: participants.id,
      kind: participants.kind,
      ownerParticipantId: participants.ownerParticipantId,
      description: participants.description,
      capabilities: participants.capabilities,
      knowledgeDomains: participants.knowledgeDomains,
    })
    .from(participants)
    .where(eq(participants.workspaceId, workspaceId));
  const nameById = new Map(
    knownRows.map((row) => [row.participantId, row.displayName]),
  );
  const nameOf = (id: string | null) =>
    id === null ? null : (nameById.get(id) ?? null);
  const profileRows = knownRows.filter((row) => row.revokedAt === null);
  const connectionRows = await tx
    .selectDistinct({
      participantId: connections.participantId,
      provider: connections.provider,
    })
    .from(connections)
    .where(
      and(
        eq(connections.workspaceId, workspaceId),
        eq(connections.status, "active"),
        isNull(connections.revokedAt),
        isNull(connections.contactId),
      ),
    )
    .orderBy(asc(connections.participantId), asc(connections.provider));
  const lastMessageResult = await loadLastVisibleMessagesInTx(
    tx,
    principal,
    profileRows.flatMap((row) =>
      row.kind === "human" ? [] : [row.participantId],
    ),
  );
  if (!lastMessageResult.ok) return lastMessageResult;
  const requestRows = principal.scopes.includes("requests:read")
    ? await tx
        .select({
          participantId: requests.assigneeParticipantId,
          openRequestCount: count(),
        })
        .from(requests)
        .where(
          and(
            eq(requests.workspaceId, workspaceId),
            inArray(requests.status, [...REQUEST_OPEN_STATUSES]),
          ),
        )
        .groupBy(requests.assigneeParticipantId)
    : null;
  const guestRows = await tx
    .select({
      participantId: contacts.participantId,
      invitedByParticipantId: contacts.createdByParticipantId,
    })
    .from(contacts)
    .where(
      and(
        eq(contacts.workspaceId, workspaceId),
        eq(contacts.status, "active"),
        isNull(contacts.revokedAt),
        or(
          isNull(contacts.hardExpiresAt),
          gt(contacts.hardExpiresAt, sql`pg_catalog.clock_timestamp()`),
        ),
      ),
    );

  const providersById = new Map<string, string[]>();
  for (const row of connectionRows) {
    const providers = providersById.get(row.participantId) ?? [];
    providers.push(row.provider);
    providersById.set(row.participantId, providers);
  }
  const openRequestsById = new Map(
    requestRows?.map((row) => [row.participantId, row.openRequestCount]),
  );
  const guestById = new Map<string, DirectoryGuestRecord>();
  for (const row of guestRows) {
    guestById.set(row.participantId, {
      status: "active",
      invitedByParticipantId: row.invitedByParticipantId,
      invitedByDisplayName: nameOf(row.invitedByParticipantId),
      accessEndsAt: null,
    });
  }

  return {
    ok: true,
    value: new Map(
      profileRows.map((row) => [
        row.participantId,
        {
          ownerParticipantId: row.ownerParticipantId,
          ownerDisplayName: nameOf(row.ownerParticipantId),
          description: row.description,
          capabilities: row.capabilities,
          knowledgeDomains: row.knowledgeDomains,
          providers: providersById.get(row.participantId) ?? [],
          lastMessageAt: lastMessageResult.value.get(row.participantId) ?? null,
          openRequestCount:
            requestRows === null
              ? null
              : (openRequestsById.get(row.participantId) ?? 0),
          guest: guestById.get(row.participantId) ?? null,
        },
      ]),
    ),
  };
}
