import { mapQuotaError, type DbFailure } from "./billing";
import {
  parseParticipantId,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  isRecord,
  readPgErrorCode,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import { connections, participants } from "./schema/workspaces";

export const DEFAULT_PARTICIPANT_DISCOVERY_LIMIT = 50;
export const MAX_PARTICIPANT_DISCOVERY_LIMIT = 50;

export type ParticipantKindRecord =
  "human" | "agent" | "service" | "external_contact";

export type DiscoveryParticipantKindRecord = "human" | "agent" | "service";

export type ParticipantRoleRecord = "owner" | "admin" | "member" | "contact";

export interface HandleListCursorRecord {
  readonly handle: string;
  readonly id: ParticipantId;
}

export interface ParticipantProfileRecord {
  readonly participantId: ParticipantId;
  readonly handle: string;
  readonly displayName: string;
  readonly kind: ParticipantKindRecord;
  readonly role: ParticipantRoleRecord;
  readonly ownerParticipantId: ParticipantId | null;
  readonly description: string | null;
  readonly capabilities: readonly string[];
  readonly knowledgeDomains: readonly string[];
  readonly profileRevision: number;
  readonly active: boolean;
  readonly primaryProvider?: string | null | undefined;
}

export interface KnowledgeSourceProfileRecord extends ParticipantProfileRecord {
  readonly matchedDomains: readonly string[];
}

export interface FindAgentsQueryRecord {
  readonly capabilities: readonly string[];
  readonly query: string | null;
  readonly kinds: readonly DiscoveryParticipantKindRecord[];
  readonly limit: number;
  readonly cursor?: HandleListCursorRecord | undefined;
}

export interface FindAgentsResultRecord {
  readonly agents: readonly ParticipantProfileRecord[];
  readonly hasMore: boolean;
  readonly nextCursor: HandleListCursorRecord | null;
}

export interface FindKnowledgeSourcesQueryRecord {
  readonly domains: readonly string[];
  readonly kinds: readonly DiscoveryParticipantKindRecord[];
  readonly limit: number;
  readonly cursor?: HandleListCursorRecord | undefined;
}

export interface FindKnowledgeSourcesResultRecord {
  readonly sources: readonly KnowledgeSourceProfileRecord[];
  readonly hasMore: boolean;
  readonly nextCursor: HandleListCursorRecord | null;
}

export interface ProfilePatchInputRecord {
  readonly setHandle: boolean;
  readonly handle: string | null;
  readonly setDescription: boolean;
  readonly description: string | null;
  readonly setCapabilities: boolean;
  readonly capabilities: readonly string[] | null;
  readonly setKnowledgeDomains: boolean;
  readonly knowledgeDomains: readonly string[] | null;
  readonly expectedRevision: number | null;
}

export interface AdminUpdateParticipantProfileInputRecord extends ProfilePatchInputRecord {
  readonly participantId: ParticipantId;
  readonly setOwnerParticipantId?: boolean | undefined;
  readonly ownerParticipantId?: ParticipantId | null | undefined;
}

export type ParticipantQueryFailure =
  | { readonly _tag: "Unauthenticated"; readonly reason: string }
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "ParticipantUnavailable"; readonly reason: string };

function inactiveSelfFailure(
  principal: ParticipantPrincipal,
): ParticipantQueryFailure {
  if (principal.kind === "human") {
    return { _tag: "Forbidden", reason: "principal is not active" };
  }
  return { _tag: "Unauthenticated", reason: "credential is not active" };
}

