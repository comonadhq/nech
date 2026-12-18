import { parseArgs } from "node:util";
import {
  createSecretCipher,
  MAX_SIGNING_SECRET_BYTES,
  MIN_SIGNING_SECRET_BYTES,
  parseAdapterId,
  parseConnectionId,
  parseConnectionSecretId,
  parseSecretKeyRing,
  parseWorkspaceId,
  SECRET_AUTH_TAG_BYTES,
  SECRET_IV_BYTES,
  SECRET_KEY_ID_PATTERN,
  type AdapterSecretPurpose,
  type SecretPurpose,
  type WorkspaceId,
} from "@nech/auth";
import { validateResidency } from "@nech/runtime";
import postgres from "postgres";

export interface ResealOptions {
  readonly apply: boolean;
  readonly workspaceId: WorkspaceId | undefined;
}

export interface ResealHooks {
  readonly beforeApply?: () => Promise<void>;
}

export interface ResealFailureEntry {
  readonly kind: "connection_secret" | "adapter_credential";
  readonly id: string;
  readonly reason: string;
}

export function parseResealOptions(args: string[]): ResealOptions {
  const { values } = parseArgs({
    args,
    options: {
      apply: { type: "boolean", default: false },
      workspace: { type: "string" },
    },
  });
  if (values.workspace === undefined) {
    return { apply: values.apply, workspaceId: undefined };
  }
  const workspace = parseWorkspaceId(values.workspace);
  if (!workspace.ok) {
    throw new Error("invalid --workspace");
  }
  return { apply: values.apply, workspaceId: workspace.value };
}

function isSecretPurpose(value: unknown): value is SecretPurpose {
  return value === "inbound_verify" || value === "outbound_sign";
}

function isAdapterSecretPurpose(value: unknown): value is AdapterSecretPurpose {
  return (
    value === "resend_api_key" ||
    value === "resend_webhook_secret" ||
    value === "telegram_bot_token" ||
    value === "telegram_secret_token" ||
    value === "reply_token_key"
  );
}

function parseBytea(value: unknown): Buffer | undefined {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string" && /^\\x(?:[0-9a-fA-F]{2})*$/.test(value)) {
    return Buffer.from(value.slice(2), "hex");
  }
  return undefined;
}

function validEnvelopeSizes(envelope: {
  readonly keyId: string;
  readonly iv: Buffer;
  readonly ciphertext: Buffer;
  readonly authTag: Buffer;
}): boolean {
  return (
    SECRET_KEY_ID_PATTERN.test(envelope.keyId) &&
    envelope.iv.length === SECRET_IV_BYTES &&
    envelope.ciphertext.length >= MIN_SIGNING_SECRET_BYTES &&
    envelope.ciphertext.length <= MAX_SIGNING_SECRET_BYTES &&
    envelope.authTag.length === SECRET_AUTH_TAG_BYTES
  );
}

