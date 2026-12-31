import { mapQuotaError, type DbFailure } from "./billing";
import {
  isVerifiedPrincipal,
  toRlsBinding,
  type AdapterLookupStore,
  type ArtefactScanLookupStore,
  type ArtefactVersionId,
  type AuthFailure,
  type ConnectionId,
  type CredentialLookupRow,
  type CredentialLookupStore,
  type HandoffExportId,
  type HandoffExportLookupStore,
  type HumanLookupRow,
  type HumanWorkspaceLookupRow,
  type KnowledgeExpiryLookupStore,
  type KnowledgeRequestId,
  type OAuthAccessCredentialLookupRow,
  type OutboxId,
  type Principal,
  type RequestId,
  type RequestSweepLookupStore,
  type Result,
  type StreamTicketConsumeRow,
  type UserId,
  type WebhookBindingCandidateRow,
  type WebhookBindingLookupStore,
  type WorkerArtefactVersionLookupRow,
  type WorkerHandoffExportLookupRow,
  type WorkerKnowledgeRequestLookupRow,
  type WorkerOutboxLookupRow,
  type WorkerRequestLookupRow,
  type WorkspaceId,
} from "@nech/auth";
import { COMMIT_OUTCOME_UNKNOWN } from "@nech/contracts";
import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";
import {
  withKnownParameterTypes,
  type KnownTypesEvent,
  type StatementTimer,
} from "./known-parameter-types";
import {
  messages,
  outboxEvents,
  publicSchema,
  workspaces,
} from "./schema/workspaces";

export type { Principal };

export type NechDatabase = PostgresJsDatabase<typeof publicSchema>;
export type RlsTx = Parameters<Parameters<NechDatabase["transaction"]>[0]>[0];

export interface RlsDbConfig {
  readonly connectionString: string;
  readonly max?: number;
  readonly knownParameterTypes?: boolean;
  readonly onKnownTypesEvent?: (event: KnownTypesEvent) => void;
  readonly onStatement?: StatementTimer;
}

interface InternalRlsHandle {
  readonly db: NechDatabase;
  readonly client: Sql;
}

const rlsHandles = new WeakMap<RlsDb, InternalRlsHandle>();

export interface RlsDb {
  close(): Promise<void>;
}

export type StorageFailure =
  | import("./billing").QuotaDbFailure
  | {
      readonly _tag: "StorageUnavailable";
      readonly reason: string;
    };

export interface TenantProbe {
  readonly workspaceId: WorkspaceId;
  readonly role: "nech_tenant" | "nech_worker";
  readonly backendPid: number;
  readonly visibleWorkspaceIds: readonly string[];
  readonly activePrincipal: boolean;
}

export interface IdleConnectionProbe {
  readonly backendPid: number;
  readonly currentUser: string;
  readonly claims: Readonly<{
    readonly workspaceId: string | null;
    readonly principalKind: string | null;
    readonly participantId: string | null;
    readonly userId: string | null;
    readonly credentialId: string | null;
    readonly connectionId: string | null;
    readonly contactId: string | null;
    readonly outboxId: string | null;
    readonly requestId: string | null;
    readonly artefactVersionId: string | null;
    readonly handoffExportId: string | null;
    readonly heldWakeId: string | null;
    readonly approvalId: string | null;
    readonly knowledgeRequestId: string | null;
    readonly adapterDeliveryId: string | null;
    readonly authMode: string | null;
  }>;
  readonly unboundWorkspaceReadErrorCode: string | null;
}

export type IsolationResult =
  | {
      readonly isolated: true;
      readonly workspaceId: WorkspaceId;
      readonly backendPid: number;
    }
  | {
      readonly isolated: false;
      readonly workspaceId: WorkspaceId;
      readonly backendPid: number;
      readonly leakedWorkspaceIds: readonly string[];
    };

export function isRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const UUID_ARRAY_ITEM_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseUuidArray(value: unknown): readonly string[] | undefined {
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const item of value) {
      if (typeof item !== "string" || !UUID_ARRAY_ITEM_PATTERN.test(item)) {
        return undefined;
      }
      out.push(item);
    }
    return out;
  }
  if (
    typeof value === "string" &&
    value.startsWith("{") &&
    value.endsWith("}")
  ) {
    const inner = value.slice(1, -1).trim();
    if (inner === "") return [];
    const out: string[] = [];
    for (const part of inner.split(",")) {
      const cleaned = part.replace(/^"|"$/g, "");
      if (!UUID_ARRAY_ITEM_PATTERN.test(cleaned)) {
        return undefined;
      }
      out.push(cleaned);
    }
    return out;
  }
  return undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function readPgErrorCode(error: unknown): string | undefined {
  if (!isRecord(error)) return undefined;
  if (typeof error.code === "string") return error.code;
  if (isRecord(error.cause) && typeof error.cause.code === "string") {
    return error.cause.code;
  }
  return undefined;
}

export function getInternalRlsClient(rlsDb: RlsDb): Sql | undefined {
  return rlsHandles.get(rlsDb)?.client;
}

