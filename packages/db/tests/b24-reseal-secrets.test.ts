import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  createSecretCipher,
  parseAdapterId,
  parseConnectionId,
  parseConnectionSecretId,
  parseInboundSigningSecret,
  parseSecretKeyRing,
  parseWorkspaceId,
  type Result,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  setAdapter,
  setAdapterCredential,
  setConnectionSecret,
  withRlsTransaction,
} from "@nech/db";
import { runResealSecrets } from "../../../tooling/reseal-secrets";
import { databaseUrl, withMigrationDatabase } from "./support/temp-db";
import {
  ADMIN_URL,
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "./test-env";

function must<T>(
  result: Result<
    T,
    { readonly _tag?: string; readonly reason?: string } | string
  >,
): T {
  if (!result.ok) {
    throw new Error(
      typeof result.error === "string"
        ? result.error
        : (result.error._tag ?? result.error.reason ?? "unexpected error"),
    );
  }
  return result.value;
}

function toBuffer(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  throw new Error("expected bytea buffer");
}

test("reseal-secrets reseals connection secrets and adapter credentials across tenant workspaces using only operator DB access", async () => {
  await withMigrationDatabase(async (admin, name, files, apply) => {
    for (const file of files) await apply(file);
    const workspaceA = must(parseWorkspaceId(randomUUID()));
    const workspaceB = must(parseWorkspaceId(randomUUID()));
    const userA = randomUUID();
    const userB = randomUUID();
    const ownerA = randomUUID();
    const ownerB = randomUUID();
    const agentA = randomUUID();
    const agentB = randomUUID();
    const connectionA = must(parseConnectionId(randomUUID()));
    const connectionB = must(parseConnectionId(randomUUID()));
    await admin`insert into public.workspaces(id,slug,name) values
      (${workspaceA},${"reseal-a-" + workspaceA.slice(0, 8)},'Reseal A'),
      (${workspaceB},${"reseal-b-" + workspaceB.slice(0, 8)},'Reseal B')`;
    await admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values
      (${ownerA},${workspaceA},'human','owner',${userA},'Owner A'),
      (${agentA},${workspaceA},'agent','member',null,'Agent A'),
      (${ownerB},${workspaceB},'human','owner',${userB},'Owner B'),
      (${agentB},${workspaceB},'agent','member',null,'Agent B')`;
    await admin`update public.participants set owner_participant_id = ${ownerA} where workspace_id = ${workspaceA} and id = ${agentA}`;
    await admin`update public.participants set owner_participant_id = ${ownerB} where workspace_id = ${workspaceB} and id = ${agentB}`;
    await admin`insert into public.connections(id,workspace_id,participant_id,transport,provider) values
      (${connectionA},${workspaceA},${agentA},'mcp','chatgpt'),
      (${connectionB},${workspaceB},${agentB},'mcp','chatgpt')`;

    const k1 = randomBytes(32).toString("base64");
    const k2 = randomBytes(32).toString("base64");
    const cipherK1 = createSecretCipher(
      must(
        parseSecretKeyRing({
          NECH_SECRET_ACTIVE_KEY_ID: "k1",
          NECH_SECRET_KEYS: `k1:${k1}`,
        }),
      ),
    );
    const cipherK2Only = createSecretCipher(
      must(
        parseSecretKeyRing({
          NECH_SECRET_ACTIVE_KEY_ID: "k2",
          NECH_SECRET_KEYS: `k2:${k2}`,
        }),
      ),
    );
    const rlsDb = createRlsDb({
      connectionString: databaseUrl(RUNTIME_URL, name),
      max: 2,
    });
    const jwtVerifier = createTestHumanJwtVerifier();
    const tokenA = await signHumanTestJwt(userA);
    const tokenB = await signHumanTestJwt(userB);
    const connRawA = "whsec_" + randomBytes(24).toString("hex");
    const connRawB = "whsec_" + randomBytes(24).toString("hex");
    const adapterPlainA = randomBytes(32);
    const adapterPlainB = randomBytes(32);
    try {
      const principalA = must(
        await authenticateHumanJwt(
          jwtVerifier,
          createPgCredentialLookupStore(rlsDb),
          tokenA,
          workspaceA,
        ),
      );
      const principalB = must(
        await authenticateHumanJwt(
          jwtVerifier,
          createPgCredentialLookupStore(rlsDb),
          tokenB,
          workspaceB,
        ),
      );
      const secretA = must(
        await setConnectionSecret(rlsDb, principalA, cipherK1, {
          connectionId: connectionA,
          purpose: "inbound_verify",
          secret: connRawA,
        }),
      );
      const secretB = must(
        await setConnectionSecret(rlsDb, principalB, cipherK1, {
          connectionId: connectionB,
          purpose: "inbound_verify",
          secret: connRawB,
        }),
      );
      const createAdapterWithCred = async (
        principal: typeof principalA,
        workspaceId: typeof workspaceA,
        domain: string,
        plaintext: Buffer,
      ) => {
        const adapterId = must(
          await withRlsTransaction(rlsDb, principal, async (tx) => {
            const created = await setAdapter(tx, {
              adapterId: null,
              kind: "email",
              expectedVersion: 0,
              settings: {
                displayName: "Team",
                emailFrom: `team@${domain}`,
                emailReplyDomain: domain,
              },
            });
            if (created.outcome !== "ok" || !created.adapterId) {
              return { ok: false as const, error: "adapter creation failed" };
            }
            return { ok: true as const, value: created.adapterId };
          }),
        );
        const adapterSecretId = randomUUID();
        const envelope = must(
          cipherK1.sealAdapter(plaintext, {
            workspaceId,
            adapterId: must(parseAdapterId(adapterId)),
            purpose: "resend_api_key",
            secretId: adapterSecretId,
          }),
        );
        await withRlsTransaction(rlsDb, principal, async (tx) => {
          const res = await setAdapterCredential(
            tx,
            adapterId,
            "resend_api_key",
            adapterSecretId,
            envelope,
          );
          if (res.outcome !== "ok") throw new Error("credential write failed");
          return { ok: true as const, value: undefined };
        });
        return { adapterId: must(parseAdapterId(adapterId)), adapterSecretId };
      };
      const adapterA = await createAdapterWithCred(
        principalA,
        workspaceA,
        "a.example.org",
        adapterPlainA,
      );
      const adapterB = await createAdapterWithCred(
        principalB,
        workspaceB,
        "b.example.org",
        adapterPlainB,
      );

      const operatorEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "test",
        NECH_RESTORE_ADMIN_DATABASE_URL: databaseUrl(ADMIN_URL, name),
        NECH_SECRET_ACTIVE_KEY_ID: "k2",
        NECH_SECRET_KEYS: `k1:${k1},k2:${k2}`,
      };

      let scopedDryReceipt: unknown;
      expect(
        await runResealSecrets(
          ["--workspace", workspaceA],
          operatorEnv,
          (r) => {
            scopedDryReceipt = r;
          },
        ),
      ).toBe(0);
      expect(scopedDryReceipt).toEqual({
        activeKeyId: "k2",
        workspaceId: workspaceA,
        connectionSecretIds: [secretA.secretId],
        adapterCredentialIds: [adapterA.adapterSecretId],
        resealed: { connectionSecrets: 0, adapterCredentials: 0 },
        failed: [],
      });

      let scopedApplyReceipt: unknown;
      expect(
        await runResealSecrets(
          ["--workspace", workspaceA, "--apply"],
          operatorEnv,
          (r) => {
            scopedApplyReceipt = r;
          },
        ),
      ).toBe(0);
      expect(scopedApplyReceipt).toEqual({
        activeKeyId: "k2",
        workspaceId: workspaceA,
        connectionSecretIds: [secretA.secretId],
        adapterCredentialIds: [adapterA.adapterSecretId],
        resealed: { connectionSecrets: 1, adapterCredentials: 1 },
        failed: [],
      });

      const untouchedB =
        await admin`select key_id from private.connection_secrets where id = ${secretB.secretId}::uuid`;
      expect(untouchedB[0]?.key_id).toBe("k1");

      let clusterApplyReceipt: unknown;
      expect(
        await runResealSecrets(["--apply"], operatorEnv, (r) => {
          clusterApplyReceipt = r;
        }),
      ).toBe(0);
      expect(clusterApplyReceipt).toEqual({
        activeKeyId: "k2",
        workspaceId: null,
        connectionSecretIds: [secretB.secretId],
        adapterCredentialIds: [adapterB.adapterSecretId],
        resealed: { connectionSecrets: 1, adapterCredentials: 1 },
        failed: [],
      });

      const [connRowA] =
        await admin`select key_id, iv, ciphertext, auth_tag from private.connection_secrets where id = ${secretA.secretId}::uuid`;
      expect(connRowA?.key_id).toBe("k2");
      const openedConnA = must(
        cipherK2Only.open(
          {
            keyId: "k2",
            iv: toBuffer(connRowA?.iv),
            ciphertext: toBuffer(connRowA?.ciphertext),
            authTag: toBuffer(connRowA?.auth_tag),
          },
          {
            workspaceId: workspaceA,
            connectionId: connectionA,
            purpose: "inbound_verify",
            secretId: must(parseConnectionSecretId(secretA.secretId)),
          },
        ),
      );
      expect(
        openedConnA.equals(must(parseInboundSigningSecret(connRawA))),
      ).toBe(true);

      const [adapterRowB] =
        await admin`select key_id, iv, ciphertext, auth_tag from private.adapter_credentials where id = ${adapterB.adapterSecretId}::uuid`;
      expect(adapterRowB?.key_id).toBe("k2");
      const openedAdapterB = must(
        cipherK2Only.openAdapter(
          {
            keyId: "k2",
            iv: toBuffer(adapterRowB?.iv),
            ciphertext: toBuffer(adapterRowB?.ciphertext),
            authTag: toBuffer(adapterRowB?.auth_tag),
          },
          {
            workspaceId: workspaceB,
            adapterId: adapterB.adapterId,
            purpose: "resend_api_key",
            secretId: adapterB.adapterSecretId,
          },
        ),
      );
      expect(openedAdapterB.equals(adapterPlainB)).toBe(true);

      const auditRows =
        await admin`select actor_kind, actor_participant_id, metadata
        from public.audit_events
        where workspace_id = ${workspaceA}::uuid
          and event_type = 'connection_secret.resealed'
          and entity_id = ${secretA.secretId}::uuid`;
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]?.actor_kind).toBe("system_worker");
      expect(auditRows[0]?.actor_participant_id).toBeNull();
      expect(auditRows[0]?.metadata).toEqual({
        connectionId: connectionA,
        fromKeyId: "k1",
        toKeyId: "k2",
      });

      let secondReceipt: unknown;
      expect(
        await runResealSecrets(["--apply"], operatorEnv, (r) => {
          secondReceipt = r;
        }),
      ).toBe(0);
      expect(secondReceipt).toEqual({
        activeKeyId: "k2",
        workspaceId: null,
        connectionSecretIds: [],
        adapterCredentialIds: [],
        resealed: { connectionSecrets: 0, adapterCredentials: 0 },
        failed: [],
      });
    } finally {
      await rlsDb.close();
    }
  });
}, 30000);

test("reseal-secrets excludes expired secrets, skips mid-run expiry, and isolates undecryptable rows", async () => {
  await withMigrationDatabase(async (admin, name, files, apply) => {
    for (const file of files) await apply(file);
    const workspaceId = must(parseWorkspaceId(randomUUID()));
    const userId = randomUUID();
    const ownerId = randomUUID();
    const agentId = randomUUID();
    const connectionId = must(parseConnectionId(randomUUID()));
    const connectionId2 = must(parseConnectionId(randomUUID()));
    const connectionId3 = must(parseConnectionId(randomUUID()));
    await admin`insert into public.workspaces(id,slug,name) values (${workspaceId},${"reseal-exp-" + workspaceId.slice(0, 8)},'Reseal Exp')`;
    await admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values
      (${ownerId},${workspaceId},'human','owner',${userId},'Owner'),
      (${agentId},${workspaceId},'agent','member',null,'Agent')`;
    await admin`update public.participants set owner_participant_id = ${ownerId} where workspace_id = ${workspaceId} and id = ${agentId}`;
    await admin`insert into public.connections(id,workspace_id,participant_id,transport,provider) values
      (${connectionId},${workspaceId},${agentId},'mcp','chatgpt'),
      (${connectionId2},${workspaceId},${agentId},'mcp','chatgpt'),
      (${connectionId3},${workspaceId},${agentId},'mcp','chatgpt')`;

    const k0 = randomBytes(32).toString("base64");
    const k1 = randomBytes(32).toString("base64");
    const k2 = randomBytes(32).toString("base64");
    const cipherK0 = createSecretCipher(
      must(
        parseSecretKeyRing({
          NECH_SECRET_ACTIVE_KEY_ID: "k0",
          NECH_SECRET_KEYS: `k0:${k0}`,
        }),
      ),
    );
    const cipherK1 = createSecretCipher(
      must(
        parseSecretKeyRing({
          NECH_SECRET_ACTIVE_KEY_ID: "k1",
          NECH_SECRET_KEYS: `k1:${k1}`,
        }),
      ),
    );
    const rlsDb = createRlsDb({
      connectionString: databaseUrl(RUNTIME_URL, name),
      max: 2,
    });
    const baseVerifier = createTestHumanJwtVerifier();
    const token = await signHumanTestJwt(userId);
    try {
      const owner = must(
        await authenticateHumanJwt(
          baseVerifier,
          createPgCredentialLookupStore(rlsDb),
          token,
          workspaceId,
        ),
      );
      const retiredKeySecret = must(
        await setConnectionSecret(rlsDb, owner, cipherK0, {
          connectionId: connectionId3,
          purpose: "inbound_verify",
          secret: "whsec_" + randomBytes(24).toString("hex"),
        }),
      );
      const alreadyExpired = must(
        await setConnectionSecret(rlsDb, owner, cipherK1, {
          connectionId,
          purpose: "inbound_verify",
          secret: "whsec_" + randomBytes(24).toString("hex"),
        }),
      );
      const expiresMidRun = must(
        await setConnectionSecret(rlsDb, owner, cipherK1, {
          connectionId: connectionId2,
          purpose: "inbound_verify",
          secret: "whsec_" + randomBytes(24).toString("hex"),
        }),
      );
      const liveSecret = must(
        await setConnectionSecret(rlsDb, owner, cipherK1, {
          connectionId,
          purpose: "outbound_sign",
        }),
      );
      await admin`update private.connection_secrets
        set not_after = now() - interval '5 minutes', revoked_at = null
        where id = ${alreadyExpired.secretId}::uuid`;
      await admin`update private.connection_secrets
        set not_after = now() + interval '10 minutes', revoked_at = null
        where id = ${expiresMidRun.secretId}::uuid`;

      const operatorEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "test",
        NECH_RESTORE_ADMIN_DATABASE_URL: databaseUrl(ADMIN_URL, name),
        NECH_SECRET_ACTIVE_KEY_ID: "k2",
        NECH_SECRET_KEYS: `k1:${k1},k2:${k2}`,
      };

      let dryReceipt: unknown;
      expect(
        await runResealSecrets(
          ["--workspace", workspaceId],
          operatorEnv,
          (r) => {
            dryReceipt = r;
          },
        ),
      ).toBe(0);
      expect(dryReceipt).toEqual({
        activeKeyId: "k2",
        workspaceId,
        connectionSecretIds: [
          retiredKeySecret.secretId,
          expiresMidRun.secretId,
          liveSecret.secretId,
        ],
        adapterCredentialIds: [],
        resealed: { connectionSecrets: 0, adapterCredentials: 0 },
        failed: [],
      });

      let applyReceipt: unknown;
      expect(
        await runResealSecrets(
          ["--workspace", workspaceId, "--apply"],
          operatorEnv,
          (r) => {
            applyReceipt = r;
          },
          {
            beforeApply: async () => {
              await admin`update private.connection_secrets
                set not_after = now() - interval '1 second'
                where id = ${expiresMidRun.secretId}::uuid`;
            },
          },
        ),
      ).toBe(1);
      expect(applyReceipt).toEqual({
        activeKeyId: "k2",
        workspaceId,
        connectionSecretIds: [
          retiredKeySecret.secretId,
          expiresMidRun.secretId,
          liveSecret.secretId,
        ],
        adapterCredentialIds: [],
        resealed: { connectionSecrets: 1, adapterCredentials: 0 },
        failed: [
          {
            kind: "connection_secret",
            id: retiredKeySecret.secretId,
            reason: "unknown decryption key id",
          },
        ],
      });
      const liveRows =
        await admin`select key_id from private.connection_secrets where id = ${liveSecret.secretId}::uuid`;
      expect(liveRows[0]?.key_id).toBe("k2");
    } finally {
      await rlsDb.close();
    }
  });
}, 30000);