export type ParticipantMutationFailure =
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "ParticipantUnavailable"; readonly reason: string }
  | { readonly _tag: "HandleTaken"; readonly reason: string }
  | { readonly _tag: "Conflict"; readonly reason: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function mapPgErrorToStorageFailure(error: unknown): StorageFailure {
  const quota = mapQuotaError(error);
  if (quota) return quota;
  const code = readPgErrorCode(error);
  if (code === "55P03") {
    return {
      _tag: "StorageUnavailable",
      reason: "participant lock timeout exceeded",
    };
  }
  if (code === "57014") {
    return {
      _tag: "StorageUnavailable",
      reason: "participant statement timeout exceeded",
    };
  }
  return { _tag: "StorageUnavailable", reason: errorMessage(error) };
}

function storageFailure(reason: string): {
  readonly ok: false;
  readonly error: StorageFailure;
} {
  return { ok: false, error: { _tag: "StorageUnavailable", reason } };
}

export async function applyParticipantTxTimeouts(tx: RlsTx): Promise<void> {
  await tx.execute(sql`set local lock_timeout = '2s'`);
  await tx.execute(sql`set local statement_timeout = '5s'`);
}

function isParticipantKind(value: unknown): value is ParticipantKindRecord {
  return (
    value === "human" ||
    value === "agent" ||
    value === "service" ||
    value === "external_contact"
  );
}

function isParticipantRole(value: unknown): value is ParticipantRoleRecord {
  return (
    value === "owner" ||
    value === "admin" ||
    value === "member" ||
    value === "contact"
  );
}

function parseNonNegativeInt(value: unknown): Result<number, string> {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return { ok: true, value };
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number.parseInt(value, 10);
    if (Number.isSafeInteger(parsed) && parsed >= 0) {
      return { ok: true, value: parsed };
    }
  }
  return { ok: false, error: "invalid non-negative integer" };
}

function parsePgTextArray(value: unknown): Result<readonly string[], string> {
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (const item of value) {
      if (typeof item !== "string") {
        return { ok: false, error: "non-string element in text array" };
      }
      items.push(item);
    }
    return { ok: true, value: items };
  }
  if (
    typeof value === "string" &&
    value.startsWith("{") &&
    value.endsWith("}")
  ) {
    const inner = value.slice(1, -1);
    if (inner.length === 0) return { ok: true, value: [] };
    const items: string[] = [];
    let current = "";
    let inQuotes = false;
    let escaped = false;
    for (let idx = 0; idx < inner.length; idx += 1) {
      const ch = inner[idx];
      if (ch === undefined) break;
      if (escaped) {
        current += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inQuotes = !inQuotes;
        continue;
      }
      if (ch === "," && !inQuotes) {
        items.push(current);
        current = "";
        continue;
      }
      current += ch;
    }
    items.push(current);
    return { ok: true, value: items };
  }
  return { ok: false, error: "invalid text array value" };
}

function toPgTextArrayLiteral(tags: readonly string[]): string {
  return `{${tags.map((item) => `"${item.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",")}}`;
}

function escapeIlikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function parseParticipantProfileFromRow(row: {
  readonly id: unknown;
  readonly handle: unknown;
  readonly displayName: unknown;
  readonly kind: unknown;
  readonly role: unknown;
  readonly ownerParticipantId: unknown;
  readonly description: unknown;
  readonly capabilities: unknown;
  readonly knowledgeDomains: unknown;
  readonly profileRevision: unknown;
  readonly active: unknown;
}): Result<ParticipantProfileRecord, string> {
  if (typeof row.id !== "string") {
    return { ok: false, error: "missing participant id" };
  }
  const participantId = parseParticipantId(row.id);
  const capabilities = parsePgTextArray(row.capabilities);
  const knowledgeDomains = parsePgTextArray(row.knowledgeDomains);
  const profileRevision = parseNonNegativeInt(row.profileRevision);
  let ownerParticipantId: ParticipantId | null = null;
  if (row.ownerParticipantId !== null && row.ownerParticipantId !== undefined) {
    if (typeof row.ownerParticipantId !== "string") {
      return { ok: false, error: "invalid owner participant id" };
    }
    const parsedOwner = parseParticipantId(row.ownerParticipantId);
    if (!parsedOwner.ok) {
      return { ok: false, error: "corrupt owner participant id" };
    }
    ownerParticipantId = parsedOwner.value;
  }
  if (
    !participantId.ok ||
    typeof row.handle !== "string" ||
    typeof row.displayName !== "string" ||
    !isParticipantKind(row.kind) ||
    !isParticipantRole(row.role) ||
    (row.description !== null && typeof row.description !== "string") ||
    !capabilities.ok ||
    !knowledgeDomains.ok ||
    !profileRevision.ok ||
    typeof row.active !== "boolean"
  ) {
    return { ok: false, error: "corrupt participant profile row" };
  }
  return {
    ok: true,
    value: {
      participantId: participantId.value,
      handle: row.handle,
      displayName: row.displayName,
      kind: row.kind,
      role: row.role,
      ownerParticipantId,
      description: row.description,
      capabilities: capabilities.value,
      knowledgeDomains: knowledgeDomains.value,
      profileRevision: profileRevision.value,
      active: row.active,
    },
  };
}

async function checkKnowledgeReadAccessInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
): Promise<Result<true, ParticipantQueryFailure | StorageFailure>> {
  if (!principal.scopes.includes("knowledge:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing knowledge:read scope" },
    };
  }
  try {
    await applyParticipantTxTimeouts(tx);
    const rows = await tx.execute(
      sql`select
        private.is_active_principal() as active,
        private.has_scope('knowledge:read') as can_read`,
    );
    const first = rows[0];
    if (!isRecord(first)) {
      return storageFailure("corrupt knowledge read access check");
    }
    if (first.active !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "principal is not active" },
      };
    }
    if (first.can_read !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing knowledge:read scope" },
      };
    }
    return { ok: true, value: true };
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}

export async function selectProfileRowInTx(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  participantId: ParticipantId,
  visibility?: SQL,
): Promise<Result<ParticipantProfileRecord | null, StorageFailure>> {
  try {
    const rows = await tx
      .select({
        id: participants.id,
        handle: participants.handle,
        displayName: participants.displayName,
        kind: participants.kind,
        role: participants.role,
        ownerParticipantId: participants.ownerParticipantId,
        description: participants.description,
        capabilities: participants.capabilities,
        knowledgeDomains: participants.knowledgeDomains,
        profileRevision: participants.profileRevision,
        revokedAt: participants.revokedAt,
      })
      .from(participants)
      .where(
        and(
          eq(participants.workspaceId, workspaceId),
          eq(participants.id, participantId),
          ...(visibility !== undefined ? [visibility] : []),
        ),
      )
      .limit(1);

    const row = rows[0];
    if (row === undefined) {
      return { ok: true, value: null };
    }
    const parsed = parseParticipantProfileFromRow({
      ...row,
      active: row.revokedAt === null,
    });
    if (!parsed.ok) {
      return storageFailure(parsed.error);
    }
    return { ok: true, value: parsed.value };
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}

export async function loadPrimaryProvidersByParticipantIdsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  participantIds: readonly string[],
): Promise<Result<ReadonlyMap<string, string>, StorageFailure>> {
  const byParticipantId = new Map<string, string>();
  if (principal.kind === "external-contact" || participantIds.length === 0) {
    return { ok: true, value: byParticipantId };
  }
  const uniqueIds = [...new Set(participantIds)];
  try {
    const rows = await tx
      .selectDistinctOn([connections.participantId], {
        participantId: connections.participantId,
        provider: connections.provider,
      })
      .from(connections)
      .where(
        and(
          eq(connections.workspaceId, principal.workspaceId),
          inArray(connections.participantId, uniqueIds),
          eq(connections.status, "active"),
          isNull(connections.revokedAt),
        ),
      )
      .orderBy(
        asc(connections.participantId),
        desc(connections.createdAt),
        desc(connections.id),
      );

    for (const row of rows) {
      if (row.provider !== null) {
        byParticipantId.set(row.participantId, row.provider);
      }
    }
    return { ok: true, value: byParticipantId };
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}

function attachPrimaryProviderToProfile(
  principal: ParticipantPrincipal,
  profile: ParticipantProfileRecord,
  providersByParticipantId: ReadonlyMap<string, string>,
): ParticipantProfileRecord {
  const isAgentOrService =
    profile.kind === "agent" || profile.kind === "service";
  const primaryProvider =
    principal.kind !== "external-contact" && isAgentOrService
      ? (providersByParticipantId.get(profile.participantId) ?? null)
      : null;
  return {
    ...profile,
    primaryProvider,
  };
}

export async function getParticipantInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  participantId: ParticipantId,
): Promise<
  Result<ParticipantProfileRecord, ParticipantQueryFailure | StorageFailure>