const CODES_WITH_NOTHING_SAVED: ReadonlySet<unknown> = new Set([
  "TRANSACTION_ROLLED_BACK",
  "CONNECT_TIMEOUT",
  "ECONNREFUSED",
  "ENOTFOUND",
]);

function provesThatNothingWasSaved(error: unknown): boolean {
  if (!isRecord(error)) return false;
  return (
    error.severity === "ERROR" ||
    CODES_WITH_NOTHING_SAVED.has(error.code) ||
    provesThatNothingWasSaved(error.cause)
  );
}

export function describeWriteFailure(error: unknown): string {
  return provesThatNothingWasSaved(error)
    ? errorMessage(error)
    : COMMIT_OUTCOME_UNKNOWN;
}

function parseBackendPid(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number.parseInt(value, 10);
  return Number.NaN;
}

function readNullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function parseBytea(value: unknown): Result<Buffer, string> {
  if (Buffer.isBuffer(value)) {
    return { ok: true, value };
  }
  if (value instanceof Uint8Array) {
    return { ok: true, value: Buffer.from(value) };
  }
  if (typeof value === "string" && /^\\x(?:[0-9a-f]{2})*$/i.test(value)) {
    return { ok: true, value: Buffer.from(value.slice(2), "hex") };
  }
  return { ok: false, error: "unexpected bytea column value" };
}

export function parseOptionalDate(value: unknown): Result<Date | null, string> {
  if (value === null) return { ok: true, value: null };
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return { ok: false, error: "invalid Date timestamp" };
    }
    return { ok: true, value };
  }
  if (typeof value === "string") {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      return { ok: false, error: `invalid timestamp string "${value}"` };
    }
    return { ok: true, value: parsed };
  }
  return { ok: false, error: "unexpected timestamp value type" };
}

export function parseStringArray(
  value: unknown,
): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return undefined;
    items.push(item);
  }
  return items;
}

class RollbackSentinel extends Error {
  constructor() {
    super("rls_transaction_rollback");
  }
}

export function createRlsDb(config: RlsDbConfig): RlsDb {
  const client = postgres(config.connectionString, {
    max: config.max ?? 10,
    max_pipeline: 1,
    prepare: false,
  });
  const db = drizzle(
    config.knownParameterTypes === false
      ? client
      : withKnownParameterTypes(client, {
          onEvent: config.onKnownTypesEvent,
          onStatement: config.onStatement,
        }),
    { schema: publicSchema },
  );
  const handle: RlsDb = Object.freeze({
    close: async () => {
      await client.end({ timeout: 5 });
    },
  });
  rlsHandles.set(handle, { db, client });
  return handle;
}

export interface RlsTransactionOptions {
  readonly isolationLevel?: "read committed" | "repeatable read" | undefined;
  readonly accessMode?: "read only" | "read write" | undefined;
}

export async function withRlsTransaction<T, E>(
  rlsDb: RlsDb,
  principal: Principal,
  run: (tx: RlsTx) => Promise<Result<T, E>>,
  options?: RlsTransactionOptions,
): Promise<Result<T, E | DbFailure>> {
  const internal = rlsHandles.get(rlsDb);
  if (internal === undefined) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "unrecognized database handle rejected at boundary",
      },
    };
  }
  if (!isVerifiedPrincipal(principal)) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "unverified principal rejected at database boundary",
      },
    };
  }
  const binding = toRlsBinding(principal);
  let rolledBack: { readonly error: E } | undefined;
  let isCommitSent = false;

  try {
    const txConfig =
      options === undefined
        ? undefined
        : {
            ...(options.isolationLevel !== undefined
              ? { isolationLevel: options.isolationLevel }
              : {}),
            ...(options.accessMode !== undefined
              ? { accessMode: options.accessMode }
              : {}),
          };
    const value = await internal.db.transaction(async (tx) => {
      await tx.execute(
        sql`select
          set_config('nech.workspace_id', ${binding.workspaceId}, true),
          set_config('nech.principal_kind', ${binding.principalKind}, true),
          set_config('nech.participant_id', ${binding.participantId}, true),
          set_config('nech.user_id', ${binding.userId}, true),
          set_config('nech.credential_id', ${binding.credentialId}, true),
          set_config('nech.allowed_conversation_ids', ${principal.kind === "machine" ? (principal.sandbox?.allowedConversationIds.join(",") ?? "") : ""}, true),
          set_config('nech.connection_id', ${binding.connectionId}, true),
          set_config('nech.contact_id', ${binding.contactId}, true),
          set_config('nech.outbox_id', ${binding.outboxId}, true),
          set_config('nech.request_id', ${binding.requestId}, true),
          set_config('nech.artefact_version_id', ${binding.artefactVersionId}, true),
          set_config('nech.handoff_export_id', ${binding.handoffExportId}, true),
          set_config('nech.held_wake_id', ${binding.heldWakeId}, true),
          set_config('nech.approval_id', ${binding.approvalId}, true),
        set_config('nech.knowledge_request_id', ${binding.knowledgeRequestId}, true),
        set_config('nech.adapter_delivery_id', ${binding.adapterDeliveryId}, true),
          set_config('nech.auth_mode', ${binding.authMode}, true)`,
      );

      switch (binding.role) {
        case "nech_tenant":
          await tx.execute(sql`set local role nech_tenant`);
          break;
        case "nech_worker":
          await tx.execute(sql`set local statement_timeout = '5s'`);
          await tx.execute(sql`set local lock_timeout = '2s'`);
          await tx.execute(sql`set local role nech_worker`);
          break;
        default: {
          const unhandled: never = binding.role;
          return unhandled;
        }
      }

      const result = await run(tx);
      if (!result.ok) {
        rolledBack = { error: result.error };
        throw new RollbackSentinel();
      }
      isCommitSent = options?.accessMode !== "read only";
      return result.value;
    }, txConfig);
    return { ok: true, value };
  } catch (error) {
    if (error instanceof RollbackSentinel && rolledBack !== undefined) {
      return { ok: false, error: rolledBack.error };
    }
    const quota = mapQuotaError(error);
    if (quota) return { ok: false, error: quota };
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: isCommitSent
          ? describeWriteFailure(error)
          : errorMessage(error),
      },
    };
  }
}

