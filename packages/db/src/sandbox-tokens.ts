import { generateSandboxToken, type Result } from "@nech/auth";
import { sql } from "drizzle-orm";
import type { ConnectionAdminFailure } from "./connections";
import {
  isRecord,
  parseStringArray,
  parseOptionalDate,
  type RlsTx,
  type StorageFailure,
} from "./rls";

type Failure = ConnectionAdminFailure | StorageFailure;
function refusal(outcome: unknown): Result<never, Failure> {
  switch (outcome) {
    case "forbidden":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "Sandbox access denied" },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "Check the channels, permissions, duration and label",
        },
      };
    case "conflict":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "Revoke an active sandbox token before creating another",
        },
      };
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "Invalid sandbox token response",
        },
      };
  }
}

function metadata(row: Readonly<Record<string, unknown>>) {
  const created = parseOptionalDate(row.created_at),
    expires = parseOptionalDate(row.expires_at);
  if (
    !created.ok ||
    !created.value ||
    !expires.ok ||
    !expires.value ||
    typeof row.credential_id !== "string" ||
    typeof row.connection_id !== "string" ||
    typeof row.participant_id !== "string"
  )
    return;
  return {
    credentialId: row.credential_id,
    connectionId: row.connection_id,
    participantId: row.participant_id,
    createdAt: created.value.toISOString(),
    expiresAt: expires.value.toISOString(),
  };
}

export async function createSandboxTokenInTx(
  tx: RlsTx,
  input: {
    readonly connectionId?: string;
    readonly allowedConversationIds: readonly string[];
    readonly scopes: readonly string[];
    readonly ttlSeconds?: number;
    readonly label?: string;
  },
) {
  const token = generateSandboxToken();
  const [row] = await tx.execute(sql`select * from private.create_sandbox_token(
 ${input.connectionId ?? null}::uuid,${"{" + input.allowedConversationIds.join(",") + "}"}::uuid[],
 ${"{" + input.scopes.join(",") + "}"}::text[],${input.ttlSeconds ?? 3600}::integer,${input.label ?? null},${token.tokenHash})`);
  if (!isRecord(row) || row.outcome !== "ok") return refusal(row?.outcome);
  const fields = metadata(row);
  if (!fields) return refusal(null);
  return {
    ok: true,
    value: {
      ...fields,
      label: input.label ?? null,
      scopes: input.scopes,
      allowedConversationIds: input.allowedConversationIds,
      token: token.rawToken,
      tokenPrefix: "nech_sbx_",
    },
  } as const;
}

export async function listSandboxTokensInTx(
  tx: RlsTx,
  input: { readonly connectionId?: string; readonly includeInactive?: boolean },
) {
  const rows = await tx.execute(
    sql`select * from private.list_sandbox_tokens(${input.connectionId ?? null}::uuid,${input.includeInactive ?? false})`,
  );
  const items = [];
  for (const row of rows) {
    if (row.outcome !== "ok") return refusal(row.outcome);
    const fields = metadata(row),
      scopes = parseStringArray(row.scopes),
      ids = parseStringArray(row.allowed_conversation_ids),
      revoked = parseOptionalDate(row.revoked_at);
    if (
      !fields ||
      !scopes ||
      !ids ||
      !revoked.ok ||
      typeof row.active !== "boolean" ||
      (row.label !== null && typeof row.label !== "string")
    )
      return refusal(null);
    items.push({
      ...fields,
      scopes,
      allowedConversationIds: ids,
      label: row.label,
      active: row.active,
      revokedAt: revoked.value?.toISOString() ?? null,
    });
  }
  return { ok: true, value: { items } } as const;
}

export async function revokeSandboxTokenInTx(
  tx: RlsTx,
  input: { readonly credentialId: string },
) {
  const [row] = await tx.execute(
    sql`select outcome from private.revoke_sandbox_token(${input.credentialId}::uuid)`,
  );
  return row?.outcome === "ok"
    ? ({ ok: true, value: { credentialId: input.credentialId } } as const)
    : refusal(row?.outcome);
}