> {
  const access = await checkKnowledgeReadAccessInTx(tx, principal);
  if (!access.ok) return access;

  const selected = await selectProfileRowInTx(
    tx,
    principal.workspaceId,
    participantId,
    principal.kind === "external-contact"
      ? sql`(
        ${participants.id} = ${principal.participantId}::uuid
        or exists (
          select 1
            from public.conversation_members cm1
            join public.conversation_members cm2
              on cm2.workspace_id = cm1.workspace_id
             and cm2.conversation_id = cm1.conversation_id
           where cm1.workspace_id = ${principal.workspaceId}::uuid
             and cm1.participant_id = ${principal.participantId}::uuid
             and cm1.revoked_at is null
             and cm2.participant_id = ${participants.id}
             and cm2.revoked_at is null
        )
      )`
      : undefined,
  );
  if (!selected.ok) return selected;
  if (selected.value === null) {
    return {
      ok: false,
      error: {
        _tag: "ParticipantUnavailable",
        reason: "participant not found or not accessible",
      },
    };
  }
  const providerIds =
    selected.value.kind === "agent" || selected.value.kind === "service"
      ? [selected.value.participantId]
      : [];
  const providersResult = await loadPrimaryProvidersByParticipantIdsInTx(
    tx,
    principal,
    providerIds,
  );
  if (!providersResult.ok) return providersResult;
  return {
    ok: true,
    value: attachPrimaryProviderToProfile(
      principal,
      selected.value,
      providersResult.value,
    ),
  };
}

export async function getSelfProfileInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
): Promise<
  Result<ParticipantProfileRecord, ParticipantQueryFailure | StorageFailure>
> {
  try {
    await applyParticipantTxTimeouts(tx);
    const rows = await tx.execute(
      sql`select private.is_active_principal() as active`,
    );
    const first = rows[0];
    if (!isRecord(first)) {
      return storageFailure("corrupt active principal check");
    }
    if (first.active !== true) {
      return {
        ok: false,
        error: inactiveSelfFailure(principal),
      };
    }
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const selected = await selectProfileRowInTx(
    tx,
    principal.workspaceId,
    principal.participantId,
  );
  if (!selected.ok) return selected;
  if (selected.value === null || !selected.value.active) {
    return {
      ok: false,
      error: inactiveSelfFailure(principal),
    };
  }
  const providerIds =
    selected.value.kind === "agent" || selected.value.kind === "service"
      ? [selected.value.participantId]
      : [];
  const providersResult = await loadPrimaryProvidersByParticipantIdsInTx(
    tx,
    principal,
    providerIds,
  );
  if (!providersResult.ok) return providersResult;
  return {
    ok: true,
    value: attachPrimaryProviderToProfile(
      principal,
      selected.value,
      providersResult.value,
    ),
  };
}

export async function getSelfProfile(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
): Promise<
  Result<ParticipantProfileRecord, ParticipantQueryFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    getSelfProfileInTx(tx, principal),
  );
}

export async function getParticipant(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  participantId: ParticipantId,
): Promise<
  Result<ParticipantProfileRecord, ParticipantQueryFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    getParticipantInTx(tx, principal, participantId),
  );
}

export async function findAgentsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: FindAgentsQueryRecord,
): Promise<
  Result<FindAgentsResultRecord, ParticipantQueryFailure | StorageFailure>