export async function inspectIdleConnection(
  rlsDb: RlsDb,
): Promise<Result<IdleConnectionProbe, StorageFailure>> {
  const internal = rlsHandles.get(rlsDb);
  if (internal === undefined) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "unrecognized database handle rejected at boundary",
      },
    };
  }
  try {
    const rows = await internal.client`
      select
        pg_backend_pid() as pid,
        current_user::text as current_user,
        nullif(current_setting('nech.workspace_id', true), '') as workspace_id,
        nullif(current_setting('nech.principal_kind', true), '') as principal_kind,
        nullif(current_setting('nech.participant_id', true), '') as participant_id,
        nullif(current_setting('nech.user_id', true), '') as user_id,
        nullif(current_setting('nech.credential_id', true), '') as credential_id,
        nullif(current_setting('nech.connection_id', true), '') as connection_id,
        nullif(current_setting('nech.contact_id', true), '') as contact_id,
        nullif(current_setting('nech.outbox_id', true), '') as outbox_id,
        nullif(current_setting('nech.request_id', true), '') as request_id,
        nullif(current_setting('nech.artefact_version_id', true), '') as artefact_version_id,
        nullif(current_setting('nech.handoff_export_id', true), '') as handoff_export_id,
        nullif(current_setting('nech.held_wake_id', true), '') as held_wake_id,
        nullif(current_setting('nech.approval_id', true), '') as approval_id,
        nullif(current_setting('nech.knowledge_request_id', true), '') as knowledge_request_id,
        nullif(current_setting('nech.adapter_delivery_id', true), '') as adapter_delivery_id,
        nullif(current_setting('nech.auth_mode', true), '') as auth_mode`;
    const first = rows[0];
    if (!isRecord(first)) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "idle connection inspection returned no row",
        },
      };
    }
    const backendPid = parseBackendPid(first.pid);
    if (!Number.isSafeInteger(backendPid) || backendPid <= 0) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "unable to read PostgreSQL backend pid",
        },
      };
    }
    if (typeof first.current_user !== "string") {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "unable to read PostgreSQL current_user",
        },
      };
    }
    let unboundWorkspaceReadErrorCode: string | null = null;
    try {
      await internal.client`select id from public.workspaces limit 1`;
    } catch (error) {
      unboundWorkspaceReadErrorCode = readPgErrorCode(error) ?? "unknown";
    }
    return {
      ok: true,
      value: {
        backendPid,
        currentUser: first.current_user,
        claims: {
          workspaceId: readNullableString(first.workspace_id),
          principalKind: readNullableString(first.principal_kind),
          participantId: readNullableString(first.participant_id),
          userId: readNullableString(first.user_id),
          credentialId: readNullableString(first.credential_id),
          connectionId: readNullableString(first.connection_id),
          contactId: readNullableString(first.contact_id),
          outboxId: readNullableString(first.outbox_id),
          requestId: readNullableString(first.request_id),
          artefactVersionId: readNullableString(first.artefact_version_id),
          handoffExportId: readNullableString(first.handoff_export_id),
          heldWakeId: readNullableString(first.held_wake_id),
          approvalId: readNullableString(first.approval_id),
          knowledgeRequestId: readNullableString(first.knowledge_request_id),
          adapterDeliveryId: readNullableString(first.adapter_delivery_id),
          authMode: readNullableString(first.auth_mode),
        },
        unboundWorkspaceReadErrorCode,
      },
    };
  } catch (error) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: errorMessage(error),
      },
    };
  }
}

