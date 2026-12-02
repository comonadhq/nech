import {
  isVerifiedPrincipal,
  toRlsBinding,
  type AuthFailure,
  type CredentialLookupRow,
  type CredentialLookupStore,
  type HumanLookupRow,
  type OutboxId,
  type Principal,
  type Result,
  type UserId,
  type WorkerOutboxLookupRow,
  type WorkspaceId,
} from "@nech/auth";
import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";
import { publicSchema, workspaces } from "./schema/workspaces";

export type { Principal };

export type NechDatabase = PostgresJsDatabase<typeof publicSchema>;
export type RlsTx = Parameters<Parameters<NechDatabase["transaction"]>[0]>[0];

export interface RlsDbConfig {
  readonly connectionString: string;
  readonly max?: number;
}

interface InternalRlsHandle {
  readonly db: NechDatabase;
  readonly client: Sql;
}

const rlsHandles = new WeakMap<RlsDb, InternalRlsHandle>();

export interface RlsDb {
  close(): Promise<void>;
}

export type StorageFailure = {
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

function parseStringArray(value: unknown): readonly string[] | undefined {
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
    prepare: false,
  });
  const db = drizzle(client, { schema: publicSchema });
  const handle: RlsDb = Object.freeze({
    close: async () => {
      await client.end({ timeout: 5 });
    },
  });
  rlsHandles.set(handle, { db, client });
  return handle;
}

export async function withRlsTransaction<T, E>(
  rlsDb: RlsDb,
  principal: Principal,
  run: (tx: RlsTx) => Promise<Result<T, E>>,
): Promise<Result<T, E | StorageFailure>> {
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

  try {
    const value = await internal.db.transaction(async (tx) => {
      await tx.execute(
        sql`select
          set_config('nech.workspace_id', ${binding.workspaceId}, true),
          set_config('nech.principal_kind', ${binding.principalKind}, true),
          set_config('nech.participant_id', ${binding.participantId}, true),
          set_config('nech.user_id', ${binding.userId}, true),
          set_config('nech.credential_id', ${binding.credentialId}, true),
          set_config('nech.connection_id', ${binding.connectionId}, true),
          set_config('nech.contact_id', ${binding.contactId}, true),
          set_config('nech.outbox_id', ${binding.outboxId}, true),
          set_config('nech.auth_mode', ${binding.authMode}, true)`,
      );

      switch (binding.role) {
        case "nech_tenant":
          await tx.execute(sql`set local role nech_tenant`);
          break;
        case "nech_worker":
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
      return result.value;
    });
    return { ok: true, value };
  } catch (error) {
    if (error instanceof RollbackSentinel && rolledBack !== undefined) {
      return { ok: false, error: rolledBack.error };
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

export async function bindWorkspace(
  principal: Principal,
  rlsDb?: RlsDb,
): Promise<Result<TenantProbe, StorageFailure>> {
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
      const backendPid =
        isRecord(firstPid) && typeof firstPid.pid === "number"
          ? firstPid.pid
          : isRecord(firstPid) && typeof firstPid.pid === "string"
            ? Number.parseInt(firstPid.pid, 10)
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
        return {
          ok: true,
          value: {
            workspaceId: principal.workspaceId,
            role: "nech_worker",
            backendPid,
            visibleWorkspaceIds: [],
            activePrincipal: true,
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
            principal_kind,
            scopes,
            revoked_at,
            expires_at
          from private.lookup_credential(${tokenHash})`,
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
        const principalKind = first.principal_kind;
        const scopes = parseStringArray(first.scopes);
        if (
          typeof credentialId !== "string" ||
          typeof workspaceId !== "string" ||
          typeof participantId !== "string" ||
          (connectionId !== null && typeof connectionId !== "string") ||
          (contactId !== null && typeof contactId !== "string") ||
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
        return {
          ok: true,
          value: {
            credentialId,
            workspaceId,
            participantId,
            connectionId,
            contactId,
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
        const rows = await internal.db.execute(
          sql`select
            workspace_id,
            outbox_id
          from private.lookup_outbox_for_worker(${workspaceId}::uuid, ${outboxId}::uuid)`,
        );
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
  };
}