> {
  if (principal.kind === "external-contact") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "external contacts cannot search the workspace directory",
      },
    };
  }
  const access = await checkKnowledgeReadAccessInTx(tx, principal);
  if (!access.ok) return access;

  if (
    !Number.isSafeInteger(query.limit) ||
    query.limit < 1 ||
    query.limit > MAX_PARTICIPANT_DISCOVERY_LIMIT
  ) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: `limit must be between 1 and ${MAX_PARTICIPANT_DISCOVERY_LIMIT}`,
      },
    };
  }

  const conditions: SQL[] = [
    eq(participants.workspaceId, principal.workspaceId),
    isNull(participants.revokedAt),
    inArray(participants.kind, [...query.kinds]),
  ];

  if (query.capabilities.length > 0) {
    const capsLiteral = toPgTextArrayLiteral(query.capabilities);
    conditions.push(
      sql`${participants.capabilities} @> ${capsLiteral}::text[]`,
    );
  }

  if (query.query !== null) {
    const pattern = `%${escapeIlikePattern(query.query)}%`;
    conditions.push(
      sql`(
        ${participants.handle} ilike ${pattern} escape '\\'
        or ${participants.displayName} ilike ${pattern} escape '\\'
        or coalesce(${participants.description}, '') ilike ${pattern} escape '\\'
      )`,
    );
  }

  if (query.cursor !== undefined) {
    conditions.push(
      sql`(${participants.handle}, ${participants.id}) > (${query.cursor.handle}::text, ${query.cursor.id}::uuid)`,
    );
  }

  try {
    const rows = await tx
      .select({
        id: participants.id,
        handle: participants.handle,
        displayName: participants.displayName,
        kind: participants.kind,
        role: participants.role,
        ownerParticipantId: participants.ownerParticipantId,
        description: participants.description,
        capabilities: participants.capabilities,
        knowledgeDomains: participants.knowledgeDomains,
        profileRevision: participants.profileRevision,
        revokedAt: participants.revokedAt,
      })
      .from(participants)
      .where(and(...conditions))
      .orderBy(asc(participants.handle), asc(participants.id))
      .limit(query.limit + 1);

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const parsedAgents: ParticipantProfileRecord[] = [];
    for (const row of pageRows) {
      const parsed = parseParticipantProfileFromRow({
        ...row,
        active: row.revokedAt === null,
      });
      if (!parsed.ok) return storageFailure(parsed.error);
      parsedAgents.push(parsed.value);
    }

    const providersResult = await loadPrimaryProvidersByParticipantIdsInTx(
      tx,
      principal,
      parsedAgents
        .filter((agent) => agent.kind === "agent" || agent.kind === "service")
        .map((agent) => agent.participantId),
    );
    if (!providersResult.ok) return providersResult;
    const agents = parsedAgents.map((agent) =>
      attachPrimaryProviderToProfile(principal, agent, providersResult.value),
    );

    const last = agents[agents.length - 1];
    const nextCursor: HandleListCursorRecord | null =
      hasMore && last !== undefined
        ? { handle: last.handle, id: last.participantId }
        : null;

    return {
      ok: true,
      value: {
        agents: Object.freeze(agents),
        hasMore,
        nextCursor,
      },
    };
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}

export async function findAgents(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: FindAgentsQueryRecord,
): Promise<
  Result<FindAgentsResultRecord, ParticipantQueryFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    findAgentsInTx(tx, principal, query),
  );
}

export async function findKnowledgeSourcesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: FindKnowledgeSourcesQueryRecord,
): Promise<
  Result<
    FindKnowledgeSourcesResultRecord,
    ParticipantQueryFailure | StorageFailure
  >
> {
  if (principal.kind === "external-contact") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "external contacts cannot search workspace knowledge sources",
      },
    };
  }
  const access = await checkKnowledgeReadAccessInTx(tx, principal);
  if (!access.ok) return access;

  if (query.domains.length === 0) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: "domains must contain at least one tag",
      },
    };
  }
  if (
    !Number.isSafeInteger(query.limit) ||
    query.limit < 1 ||
    query.limit > MAX_PARTICIPANT_DISCOVERY_LIMIT
  ) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: `limit must be between 1 and ${MAX_PARTICIPANT_DISCOVERY_LIMIT}`,
      },
    };
  }

  const domainsLiteral = toPgTextArrayLiteral(query.domains);
  const conditions: SQL[] = [
    eq(participants.workspaceId, principal.workspaceId),
    isNull(participants.revokedAt),
    inArray(participants.kind, [...query.kinds]),
    sql`${participants.knowledgeDomains} && ${domainsLiteral}::text[]`,
  ];

  if (query.cursor !== undefined) {
    conditions.push(
      sql`(${participants.handle}, ${participants.id}) > (${query.cursor.handle}::text, ${query.cursor.id}::uuid)`,
    );
  }

  const domainFilterSet = new Set(query.domains);

  try {
    const rows = await tx
      .select({
        id: participants.id,
        handle: participants.handle,
        displayName: participants.displayName,
        kind: participants.kind,
        role: participants.role,
        ownerParticipantId: participants.ownerParticipantId,
        description: participants.description,
        capabilities: participants.capabilities,
        knowledgeDomains: participants.knowledgeDomains,
        profileRevision: participants.profileRevision,
        revokedAt: participants.revokedAt,
      })
      .from(participants)
      .where(and(...conditions))
      .orderBy(asc(participants.handle), asc(participants.id))
      .limit(query.limit + 1);

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const parsedSources: KnowledgeSourceProfileRecord[] = [];
    for (const row of pageRows) {
      const parsed = parseParticipantProfileFromRow({
        ...row,
        active: row.revokedAt === null,
      });
      if (!parsed.ok) return storageFailure(parsed.error);
      const matchedDomains = parsed.value.knowledgeDomains.filter((tag) =>
        domainFilterSet.has(tag),
      );
      parsedSources.push({
        ...parsed.value,
        matchedDomains,
      });
    }

    const providersResult = await loadPrimaryProvidersByParticipantIdsInTx(
      tx,
      principal,
      parsedSources
        .filter(
          (source) => source.kind === "agent" || source.kind === "service",
        )
        .map((source) => source.participantId),
    );
    if (!providersResult.ok) return providersResult;
    const sources: KnowledgeSourceProfileRecord[] = parsedSources.map(
      (source) => ({
        ...attachPrimaryProviderToProfile(
          principal,
          source,
          providersResult.value,
        ),
        matchedDomains: source.matchedDomains,
      }),
    );

    const last = sources[sources.length - 1];
    const nextCursor: HandleListCursorRecord | null =
      hasMore && last !== undefined
        ? { handle: last.handle, id: last.participantId }
        : null;

    return {
      ok: true,
      value: {
        sources: Object.freeze(sources),
        hasMore,
        nextCursor,
      },
    };
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}