export async function bindWorkspace(
  principal: Principal,
  rlsDb?: RlsDb,
): Promise<Result<TenantProbe, DbFailure>> {
  if (rlsDb === undefined) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "database handle is required",
      },
    };
  }
  const binding = toRlsBinding(principal);

  return withRlsTransaction<TenantProbe, StorageFailure>(
    rlsDb,
    principal,
    async (tx) => {
      const pidRows = await tx.execute(sql`select pg_backend_pid() as pid`);
      const firstPid = pidRows[0];
      const backendPid = isRecord(firstPid)
        ? parseBackendPid(firstPid.pid)
        : Number.NaN;
      if (!Number.isSafeInteger(backendPid) || backendPid <= 0) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "unable to read PostgreSQL backend pid",
          },
        };
      }

      if (binding.role === "nech_worker") {
        const outboxRows = await tx
          .select({
            id: outboxEvents.id,
            workspaceId: outboxEvents.workspaceId,
          })
          .from(outboxEvents);
        const messageRows = await tx
          .select({ workspaceId: messages.workspaceId })
          .from(messages);
        const workspacePrivRows = await tx.execute(
          sql`select has_table_privilege(current_user, 'public.workspaces', 'SELECT') as can_read_workspaces`,
        );
        const firstPriv = workspacePrivRows[0];
        if (isRecord(firstPriv) && firstPriv.can_read_workspaces === true) {
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason:
                "nech_worker unexpectedly holds SELECT privilege on public.workspaces",
            },
          };
        }
        const visibleWorkspaceIds = [
          ...new Set([
            ...outboxRows.map((row) => row.workspaceId),
            ...messageRows.map((row) => row.workspaceId),
          ]),
        ];
        let activePrincipal = false;
        if (principal.kind === "worker") {
          switch (principal.task) {
            case "deliver-message":
              activePrincipal = outboxRows.some(
                (row) =>
                  row.id === principal.outboxId &&
                  row.workspaceId === principal.workspaceId,
              );
              break;
            case "deliver-adapter":
            case "sweep-expired-approvals":
            case "release-held-wakes":
            case "sweep-expired-requests":
            case "scan-artefact-version":
            case "export-handoff-zip":
            case "sweep-expired-knowledge-requests":
              activePrincipal =
                outboxRows.length === 0 && messageRows.length === 0;
              break;
            default: {
              const unhandledTask: never = principal;
              return unhandledTask;
            }
          }
        }
        return {
          ok: true,
          value: {
            workspaceId: principal.workspaceId,
            role: "nech_worker",
            backendPid,
            visibleWorkspaceIds,
            activePrincipal,
          },
        };
      }

      const activeRows = await tx.execute(
        sql`select private.is_active_principal() as active`,
      );
      const firstActive = activeRows[0];
      const activePrincipal =
        isRecord(firstActive) && firstActive.active === true;

      const rows = await tx.select({ id: workspaces.id }).from(workspaces);
      return {
        ok: true,
        value: {
          workspaceId: principal.workspaceId,
          role: "nech_tenant",
          backendPid,
          visibleWorkspaceIds: rows.map((row) => row.id),
          activePrincipal,
        },
      };
    },
  );
}

export function inspectIsolation(probe: TenantProbe): IsolationResult {
  const leaked = probe.visibleWorkspaceIds.filter(
    (id) => id !== probe.workspaceId,
  );
  if (leaked.length > 0) {
    return {
      isolated: false,
      workspaceId: probe.workspaceId,
      backendPid: probe.backendPid,
      leakedWorkspaceIds: leaked,
    };
  }
  return {
    isolated: true,
    workspaceId: probe.workspaceId,
    backendPid: probe.backendPid,
  };
}

