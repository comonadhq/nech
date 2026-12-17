import { parseArgs } from "node:util";
import {
  authenticateHumanJwt,
  createSecretCipher,
  parseConnectionSecretId,
  parseSecretKeyRing,
  parseWorkspaceId,
  type HumanJwtVerifier,
  type WorkspaceId,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  resealAdapterCredential,
  resealConnectionSecret,
} from "@nech/db";
import { validateResidency } from "@nech/runtime";
import postgres from "postgres";
import { createJoseJwtVerifier } from "../apps/api/src/auth";

export interface ResealOptions {
  readonly apply: boolean;
  readonly workspaceId: WorkspaceId;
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
    throw new Error("--workspace is required");
  }
  const workspace = parseWorkspaceId(values.workspace);
  if (!workspace.ok) {
    throw new Error("invalid --workspace");
  }
  return { apply: values.apply, workspaceId: workspace.value };
}

function buildJwtVerifier(env: NodeJS.ProcessEnv): HumanJwtVerifier {
  const issuer = env.SUPABASE_JWT_ISSUER ?? "http://127.0.0.1:55321/auth/v1";
  const audience = env.SUPABASE_JWT_AUDIENCE ?? "authenticated";
  const jwksUrl = env.SUPABASE_JWKS_URL?.trim();
  const hs256Secret = env.SUPABASE_JWT_SECRET?.trim();
  if (jwksUrl) {
    return createJoseJwtVerifier({
      mode: "jwks-url",
      jwksUrl,
      issuer,
      audience,
    });
  }
  if (hs256Secret) {
    return createJoseJwtVerifier({
      mode: "hs256",
      hs256Secret,
      issuer,
      audience,
    });
  }
  return createJoseJwtVerifier({
    mode: "jwks-url",
    jwksUrl: `${issuer}/.well-known/jwks.json`,
    issuer,
    audience,
  });
}

export async function runResealSecrets(
  args: string[],
  env: NodeJS.ProcessEnv,
  print: (receipt: unknown) => void,
  jwtVerifier?: HumanJwtVerifier,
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
  let connectionSecretIds: string[];
  let adapterCredentialIds: string[];
  try {
    const listed = await admin.begin(
      "isolation level repeatable read read only",
      async (tx) => {
        const [session] = await tx`select current_user as role`;
        if (session?.role !== "postgres") {
          throw new Error("reseal listing requires the postgres role");
        }
        const connections = await tx`select id from private.connection_secrets
          where workspace_id = ${options.workspaceId}::uuid
            and revoked_at is null
            and (not_after is null or not_after > now())
            and key_id <> ${cipher.activeKeyId}
          order by created_at asc, id asc`;
        const adapters = await tx`select id from private.adapter_credentials
          where workspace_id = ${options.workspaceId}::uuid
            and revoked_at is null
            and key_id <> ${cipher.activeKeyId}
          order by created_at asc, id asc`;
        return {
          connectionSecretIds: connections.map((row) => String(row.id)),
          adapterCredentialIds: adapters.map((row) => String(row.id)),
        };
      },
    );
    connectionSecretIds = listed.connectionSecretIds;
    adapterCredentialIds = listed.adapterCredentialIds;
  } finally {
    await admin.end();
  }

  if (!options.apply) {
    print({
      activeKeyId: cipher.activeKeyId,
      workspaceId: options.workspaceId,
      connectionSecretIds,
      adapterCredentialIds,
      resealed: { connectionSecrets: 0, adapterCredentials: 0 },
    });
    return 0;
  }

  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  const token = env.NECH_TOKEN?.trim();
  if (!token) throw new Error("NECH_TOKEN is required");

  const rlsDb = createRlsDb({ connectionString: databaseUrl, max: 2 });
  try {
    const auth = await authenticateHumanJwt(
      jwtVerifier ?? buildJwtVerifier(env),
      createPgCredentialLookupStore(rlsDb),
      token,
      options.workspaceId,
    );
    if (!auth.ok) throw new Error(`authentication failed: ${auth.error._tag}`);
    let resealedConnections = 0;
    for (const rawId of connectionSecretIds) {
      const secretId = parseConnectionSecretId(rawId);
      if (!secretId.ok) throw new Error("invalid connection secret id");
      const result = await resealConnectionSecret(rlsDb, auth.value, cipher, {
        secretId: secretId.value,
      });
      if (!result.ok) {
        if (
          result.error._tag === "Conflict" ||
          result.error._tag === "SecretUnavailable"
        ) {
          continue;
        }
        throw new Error(
          `connection secret reseal failed: ${result.error._tag}`,
        );
      }
      resealedConnections++;
    }
    let resealedAdapters = 0;
    for (const secretId of adapterCredentialIds) {
      const result = await resealAdapterCredential(rlsDb, auth.value, cipher, {
        secretId,
      });
      if (!result.ok) {
        if (
          result.error._tag === "Conflict" ||
          result.error._tag === "SecretUnavailable"
        ) {
          continue;
        }
        throw new Error(
          `adapter credential reseal failed: ${result.error._tag}`,
        );
      }
      resealedAdapters++;
    }
    print({
      activeKeyId: cipher.activeKeyId,
      workspaceId: options.workspaceId,
      connectionSecretIds,
      adapterCredentialIds,
      resealed: {
        connectionSecrets: resealedConnections,
        adapterCredentials: resealedAdapters,
      },
    });
    return 0;
  } finally {
    await rlsDb.close();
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