export async function findKnowledgeSources(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: FindKnowledgeSourcesQueryRecord,
): Promise<
  Result<FindKnowledgeSourcesResultRecord, ParticipantQueryFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    findKnowledgeSourcesInTx(tx, principal, query),
  );
}

export async function updateParticipantProfileInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: ProfilePatchInputRecord,
): Promise<
  Result<ParticipantProfileRecord, ParticipantMutationFailure | StorageFailure>
> {
  if (principal.kind === "external-contact") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "external contacts cannot update participant profiles",
      },
    };
  }
  if (!principal.scopes.includes("knowledge:write")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing knowledge:write scope" },
    };
  }

  const capsLiteral =
    input.capabilities === null
      ? null
      : toPgTextArrayLiteral(input.capabilities);
  const domainsLiteral =
    input.knowledgeDomains === null
      ? null
      : toPgTextArrayLiteral(input.knowledgeDomains);

  let rows: Iterable<unknown>;
  try {
    await applyParticipantTxTimeouts(tx);
    rows = await tx.execute(
      sql`select
          outcome,
          participant_id,
          handle,
          display_name,
          kind,
          role,
          owner_participant_id,
          description,
          capabilities,
          knowledge_domains,
          profile_revision,
          active
        from private.update_participant_profile_in_tx(
          ${input.setHandle}::boolean,
          ${input.handle}::text,
          ${input.setDescription}::boolean,
          ${input.description}::text,
          ${input.setCapabilities}::boolean,
          ${capsLiteral}::text[],
          ${input.setKnowledgeDomains}::boolean,
          ${domainsLiteral}::text[],
          ${input.expectedRevision}::integer
        )`,
    );
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt update_participant_profile_in_tx response");
  }

  switch (row.outcome) {
    case "ok":
      break;
    case "forbidden_scope":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing knowledge:write scope" },
      };
    case "forbidden_credential":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "credential revoked or expired" },
      };
    case "forbidden_connection":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "connection revoked" },
      };
    case "forbidden_contact":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "external contact revoked" },
      };
    case "forbidden_participant":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "participant revoked" },
      };
    case "forbidden_actor":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "external contacts cannot update participant profiles",
        },
      };
    case "forbidden_field":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "non-human participants cannot change their own handle",
        },
      };
    case "handle_taken":
      return {
        ok: false,
        error: {
          _tag: "HandleTaken",
          reason: "handle is already assigned in this workspace",
        },
      };
    case "stale_revision":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason:
            "participant profile was updated concurrently; refresh and retry",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid participant profile update payload",
        },
      };
    default:
      return storageFailure(
        `unexpected update_participant_profile_in_tx outcome "${row.outcome}"`,
      );
  }

  const parsed = parseParticipantProfileFromRow({
    id: row.participant_id,
    handle: row.handle,
    displayName: row.display_name,
    kind: row.kind,
    role: row.role,
    ownerParticipantId: row.owner_participant_id,
    description: row.description,
    capabilities: row.capabilities,
    knowledgeDomains: row.knowledge_domains,
    profileRevision: row.profile_revision,
    active: row.active,
  });
  if (!parsed.ok) {
    return storageFailure(parsed.error);
  }
  return { ok: true, value: parsed.value };
}