export function createPgCredentialLookupStore(
  rlsDb: RlsDb,
): CredentialLookupStore {
  return {
    async consumeContactBudget(workspaceId, contactId, bucket, now) {
      const internal = rlsHandles.get(rlsDb);
      if (internal === undefined)
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "unrecognized database handle",
          },
        };
      try {
        const [row] = await internal.client.begin(async (tx) => {
          await tx`set local role nech_runtime`;
          await tx`set local statement_timeout = '5s'`;
          await tx`set local lock_timeout = '2s'`;
          return tx`select allowed,retry_after_ms from private.consume_contact_rate(${workspaceId}::uuid,${contactId}::uuid,${bucket},${now.toISOString()}::timestamptz)`;
        });
        if (row?.allowed === true)
          return { ok: true, value: { _tag: "Allowed" } };
        if (row?.allowed === false) {
          const retryAfterMs = Number(row.retry_after_ms);
          if (Number.isSafeInteger(retryAfterMs) && retryAfterMs >= 0)
            return { ok: true, value: { _tag: "Denied", retryAfterMs } };
        }
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "invalid contact budget decision",
          },
        };
      } catch {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "contact budget unavailable",
          },
        };
      }
    },
    async lookupCredentialByHash(
      tokenHash: string,
    ): Promise<Result<CredentialLookupRow | undefined, AuthFailure>> {
      const internal = rlsHandles.get(rlsDb);
      if (internal === undefined) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "unrecognized database handle",
          },
        };
      }
      try {
        const rows = await internal.db.execute(
          sql`select
            credential_id,
            workspace_id,
            participant_id,
            connection_id,
            contact_id,
            to_jsonb(credential) ->> 'contact_status' as contact_status,
            principal_kind,
            scopes,
            revoked_at,
            expires_at,allowed_conversation_ids,sandbox_label
          from private.lookup_credential_v2(${tokenHash}) as credential`,
        );
        const first = rows[0];
        if (first === undefined) return { ok: true, value: undefined };
        if (!isRecord(first)) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "malformed credential lookup result",
            },
          };
        }
        const credentialId = first.credential_id;
        const workspaceId = first.workspace_id;
        const participantId = first.participant_id;
        const connectionId = first.connection_id;
        const contactId = first.contact_id;
        const contactStatus = first.contact_status;
        const principalKind = first.principal_kind;
        const scopes = parseStringArray(first.scopes);
        if (
          typeof credentialId !== "string" ||
          typeof workspaceId !== "string" ||
          typeof participantId !== "string" ||
          (connectionId !== null && typeof connectionId !== "string") ||
          (contactId !== null && typeof contactId !== "string") ||
          (contactStatus !== null &&
            contactStatus !== "active" &&
            contactStatus !== "pending_approval" &&
            contactStatus !== "blocked") ||
          (principalKind !== "machine" &&
            principalKind !== "external-contact") ||
          scopes === undefined
        ) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "unexpected credential lookup column types",
            },
          };
        }
        const revokedAt = parseOptionalDate(first.revoked_at);
        const expiresAt = parseOptionalDate(first.expires_at);
        if (!revokedAt.ok || !expiresAt.ok) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "corrupt credential timestamps",
            },
          };
        }
        const ids = parseStringArray(first.allowed_conversation_ids);
        const label = first.sandbox_label;
        if (
          first.allowed_conversation_ids !== null &&
          (!ids?.length ||
            !expiresAt.value ||
            (label !== null && typeof label !== "string"))
        ) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "malformed sandbox credential",
            },
          };
        }
        const sandbox =
          ids &&
          expiresAt.value &&
          (label === null || typeof label === "string")
            ? {
                allowedConversationIds: ids,
                label,
                expiresAt: expiresAt.value.toISOString(),
              }
            : undefined;
        return {
          ok: true,
          value: {
            credentialId,
            workspaceId,
            participantId,
            connectionId,
            contactId,
            ...(sandbox ? { sandbox } : {}),
            contactStatus,
            principalKind,
            scopes,
            revokedAt: revokedAt.value,
            expiresAt: expiresAt.value,
          },
        };
      } catch (error) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: errorMessage(error) },
        };
      }
    },

    async lookupOAuthAccessCredentialByHash(
      tokenHash: string,
      expectedResource: string,
    ): Promise<
      Result<OAuthAccessCredentialLookupRow | undefined, AuthFailure>
    > {
      const internal = rlsHandles.get(rlsDb);
      if (internal === undefined) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "unrecognized database handle",
          },
        };
      }
      try {
        const rows = await internal.db.execute(
          sql`select
            credential_id,
            workspace_id,
            participant_id,
            connection_id,
            scopes,
            expires_at,
            oauth_resource
          from private.lookup_oauth_access_credential(${tokenHash}, ${expectedResource})`,
        );
        const first = rows[0];
        if (first === undefined) return { ok: true, value: undefined };
        if (!isRecord(first)) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "malformed OAuth credential lookup result",
            },
          };
        }
        const credentialId = first.credential_id;
        const workspaceId = first.workspace_id;
        const participantId = first.participant_id;
        const connectionId = first.connection_id;
        const scopes = parseStringArray(first.scopes);
        const oauthResource = first.oauth_resource;
        const expiresAt = parseOptionalDate(first.expires_at);
        if (
          typeof credentialId !== "string" ||
          typeof workspaceId !== "string" ||
          typeof participantId !== "string" ||
          typeof connectionId !== "string" ||
          scopes === undefined ||
          typeof oauthResource !== "string" ||
          !expiresAt.ok ||
          expiresAt.value === null
        ) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "unexpected OAuth credential lookup column types",
            },
          };
        }
        return {
          ok: true,
          value: {
            credentialId,
            workspaceId,
            participantId,
            connectionId,
            scopes,
            expiresAt: expiresAt.value,
            oauthResource,
          },
        };
      } catch (error) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: errorMessage(error) },
        };
      }
    },

    async lookupHumanParticipant(
      userId: UserId,
      workspaceId: WorkspaceId,
    ): Promise<Result<HumanLookupRow | undefined, AuthFailure>> {
      const internal = rlsHandles.get(rlsDb);
      if (internal === undefined) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "unrecognized database handle",
          },
        };
      }
      try {
        const rows = await internal.db.execute(
          sql`select
            workspace_id,
            participant_id,
            user_id,
            role,
            revoked_at
          from private.lookup_human_participant(${userId}::uuid, ${workspaceId}::uuid)`,
        );
        const first = rows[0];
        if (first === undefined) return { ok: true, value: undefined };
        if (!isRecord(first)) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "malformed human lookup result",
            },
          };
        }
        const wsId = first.workspace_id;
        const participantId = first.participant_id;
        const foundUserId = first.user_id;
        const role = first.role;
        if (
          typeof wsId !== "string" ||
          typeof participantId !== "string" ||
          typeof foundUserId !== "string" ||
          (role !== "owner" && role !== "admin" && role !== "member")
        ) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "unexpected human lookup column types",
            },
          };
        }
        const revokedAt = parseOptionalDate(first.revoked_at);
        if (!revokedAt.ok) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "corrupt human participant timestamp",
            },
          };
        }
        return {
          ok: true,
          value: {
            workspaceId: wsId,
            participantId,
            userId: foundUserId,
            role,
            revokedAt: revokedAt.value,
          },
        };
      } catch (error) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: errorMessage(error) },
        };
      }
    },

    async listHumanWorkspaces(
      userId: UserId,
    ): Promise<Result<readonly HumanWorkspaceLookupRow[], AuthFailure>> {
      const internal = rlsHandles.get(rlsDb);
      if (internal === undefined) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "unrecognized database handle",
          },
        };
      }
      try {
        const rows = await internal.db.execute(
          sql`select
            workspace_id,
            workspace_slug,
            workspace_name,
            participant_id,
            role
          from private.list_human_workspaces(${userId}::uuid)`,
        );
        const memberships: HumanWorkspaceLookupRow[] = [];
        for (const row of rows) {
          if (!isRecord(row)) {
            return {
              ok: false,
              error: {
                _tag: "AuthUnavailable",
                reason: "malformed human workspace lookup result",
              },
            };
          }
          const wsId = row.workspace_id;
          const wsSlug = row.workspace_slug;
          const wsName = row.workspace_name;
          const participantId = row.participant_id;
          const role = row.role;
          if (
            typeof wsId !== "string" ||
            typeof wsSlug !== "string" ||
            typeof wsName !== "string" ||
            typeof participantId !== "string" ||
            (role !== "owner" && role !== "admin" && role !== "member")
          ) {
            return {
              ok: false,
              error: {
                _tag: "AuthUnavailable",
                reason: "unexpected human workspace lookup column types",
              },
            };
          }
          memberships.push({
            workspaceId: wsId,
            workspaceSlug: wsSlug,
            workspaceName: wsName,
            participantId,
            role,
          });
        }
        return { ok: true, value: Object.freeze(memberships) };
      } catch (error) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: errorMessage(error) },
        };
      }
    },

    async lookupOutboxForWorker(
      workspaceId: WorkspaceId,
      outboxId: OutboxId,
    ): Promise<Result<WorkerOutboxLookupRow | undefined, AuthFailure>> {
      const internal = rlsHandles.get(rlsDb);
      if (internal === undefined) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "unrecognized database handle",
          },
        };
      }
      try {
        const rows = await internal.client.begin(async (tx) => {
          await tx`set local statement_timeout = '5s'`;
          await tx`set local lock_timeout = '2s'`;
          return tx`
            select
              workspace_id,
              outbox_id
            from private.lookup_outbox_for_worker(${workspaceId}::uuid, ${outboxId}::uuid)`;
        });
        const first = rows[0];
        if (first === undefined) return { ok: true, value: undefined };
        if (!isRecord(first)) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "malformed outbox lookup result",
            },
          };
        }
        const wsId = first.workspace_id;
        const foundOutboxId = first.outbox_id;
        if (typeof wsId !== "string" || typeof foundOutboxId !== "string") {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "unexpected outbox lookup column types",
            },
          };
        }
        return {
          ok: true,
          value: {
            workspaceId: wsId,
            outboxId: foundOutboxId,
          },
        };
      } catch (error) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: errorMessage(error) },
        };
      }
    },

    async consumeStreamTicket(
      tokenHash: string,
      workspaceId: WorkspaceId,
    ): Promise<Result<StreamTicketConsumeRow | undefined, AuthFailure>> {
      const internal = rlsHandles.get(rlsDb);
      if (internal === undefined) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "unrecognized database handle",
          },
        };
      }
      try {
        const rows = await internal.db.execute(
          sql`select
            workspace_id,
            participant_id,
            user_id,
            conversation_id,
            stream_expires_at,
            include_oversight
          from private.consume_stream_ticket(${tokenHash}, ${workspaceId}::uuid)`,
        );
        const first = rows[0];
        if (first === undefined) return { ok: true, value: undefined };
        if (!isRecord(first)) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "malformed stream ticket lookup result",
            },
          };
        }
        const wsId = first.workspace_id;
        const participantId = first.participant_id;
        const userId = first.user_id;
        const conversationId = first.conversation_id;
        const includeOversight = first.include_oversight;
        if (
          typeof wsId !== "string" ||
          typeof participantId !== "string" ||
          typeof userId !== "string" ||
          (conversationId !== null && typeof conversationId !== "string") ||
          typeof includeOversight !== "boolean"
        ) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "unexpected stream ticket column types",
            },
          };
        }
        const streamExpiresAt = parseOptionalDate(first.stream_expires_at);
        if (!streamExpiresAt.ok || streamExpiresAt.value === null) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "corrupt stream ticket expiry timestamp",
            },
          };
        }
        return {
          ok: true,
          value: {
            workspaceId: wsId,
            participantId,
            userId,
            conversationId,
            streamExpiresAt: streamExpiresAt.value,
            includeOversight,
          },
        };
      } catch (error) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: errorMessage(error) },
        };
      }
    },
  };
}