export async function runResealSecrets(
  args: string[],
  env: NodeJS.ProcessEnv,
  print: (receipt: unknown) => void,
  hooks?: ResealHooks,
): Promise<number> {
  const options = parseResealOptions(args);
  const residency = validateResidency(env);
  if (!residency.ok) {
    throw new Error(
      `Residency violation for ${residency.error.setting}: ${residency.error.reason}`,
    );
  }
  const ring = parseSecretKeyRing(env);
  if (!ring.ok) throw new Error(ring.error.reason);
  const cipher = createSecretCipher(ring.value);
  const adminUrl = env.NECH_RESTORE_ADMIN_DATABASE_URL?.trim();
  if (!adminUrl) {
    throw new Error("NECH_RESTORE_ADMIN_DATABASE_URL is required");
  }
  const admin = postgres(adminUrl, { max: 1 });
  try {
    const listed = await admin.begin(
      "isolation level repeatable read read only",
      async (tx) => {
        const [session] = await tx`select current_user as role`;
        if (session?.role !== "postgres") {
          throw new Error("reseal requires the postgres role");
        }
        const connections =
          options.workspaceId !== undefined
            ? await tx`select id from private.connection_secrets
                where workspace_id = ${options.workspaceId}::uuid
                  and revoked_at is null
                  and (not_after is null or not_after > now())
                  and key_id <> ${cipher.activeKeyId}
                order by created_at asc, id asc`
            : await tx`select id from private.connection_secrets
                where revoked_at is null
                  and (not_after is null or not_after > now())
                  and key_id <> ${cipher.activeKeyId}
                order by created_at asc, id asc`;
        const adapters =
          options.workspaceId !== undefined
            ? await tx`select id from private.adapter_credentials
                where workspace_id = ${options.workspaceId}::uuid
                  and revoked_at is null
                  and key_id <> ${cipher.activeKeyId}
                order by created_at asc, id asc`
            : await tx`select id from private.adapter_credentials
                where revoked_at is null
                  and key_id <> ${cipher.activeKeyId}
                order by created_at asc, id asc`;
        return {
          connectionSecretIds: connections.map((row) => String(row.id)),
          adapterCredentialIds: adapters.map((row) => String(row.id)),
        };
      },
    );

    if (!options.apply) {
      print({
        activeKeyId: cipher.activeKeyId,
        workspaceId: options.workspaceId ?? null,
        connectionSecretIds: listed.connectionSecretIds,
        adapterCredentialIds: listed.adapterCredentialIds,
        resealed: { connectionSecrets: 0, adapterCredentials: 0 },
        failed: [],
      });
      return 0;
    }

    if (hooks?.beforeApply) {
      await hooks.beforeApply();
    }

    let resealedConnections = 0;
    let resealedAdapters = 0;
    const failed: ResealFailureEntry[] = [];

    for (const rawId of listed.connectionSecretIds) {
      const secretId = parseConnectionSecretId(rawId);
      if (!secretId.ok) {
        failed.push({
          kind: "connection_secret",
          id: rawId,
          reason: "invalid connection secret id",
        });
        continue;
      }
      const outcome = await admin.begin(async (tx) => {
        const [session] = await tx`select current_user as role`;
        if (session?.role !== "postgres") {
          throw new Error("reseal requires the postgres role");
        }
        const [lookup] =
          options.workspaceId !== undefined
            ? await tx`select workspace_id, connection_id
                from private.connection_secrets
                where workspace_id = ${options.workspaceId}::uuid
                  and id = ${secretId.value}::uuid`
            : await tx`select workspace_id, connection_id
                from private.connection_secrets
                where id = ${secretId.value}::uuid`;
        if (
          !lookup ||
          typeof lookup.workspace_id !== "string" ||
          typeof lookup.connection_id !== "string"
        ) {
          return { _tag: "skipped" as const };
        }
        await tx`select 1 from public.connections
          where workspace_id = ${lookup.workspace_id}::uuid
            and id = ${lookup.connection_id}::uuid
          for share`;
        const [row] = await tx`select
            id,
            workspace_id,
            connection_id,
            purpose,
            key_id,
            iv,
            ciphertext,
            auth_tag,
            revoked_at,
            (not_after is null or not_after > pg_catalog.clock_timestamp()) as is_live
          from private.connection_secrets
          where workspace_id = ${lookup.workspace_id}::uuid
            and id = ${secretId.value}::uuid
          for no key update`;
        if (
          !row ||
          row.revoked_at !== null ||
          row.is_live !== true ||
          typeof row.key_id !== "string" ||
          row.key_id === cipher.activeKeyId
        ) {
          return { _tag: "skipped" as const };
        }
        const workspaceId = parseWorkspaceId(String(row.workspace_id));
        const connectionId = parseConnectionId(String(row.connection_id));
        const iv = parseBytea(row.iv);
        const ciphertext = parseBytea(row.ciphertext);
        const authTag = parseBytea(row.auth_tag);
        if (
          !workspaceId.ok ||
          !connectionId.ok ||
          !isSecretPurpose(row.purpose) ||
          !iv ||
          !ciphertext ||
          !authTag
        ) {
          return {
            _tag: "failed" as const,
            reason: "corrupt connection secret envelope",
          };
        }
        const opened = cipher.open(
          { keyId: row.key_id, iv, ciphertext, authTag },
          {
            workspaceId: workspaceId.value,
            connectionId: connectionId.value,
            purpose: row.purpose,
            secretId: secretId.value,
          },
        );
        if (!opened.ok) {
          return { _tag: "failed" as const, reason: opened.error.reason };
        }
        let resealed: ReturnType<typeof cipher.seal>;
        try {
          resealed = cipher.seal(opened.value, {
            workspaceId: workspaceId.value,
            connectionId: connectionId.value,
            purpose: row.purpose,
            secretId: secretId.value,
            keyId: cipher.activeKeyId,
          });
        } finally {
          opened.value.fill(0);
        }
        if (!resealed.ok) {
          return { _tag: "failed" as const, reason: resealed.error.reason };
        }
        if (
          resealed.value.keyId === row.key_id ||
          !validEnvelopeSizes(resealed.value)
        ) {
          return {
            _tag: "failed" as const,
            reason: "invalid resealed connection secret envelope",
          };
        }
        const updated = await tx`update private.connection_secrets
          set key_id = ${resealed.value.keyId},
              iv = decode(${resealed.value.iv.toString("hex")}, 'hex'),
              ciphertext = decode(${resealed.value.ciphertext.toString("hex")}, 'hex'),
              auth_tag = decode(${resealed.value.authTag.toString("hex")}, 'hex')
          where workspace_id = ${workspaceId.value}::uuid
            and id = ${secretId.value}::uuid
            and key_id = ${row.key_id}
            and revoked_at is null
            and (not_after is null or not_after > pg_catalog.clock_timestamp())
          returning id`;
        if (updated.length !== 1) {
          return { _tag: "skipped" as const };
        }
        await tx`insert into public.audit_events (
            workspace_id,
            actor_kind,
            actor_participant_id,
            event_type,
            entity_type,
            entity_id,
            metadata
          ) values (
            ${workspaceId.value}::uuid,
            'system_worker',
            null,
            'connection_secret.resealed',
            'connection_secret',
            ${secretId.value}::uuid,
            pg_catalog.jsonb_build_object(
              'connectionId', ${connectionId.value}::text,
              'fromKeyId', ${row.key_id}::text,
              'toKeyId', ${resealed.value.keyId}::text
            )
          )`;
        return { _tag: "resealed" as const };
      });
      if (outcome._tag === "resealed") {
        resealedConnections++;
      } else if (outcome._tag === "failed") {
        failed.push({
          kind: "connection_secret",
          id: rawId,
          reason: outcome.reason,
        });
      }
    }

    for (const rawId of listed.adapterCredentialIds) {
      const outcome = await admin.begin(async (tx) => {
        const [session] = await tx`select current_user as role`;
        if (session?.role !== "postgres") {
          throw new Error("reseal requires the postgres role");
        }
        const [row] =
          options.workspaceId !== undefined
            ? await tx`select
                id,
                workspace_id,
                adapter_id,
                purpose,
                key_id,
                iv,
                ciphertext,
                auth_tag,
                revoked_at
              from private.adapter_credentials
              where workspace_id = ${options.workspaceId}::uuid
                and id = ${rawId}::uuid
              for update`
            : await tx`select
                id,
                workspace_id,
                adapter_id,
                purpose,
                key_id,
                iv,
                ciphertext,
                auth_tag,
                revoked_at
              from private.adapter_credentials
              where id = ${rawId}::uuid
              for update`;
        if (
          !row ||
          row.revoked_at !== null ||
          typeof row.key_id !== "string" ||
          row.key_id === cipher.activeKeyId
        ) {
          return { _tag: "skipped" as const };
        }
        const workspaceId = parseWorkspaceId(String(row.workspace_id));
        const adapterId = parseAdapterId(String(row.adapter_id));
        const iv = parseBytea(row.iv);
        const ciphertext = parseBytea(row.ciphertext);
        const authTag = parseBytea(row.auth_tag);
        if (
          !workspaceId.ok ||
          !adapterId.ok ||
          !isAdapterSecretPurpose(row.purpose) ||
          !iv ||
          !ciphertext ||
          !authTag
        ) {
          return {
            _tag: "failed" as const,
            reason: "corrupt adapter credential envelope",
          };
        }
        const adapterExists = await tx`select 1 from public.adapters
          where workspace_id = ${workspaceId.value}::uuid
            and id = ${adapterId.value}::uuid
          for share`;
        if (adapterExists.length !== 1) {
          return { _tag: "skipped" as const };
        }
        const resealed = cipher.resealAdapter(
          { keyId: row.key_id, iv, ciphertext, authTag },
          {
            workspaceId: workspaceId.value,
            adapterId: adapterId.value,
            purpose: row.purpose,
            secretId: rawId,
          },
        );
        if (!resealed.ok) {
          return { _tag: "failed" as const, reason: resealed.error.reason };
        }
        if (
          resealed.value.keyId === row.key_id ||
          !validEnvelopeSizes(resealed.value)
        ) {
          return {
            _tag: "failed" as const,
            reason: "invalid resealed adapter credential envelope",
          };
        }
        const updated = await tx`update private.adapter_credentials
          set key_id = ${resealed.value.keyId},
              iv = decode(${resealed.value.iv.toString("hex")}, 'hex'),
              ciphertext = decode(${resealed.value.ciphertext.toString("hex")}, 'hex'),
              auth_tag = decode(${resealed.value.authTag.toString("hex")}, 'hex')
          where workspace_id = ${workspaceId.value}::uuid
            and id = ${rawId}::uuid
            and key_id = ${row.key_id}
            and revoked_at is null
          returning id`;
        if (updated.length !== 1) {
          return { _tag: "skipped" as const };
        }
        return { _tag: "resealed" as const };
      });
      if (outcome._tag === "resealed") {
        resealedAdapters++;
      } else if (outcome._tag === "failed") {
        failed.push({
          kind: "adapter_credential",
          id: rawId,
          reason: outcome.reason,
        });
      }
    }

    print({
      activeKeyId: cipher.activeKeyId,
      workspaceId: options.workspaceId ?? null,
      connectionSecretIds: listed.connectionSecretIds,
      adapterCredentialIds: listed.adapterCredentialIds,
      resealed: {
        connectionSecrets: resealedConnections,
        adapterCredentials: resealedAdapters,
      },
      failed,
    });
    return failed.length === 0 ? 0 : 1;
  } finally {
    await admin.end();
  }
}

if (import.meta.main) {
  try {
    process.exitCode = await runResealSecrets(
      process.argv.slice(2),
      process.env,
      (receipt) => console.log(JSON.stringify(receipt)),
    );
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "secret reseal failed",
    );
    process.exitCode = 1;
  }
}