export async function updateParticipantProfile(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: ProfilePatchInputRecord,
): Promise<
  Result<ParticipantProfileRecord, ParticipantMutationFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    updateParticipantProfileInTx(tx, principal, input),
  );
}

export async function adminUpdateParticipantProfileInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: AdminUpdateParticipantProfileInputRecord,
): Promise<
  Result<ParticipantProfileRecord, ParticipantMutationFailure | StorageFailure>
> {
  if (principal.kind !== "human") {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "workspace admin access required" },
    };
  }

  const capsLiteral =
    input.capabilities === null
      ? null
      : toPgTextArrayLiteral(input.capabilities);
  const domainsLiteral =
    input.knowledgeDomains === null
      ? null
      : toPgTextArrayLiteral(input.knowledgeDomains);

  let rows: Iterable<unknown>;
  try {
    await applyParticipantTxTimeouts(tx);
    rows = await tx.execute(
      sql`select
          outcome,
          participant_id,
          handle,
          display_name,
          kind,
          role,
          owner_participant_id,
          description,
          capabilities,
          knowledge_domains,
          profile_revision,
          active
        from private.admin_update_participant_profile_in_tx(
          ${input.participantId}::uuid,
          ${input.setHandle}::boolean,
          ${input.handle}::text,
          ${input.setDescription}::boolean,
          ${input.description}::text,
          ${input.setCapabilities}::boolean,
          ${capsLiteral}::text[],
          ${input.setKnowledgeDomains}::boolean,
          ${domainsLiteral}::text[],
          ${input.expectedRevision}::integer,
          ${input.setOwnerParticipantId ?? false}::boolean,
          ${input.ownerParticipantId ?? null}::uuid
        )`,
    );
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure(
      "corrupt admin_update_participant_profile_in_tx response",
    );
  }

  switch (row.outcome) {
    case "ok":
      break;
    case "forbidden_admin":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "workspace admin access required" },
      };
    case "forbidden_target":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "cannot update profile of external contact or revoked participant",
        },
      };
    case "participant_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ParticipantUnavailable",
          reason: "participant not found",
        },
      };
    case "owner_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ParticipantUnavailable",
          reason: "owner participant not found or revoked",
        },
      };
    case "invalid_owner":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason:
            "ownerParticipantId must reference an active same-workspace human for an agent or service",
        },
      };
    case "handle_taken":
      return {
        ok: false,
        error: {
          _tag: "HandleTaken",
          reason: "handle is already assigned in this workspace",
        },
      };
    case "stale_revision":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason:
            "participant profile was updated concurrently; refresh and retry",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid admin participant profile update payload",
        },
      };
    default:
      return storageFailure(
        `unexpected admin_update_participant_profile_in_tx outcome "${row.outcome}"`,
      );
  }

  return mutationProfile(row);
}

function mutationProfile(
  row: Record<string, unknown>,
): Result<ParticipantProfileRecord, StorageFailure> {
  const parsed = parseParticipantProfileFromRow({
    id: row.participant_id,
    handle: row.handle,
    displayName: row.display_name,
    kind: row.kind,
    role: row.role,
    ownerParticipantId: row.owner_participant_id,
    description: row.description,
    capabilities: row.capabilities,
    knowledgeDomains: row.knowledge_domains,
    profileRevision: row.profile_revision,
    active: row.active,
  });
  if (!parsed.ok) {
    return storageFailure(parsed.error);
  }
  return { ok: true, value: parsed.value };
}

async function saveOwnedAgentProfile(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  statement: ReturnType<typeof sql>,
  reasons: { readonly denied: string; readonly invalid: string },
): Promise<
  Result<ParticipantProfileRecord, ParticipantMutationFailure | StorageFailure>