export function createPgWebhookBindingLookupStore(
  rlsDb: RlsDb,
): WebhookBindingLookupStore {
  return {
    async lookupWebhookBinding(
      connectionId: ConnectionId,
      provider?: "chatgpt" | "grok",
    ): Promise<Result<readonly WebhookBindingCandidateRow[], AuthFailure>> {
      const internal = rlsHandles.get(rlsDb);
      if (internal === undefined) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "unrecognized database handle",
          },
        };
      }
      try {
        const rows = await internal.db.execute(
          sql`select
            workspace_id,
            participant_id,
            connection_id,
            provider,
            credential_id,
            secret_id,
            key_id,
            iv,
            ciphertext,
            auth_tag
          from private.lookup_webhook_binding(${connectionId}::uuid, ${provider ?? null})`,
        );
        const candidates: WebhookBindingCandidateRow[] = [];
        for (const row of rows) {
          if (!isRecord(row)) {
            return {
              ok: false,
              error: {
                _tag: "AuthUnavailable",
                reason: "malformed webhook binding lookup result",
              },
            };
          }
          const workspaceId = row.workspace_id;
          const participantId = row.participant_id;
          const foundConnectionId = row.connection_id;
          const foundProvider = row.provider;
          const credentialId = row.credential_id;
          const secretId = row.secret_id;
          const keyId = row.key_id;
          const iv = parseBytea(row.iv);
          const ciphertext = parseBytea(row.ciphertext);
          const authTag = parseBytea(row.auth_tag);
          if (
            typeof workspaceId !== "string" ||
            typeof participantId !== "string" ||
            typeof foundConnectionId !== "string" ||
            typeof foundProvider !== "string" ||
            typeof credentialId !== "string" ||
            typeof secretId !== "string" ||
            typeof keyId !== "string" ||
            !iv.ok ||
            !ciphertext.ok ||
            !authTag.ok
          ) {
            return {
              ok: false,
              error: {
                _tag: "AuthUnavailable",
                reason: "unexpected webhook binding column types",
              },
            };
          }
          candidates.push({
            workspaceId,
            participantId,
            connectionId: foundConnectionId,
            provider: foundProvider,
            credentialId,
            secretId,
            keyId,
            iv: iv.value,
            ciphertext: ciphertext.value,
            authTag: authTag.value,
          });
        }
        return { ok: true, value: candidates };
      } catch (error) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: errorMessage(error) },
        };
      }
    },
  };
}

export function createPgRequestSweepLookupStore(
  rlsDb: RlsDb,
): RequestSweepLookupStore {
  return {
    async lookupRequestForWorker(
      workspaceId: WorkspaceId,
      requestId: RequestId,
    ): Promise<Result<WorkerRequestLookupRow | undefined, AuthFailure>> {
      const internal = rlsHandles.get(rlsDb);
      if (internal === undefined) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "unrecognized database handle",
          },
        };
      }
      try {
        const rows = await internal.client.begin(async (tx) => {
          await tx`set local statement_timeout = '5s'`;
          await tx`set local lock_timeout = '2s'`;
          return tx`
            select
              workspace_id,
              request_id
            from private.lookup_request_for_worker(${workspaceId}::uuid, ${requestId}::uuid)`;
        });
        const first = rows[0];
        if (first === undefined) return { ok: true, value: undefined };
        if (!isRecord(first)) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "malformed request lookup result",
            },
          };
        }
        const wsId = first.workspace_id;
        const foundRequestId = first.request_id;
        if (typeof wsId !== "string" || typeof foundRequestId !== "string") {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "unexpected request lookup column types",
            },
          };
        }
        return {
          ok: true,
          value: {
            workspaceId: wsId,
            requestId: foundRequestId,
          },
        };
      } catch (error) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: errorMessage(error) },
        };
      }
    },
  };
}

export function createPgArtefactScanLookupStore(
  rlsDb: RlsDb,
): ArtefactScanLookupStore {
  return {
    async lookupArtefactVersionForWorker(
      workspaceId: WorkspaceId,
      artefactVersionId: ArtefactVersionId,
    ): Promise<
      Result<WorkerArtefactVersionLookupRow | undefined, AuthFailure>
    > {
      const internal = rlsHandles.get(rlsDb);
      if (internal === undefined) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "unrecognized database handle",
          },
        };
      }
      try {
        const rows = await internal.client.begin(async (tx) => {
          await tx`set local statement_timeout = '5s'`;
          await tx`set local lock_timeout = '2s'`;
          return tx`
            select
              workspace_id,
              artefact_version_id
            from private.lookup_artefact_version_for_worker(${workspaceId}::uuid, ${artefactVersionId}::uuid)`;
        });
        const first = rows[0];
        if (first === undefined) return { ok: true, value: undefined };
        if (!isRecord(first)) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "malformed artefact version lookup result",
            },
          };
        }
        const wsId = first.workspace_id;
        const foundVersionId = first.artefact_version_id;
        if (typeof wsId !== "string" || typeof foundVersionId !== "string") {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "unexpected artefact version lookup column types",
            },
          };
        }
        return {
          ok: true,
          value: {
            workspaceId: wsId,
            artefactVersionId: foundVersionId,
          },
        };
      } catch (error) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: errorMessage(error) },
        };
      }
    },
  };
}