> {
  if (principal.kind !== "human" || principal.authMode !== "jwt")
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "Human JWT required" },
    };
  try {
    await applyParticipantTxTimeouts(tx);
    const [row] = Array.from(await tx.execute(statement));
    if (!isRecord(row)) return storageFailure("Missing agent profile");
    switch (row.outcome) {
      case "ok":
        return mutationProfile(row);
      case "forbidden":
        return {
          ok: false,
          error: { _tag: "Forbidden", reason: reasons.denied },
        };
      case "participant_unavailable":
        return {
          ok: false,
          error: {
            _tag: "ParticipantUnavailable",
            reason: "Participant not found",
          },
        };
      case "invalid_input":
        return {
          ok: false,
          error: { _tag: "InvalidInput", reason: reasons.invalid },
        };
      case "stale_revision":
        return {
          ok: false,
          error: {
            _tag: "Conflict",
            reason: "Profile changed. Refresh and retry.",
          },
        };
      default:
        return storageFailure("Unexpected agent profile result");
    }
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}

export function renameAgentInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: {
    readonly participantId: ParticipantId;
    readonly displayName: string;
    readonly expectedRevision: number;
  },
): ReturnType<typeof saveOwnedAgentProfile> {
  return saveOwnedAgentProfile(
    tx,
    principal,
    sql`select * from private.rename_agent_in_tx(${input.participantId}::uuid,${input.displayName}::text,${input.expectedRevision}::integer)`,
    {
      denied: "Agent rename denied",
      invalid: "Invalid nickname or revision",
    },
  );
}

export function describeAgentInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: {
    readonly participantId: ParticipantId;
    readonly description: string | null;
    readonly knowledgeDomains: readonly string[];
    readonly expectedRevision: number;
  },
): ReturnType<typeof saveOwnedAgentProfile> {
  return saveOwnedAgentProfile(
    tx,
    principal,
    sql`select * from private.describe_agent_in_tx(${input.participantId}::uuid,${input.description}::text,${toPgTextArrayLiteral(input.knowledgeDomains)}::text[],${input.expectedRevision}::integer)`,
    {
      denied: "Only the person of this AI or an admin can describe it",
      invalid: "Invalid description, topic or revision",
    },
  );
}

export async function adminUpdateParticipantProfile(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: AdminUpdateParticipantProfileInputRecord,
): Promise<
  Result<ParticipantProfileRecord, ParticipantMutationFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    adminUpdateParticipantProfileInTx(tx, principal, input),
  );
}

const revokeOutcomes = {
  forbidden: true,
  invalid_input: true,
  not_found: true,
  not_agent: true,
  already_revoked: true,
  revoked: true,
} satisfies Record<string, boolean>;
type RevokeOutcome = keyof typeof revokeOutcomes;
function isRevokeOutcome(value: unknown): value is RevokeOutcome {
  return typeof value === "string" && Object.hasOwn(revokeOutcomes, value);
}
export type RevokeAgentDbResult =
  | {
      outcome: "revoked" | "already_revoked";
      participantId: string;
      revokedAt: string;
    }
  | { outcome: Exclude<RevokeOutcome, "revoked" | "already_revoked"> };
export async function revokeAgentParticipantInTx(
  tx: RlsTx,
  input: {
    workspaceId: WorkspaceId;
    actorParticipantId: ParticipantId;
    participantId: string;
  },
): Promise<Result<RevokeAgentDbResult, DbFailure>> {
  const [row] = await tx.execute(
    sql`select * from private.revoke_agent_participant_in_tx(${input.workspaceId},${input.actorParticipantId},${input.participantId})`,
  );
  if (!isRecord(row) || !isRevokeOutcome(row.outcome))
    throw Error("invalid revoke result");
  const outcome = row.outcome;
  if (outcome === "revoked" || outcome === "already_revoked") {
    if (
      row.participant_id !== input.participantId ||
      !(typeof row.revoked_at === "string" || row.revoked_at instanceof Date)
    )
      throw Error("invalid revoked participant");
    return {
      ok: true,
      value: {
        outcome,
        participantId: input.participantId,
        revokedAt: new Date(row.revoked_at).toISOString(),
      },
    } as const;
  }
  return { ok: true, value: { outcome } } as const;
}