export function createPgHandoffExportLookupStore(
  rlsDb: RlsDb,
): HandoffExportLookupStore {
  return {
    async lookupHandoffExportForWorker(
      workspaceId: WorkspaceId,
      handoffExportId: HandoffExportId,
    ): Promise<Result<WorkerHandoffExportLookupRow | undefined, AuthFailure>> {
      const internal = rlsHandles.get(rlsDb);
      if (internal === undefined) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "unrecognized database handle",
          },
        };
      }
      try {
        const rows = await internal.client.begin(async (tx) => {
          await tx`set local statement_timeout = '5s'`;
          await tx`set local lock_timeout = '2s'`;
          return tx`
            select
              workspace_id,
              handoff_export_id
            from private.lookup_handoff_export_for_worker(${workspaceId}::uuid, ${handoffExportId}::uuid)`;
        });
        const first = rows[0];
        if (first === undefined) return { ok: true, value: undefined };
        if (!isRecord(first)) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "malformed handoff export lookup result",
            },
          };
        }
        const wsId = first.workspace_id;
        const foundExportId = first.handoff_export_id;
        if (typeof wsId !== "string" || typeof foundExportId !== "string") {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "unexpected handoff export lookup column types",
            },
          };
        }
        return {
          ok: true,
          value: {
            workspaceId: wsId,
            handoffExportId: foundExportId,
          },
        };
      } catch (error) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: errorMessage(error) },
        };
      }
    },
  };
}

export function createPgKnowledgeExpiryLookupStore(
  rlsDb: RlsDb,
): KnowledgeExpiryLookupStore {
  return {
    async lookupKnowledgeRequestForWorker(
      workspaceId: WorkspaceId,
      knowledgeRequestId: KnowledgeRequestId,
    ): Promise<
      Result<WorkerKnowledgeRequestLookupRow | undefined, AuthFailure>
    > {
      const internal = rlsHandles.get(rlsDb);
      if (internal === undefined) {
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "unrecognized database handle",
          },
        };
      }
      try {
        const rows = await internal.client.begin(async (tx) => {
          await tx`set local statement_timeout = '5s'`;
          await tx`set local lock_timeout = '2s'`;
          return tx`
            select
              workspace_id,
              knowledge_request_id
            from private.lookup_knowledge_request_for_worker(${workspaceId}::uuid, ${knowledgeRequestId}::uuid)`;
        });
        const first = rows[0];
        if (first === undefined) return { ok: true, value: undefined };
        if (!isRecord(first)) {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "malformed knowledge request lookup result",
            },
          };
        }
        const wsId = first.workspace_id;
        const foundRequestId = first.knowledge_request_id;
        if (typeof wsId !== "string" || typeof foundRequestId !== "string") {
          return {
            ok: false,
            error: {
              _tag: "AuthUnavailable",
              reason: "unexpected knowledge request lookup column types",
            },
          };
        }
        return {
          ok: true,
          value: {
            workspaceId: wsId,
            knowledgeRequestId: foundRequestId,
          },
        };
      } catch (error) {
        return {
          ok: false,
          error: { _tag: "AuthUnavailable", reason: errorMessage(error) },
        };
      }
    },
  };
}
export function createPgAdapterLookupStore(rlsDb: RlsDb): AdapterLookupStore {
  const internal = rlsHandles.get(rlsDb);
  function unavailable(reason: string): { ok: false; error: AuthFailure } {
    return { ok: false, error: { _tag: "AuthUnavailable", reason } };
  }
  return {
    async resolveAdapterSender(adapterId, sender) {
      if (!internal) return unavailable("unrecognized database handle");
      try {
        const [row] =
          await internal.client`select * from private.resolve_adapter_sender(${adapterId}::uuid,${sender.kind === "email" ? sender.email : null}::text,${sender.kind === "telegram" ? sender.telegramUserId : null}::bigint)`;
        if (row === undefined) return { ok: true, value: undefined };
        if (
          !isRecord(row) ||
          typeof row.workspace_id !== "string" ||
          typeof row.binding_id !== "string" ||
          typeof row.participant_id !== "string" ||
          typeof row.user_id !== "string"
        )
          return unavailable("invalid adapter sender lookup");
        return {
          ok: true,
          value: {
            workspaceId: row.workspace_id,
            bindingId: row.binding_id,
            participantId: row.participant_id,
            userId: row.user_id,
          },
        };
      } catch (error) {
        return unavailable(errorMessage(error));
      }
    },
    async lookupAdapterDeliveryForWorker(workspaceId, id) {
      if (!internal) return unavailable("unrecognized database handle");
      try {
        const [row] =
          await internal.client`select * from private.lookup_adapter_delivery_for_worker(${workspaceId}::uuid,${id}::uuid)`;
        if (row === undefined) return { ok: true, value: undefined };
        if (
          !isRecord(row) ||
          typeof row.workspace_id !== "string" ||
          typeof row.adapter_delivery_id !== "string"
        )
          return unavailable("invalid adapter delivery lookup");
        return {
          ok: true,
          value: {
            workspaceId: row.workspace_id,
            adapterDeliveryId: row.adapter_delivery_id,
          },
        };
      } catch (error) {
        return unavailable(errorMessage(error));
      }
    },
  };
}
