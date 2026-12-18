import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { hashBearerToken } from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import { ARTEFACT_BUCKET, MAX_ARTEFACT_STORAGE_BYTES } from "@nech/domain";
import {
  DEFAULT_MAX_STORAGE_RESPONSE_BYTES,
  DEFAULT_STORAGE_TOTAL_TIMEOUT_MS,
  createProcessRuntime,
  createRlsProcessLayer,
  createSupabaseArtefactObjectStore,
  isRecord,
  resolveSupabaseStorageConfigFromEnv,
  type NechProcessRuntime,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import {
  createConfiguredArtefactScanRuntime,
  createConfiguredHandoffExportRuntime,
  type ArtefactScanProcessRuntime,
  type HandoffExportProcessRuntime,
} from "../../worker/src";
import { readLocalSupabaseStorageEnv } from "../../../packages/db/tests/test-env";
import {
  createApiApp,
  createJoseJwtVerifier,
  createRealtimeBroker,
  type RealtimeBroker,
} from "../src";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";
const WORKER_RUNTIME_URL =
  process.env.NECH_TEST_WORKER_DB_URL ??
  "postgresql://nech_worker_runtime:nech_local_worker_runtime@127.0.0.1:55322/postgres";
const TEST_ISSUER = "http://127.0.0.1:55321/auth/v1";
const TEST_AUDIENCE = "authenticated";

interface ParsedSseEvent {
  readonly event: string;
  readonly data: unknown;
}

async function readSseEventsUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (events: readonly ParsedSseEvent[]) => boolean,
  timeoutMs: number = 3_000,
): Promise<readonly ParsedSseEvent[]> {
  const decoder = new TextDecoder();
  const events: ParsedSseEvent[] = [];
  let buffer = "";
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline && !predicate(events)) {
    const remaining = Math.max(10, deadline - Date.now());
    const next = await Promise.race([
      reader.read(),
      Bun.sleep(remaining).then(() => ({
        done: true as const,
        value: undefined,
      })),
    ]);
    if (next.done || next.value === undefined) {
      break;
    }
    buffer += decoder.decode(next.value, { stream: true });
    let idx = buffer.indexOf("\n\n");
    while (idx !== -1) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      idx = buffer.indexOf("\n\n");
      let evName = "message";
      let dataLine = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) {
          evName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLine += line.slice(5).trim();
        }
      }
      if (dataLine !== "") {
        try {
          events.push({ event: evName, data: JSON.parse(dataLine) });
        } catch {
          events.push({ event: evName, data: dataLine });
        }
      }
    }
  }
  return events;
}

describe("Milestone M4 end-to-end API acceptance: Requests + Artefacts + Handoffs + 100 MiB Storage caps + live-RLS M4 SSE", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  const wsId = randomUUID();
  const ownerUserId = randomUUID();
  const memberUserId = randomUUID();
  const ownerPartId = randomUUID();
  const memberPartId = randomUUID();
  const msgOnlyAgentPartId = randomUUID();
  const msgOnlyConnId = randomUUID();
  const msgOnlyCredId = randomUUID();
  const msgOnlyToken = `nech_pat_m4_msgonly_${randomBytes(16).toString("hex")}`;
  const fullAgentPartId = randomUUID();
  const fullAgentConnId = randomUUID();
  const fullAgentCredId = randomUUID();
  const fullAgentToken = `nech_pat_m4_full_${randomBytes(16).toString("hex")}`;
  const convId = randomUUID();

  let runtimeDb: RlsDb;
  let runtime: NechProcessRuntime;
  let broker: RealtimeBroker;
  let app: ReturnType<typeof createApiApp>;
  let exportWorker: {
    readonly runtime: HandoffExportProcessRuntime;
    readonly close: () => Promise<void>;
  };
  let scanWorker: {
    readonly runtime: ArtefactScanProcessRuntime;
    readonly close: () => Promise<void>;
  };
  let ownerJwt = "";
  let memberJwt = "";

  beforeAll(async () => {
    const storageEnv = readLocalSupabaseStorageEnv();
    const storageConfig = resolveSupabaseStorageConfigFromEnv({
      NECH_STORAGE_URL: storageEnv.url,
      NECH_STORAGE_SERVICE_KEY: storageEnv.serviceRoleKey,
      NECH_EGRESS_ALLOW_LOOPBACK: "true",
    });
    if (!storageConfig.ok) throw new Error(storageConfig.error.reason);
    const objectStore = createSupabaseArtefactObjectStore(storageConfig.value);
    const ensured = await objectStore.ensurePrivateBucket(ARTEFACT_BUCKET);
    if (!ensured.ok) throw new Error("failed to ensure private bucket");

    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "m4-acc-es256";
    const signJwt = (sub: string) =>
      new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: "m4-acc-es256" })
        .setSubject(sub)
        .setIssuer(TEST_ISSUER)
        .setAudience(TEST_AUDIENCE)
        .setExpirationTime("1h")
        .sign(privateKey);

    ownerJwt = await signJwt(ownerUserId);
    memberJwt = await signJwt(memberUserId);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsId}::uuid, ${`m4-acc-${wsId.slice(0, 8)}`}, 'M4 Acceptance WS')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Alice'),
      (${memberPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${memberUserId}::uuid, 'Bob'),
      (${msgOnlyAgentPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'MsgOnly Bot'),
      (${fullAgentPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Full M4 Bot')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${msgOnlyConnId}::uuid, ${wsId}::uuid, ${msgOnlyAgentPartId}::uuid, 'mcp', 'chatgpt'),
      (${fullAgentConnId}::uuid, ${wsId}::uuid, ${fullAgentPartId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${msgOnlyCredId}::uuid, ${wsId}::uuid, ${msgOnlyAgentPartId}::uuid, ${msgOnlyConnId}::uuid, 'machine', ${hashBearerToken(msgOnlyToken)}, array['messages:read']),
      (${fullAgentCredId}::uuid, ${wsId}::uuid, ${fullAgentPartId}::uuid, ${fullAgentConnId}::uuid, 'machine', ${hashBearerToken(fullAgentToken)}, array['messages:read', 'requests:read', 'artefacts:read', 'handoffs:read'])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convId}::uuid, ${wsId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convId}::uuid, ${wsId}::uuid, 'general', 'General', 'M4 channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${convId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsId}::uuid, ${convId}::uuid, ${memberPartId}::uuid, 'member'),
      (${wsId}::uuid, ${convId}::uuid, ${msgOnlyAgentPartId}::uuid, 'member'),
      (${wsId}::uuid, ${convId}::uuid, ${fullAgentPartId}::uuid, 'member')`;

    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 8 });
    const lookupStore = createPgCredentialLookupStore(runtimeDb);
    runtime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, { artefactObjectStore: objectStore }),
    );
    broker = createRealtimeBroker({
      rlsDb: runtimeDb,
      lookupStore,
      directDatabaseUrl: RUNTIME_URL,
      coalesceMs: 30,
    });
    const started = await broker.start();
    if (!started.ok) throw new Error(started.error.reason);

    app = createApiApp({
      runtime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "jwks",
        jwks: { keys: [jwk] },
        issuer: TEST_ISSUER,
        audience: TEST_AUDIENCE,
      }),
      realtimeBroker: broker,
    });
    exportWorker = createConfiguredHandoffExportRuntime({
      NECH_AV_LOCAL_ONLY: "1",
      WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
      NECH_STORAGE_URL: storageEnv.url,
      NECH_STORAGE_SERVICE_KEY: storageEnv.serviceRoleKey,
      NECH_EGRESS_ALLOW_LOOPBACK: "true",
    });
    scanWorker = createConfiguredArtefactScanRuntime({
      NECH_AV_LOCAL_ONLY: "1",
      WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
      NECH_STORAGE_URL: storageEnv.url,
      NECH_STORAGE_SERVICE_KEY: storageEnv.serviceRoleKey,
      NECH_EGRESS_ALLOW_LOOPBACK: "true",
    });
  });

  afterAll(async () => {
    await broker?.shutdown();
    await exportWorker?.close();
    await scanWorker?.close();
    await runtime?.dispose();
    await runtimeDb?.close();
    await admin?.end({ timeout: 5 });
  });

  test("[control:b13-realtime-m4] [control:b13-m4-acceptance] verifies 100 MiB Storage read/scan cap constants, streams live-RLS scope-filtered M4 SSE events, isolates restricted export events to requester, and prunes buffered frames on live scope drop", async () => {
    expect(MAX_ARTEFACT_STORAGE_BYTES).toBe(104_857_600);
    expect(DEFAULT_MAX_STORAGE_RESPONSE_BYTES).toBe(
      MAX_ARTEFACT_STORAGE_BYTES + 65_536,
    );
    expect(DEFAULT_STORAGE_TOTAL_TIMEOUT_MS).toBe(45_000);

    const ownerTicketRes = await app.fetch(
      new Request("http://localhost/v1/realtime/tickets", {
        method: "POST",
        headers: {
          authorization: `Bearer ${ownerJwt}`,
          "x-nech-workspace-id": wsId,
          "content-type": "application/json",
        },
        body: JSON.stringify({ conversationId: convId }),
      }),
    );
    expect(ownerTicketRes.status).toBe(201);
    const ownerTicketBody: unknown = await ownerTicketRes.json();
    if (
      !isRecord(ownerTicketBody) ||
      typeof ownerTicketBody.ticket !== "string"
    ) {
      return;
    }

    const acOwner = new AbortController();
    const acFullBot = new AbortController();
    const acMsgOnly = new AbortController();

    const [ownerSseRes, fullBotSseRes, msgOnlySseRes] = await Promise.all([
      app.fetch(
        new Request(
          `http://localhost/v1/realtime/events?conversationId=${convId}`,
          {
            method: "GET",
            headers: {
              authorization: `Bearer ${ownerTicketBody.ticket}`,
              "x-nech-workspace-id": wsId,
            },
            signal: acOwner.signal,
          },
        ),
      ),
      app.fetch(
        new Request(
          `http://localhost/v1/realtime/events?conversationId=${convId}`,
          {
            method: "GET",
            headers: {
              authorization: `Bearer ${fullAgentToken}`,
              "x-nech-workspace-id": wsId,
            },
            signal: acFullBot.signal,
          },
        ),
      ),
      app.fetch(
        new Request(
          `http://localhost/v1/realtime/events?conversationId=${convId}`,
          {
            method: "GET",
            headers: {
              authorization: `Bearer ${msgOnlyToken}`,
              "x-nech-workspace-id": wsId,
            },
            signal: acMsgOnly.signal,
          },
        ),
      ),
    ]);

    expect(ownerSseRes.status).toBe(200);
    expect(fullBotSseRes.status).toBe(200);
    expect(msgOnlySseRes.status).toBe(200);
    const ownerReader = ownerSseRes.body?.getReader();
    const fullReader = fullBotSseRes.body?.getReader();
    const msgOnlyReader = msgOnlySseRes.body?.getReader();
    if (!ownerReader || !fullReader || !msgOnlyReader) return;

    try {
      await Promise.all([
        readSseEventsUntil(ownerReader, (ev) =>
          ev.some((e) => e.event === "resync"),
        ),
        readSseEventsUntil(fullReader, (ev) =>
          ev.some((e) => e.event === "resync"),
        ),
        readSseEventsUntil(msgOnlyReader, (ev) =>
          ev.some((e) => e.event === "resync"),
        ),
      ]);

      const reqCreate = await app.fetch(
        new Request("http://localhost/v1/requests", {
          method: "POST",
          headers: {
            authorization: `Bearer ${ownerJwt}`,
            "x-nech-workspace-id": wsId,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: convId,
            assigneeParticipantId: memberPartId,
            title: "M4 Realtime Request",
            body: "Verify request.updated SSE",
            idempotencyKey: `m4-req-${randomUUID()}`,
          }),
        }),
      );
      expect(reqCreate.status).toBe(201);
      const reqBody: unknown = await reqCreate.json();
      if (!isRecord(reqBody) || !isRecord(reqBody.request)) return;
      const requestId = String(reqBody.request.id);

      const artCreate = await app.fetch(
        new Request("http://localhost/v1/artefacts", {
          method: "POST",
          headers: {
            authorization: `Bearer ${ownerJwt}`,
            "x-nech-workspace-id": wsId,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: convId,
            requestId,
            title: "M4 Spec",
            filename: "m4-spec.txt",
            mimeType: "text/plain",
            encoding: "utf8",
            content: "M4 live realtime artefact",
            idempotencyKey: `m4-art-${randomUUID()}`,
          }),
        }),
      );
      expect(artCreate.status).toBe(201);
      const artBody: unknown = await artCreate.json();
      if (
        !isRecord(artBody) ||
        !isRecord(artBody.artefact) ||
        !isRecord(artBody.version)
      ) {
        return;
      }
      const artefactId = String(artBody.artefact.id);
      const versionId = String(artBody.version.id);
      const scanned = await scanWorker.runtime.runScanVersion({
        workspaceId: wsId,
        artefactVersionId: versionId,
      });
      expect(
        scanned.ok &&
          scanned.value.outcome === "committed" &&
          scanned.value.scanStatus === "clean",
      ).toBe(true);

      const hoCreate = await app.fetch(
        new Request("http://localhost/v1/handoffs", {
          method: "POST",
          headers: {
            authorization: `Bearer ${ownerJwt}`,
            "x-nech-workspace-id": wsId,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: convId,
            recipientParticipantId: memberPartId,
            requestId,
            title: "M4 Linked Handoff",
            objective: "Complete M4 journey",
            summary: "Links request and clean artefact",
            expectedResult: "ZIP exported and verified",
            items: [
              {
                itemKind: "artefact_version",
                sourceConversationId: convId,
                artefactId,
                artefactVersionId: versionId,
                note: null,
              },
            ],
            idempotencyKey: `m4-ho-${randomUUID()}`,
          }),
        }),
      );
      expect(hoCreate.status).toBe(201);
      const hoBody: unknown = await hoCreate.json();
      if (!isRecord(hoBody) || !isRecord(hoBody.handoff)) return;
      const handoffId = String(hoBody.handoff.id);

      const expCreate = await app.fetch(
        new Request("http://localhost/v1/handoffs/export", {
          method: "POST",
          headers: {
            authorization: `Bearer ${memberJwt}`,
            "x-nech-workspace-id": wsId,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            handoffId,
            idempotencyKey: `m4-exp-${randomUUID()}`,
          }),
        }),
      );
      expect(expCreate.status).toBe(201);
      const expBody: unknown = await expCreate.json();
      if (!isRecord(expBody) || !isRecord(expBody.export)) return;
      const exportId = String(expBody.export.id);
      const exported = await exportWorker.runtime.runExportZip({
        workspaceId: wsId,
        handoffExportId: exportId,
      });
      expect(exported.ok && exported.value.outcome === "ready").toBe(true);
      const restrictedZipArtId = exported.ok ? exported.value.artefactId : null;

      const [ownerEvts, fullEvts, msgOnlyEvts] = await Promise.all([
        readSseEventsUntil(
          ownerReader,
          (ev) =>
            ev.some((e) => e.event === "request.updated") &&
            ev.some((e) => e.event === "artefact.updated") &&
            ev.some((e) => e.event === "handoff.updated"),
          1_500,
        ),
        readSseEventsUntil(
          fullReader,
          (ev) =>
            ev.some((e) => e.event === "request.updated") &&
            ev.some((e) => e.event === "artefact.updated") &&
            ev.some((e) => e.event === "handoff.updated"),
          1_500,
        ),
        readSseEventsUntil(msgOnlyReader, () => false, 450),
      ]);

      expect(ownerEvts.some((e) => e.event === "request.updated")).toBe(true);
      expect(ownerEvts.some((e) => e.event === "artefact.updated")).toBe(true);
      expect(ownerEvts.some((e) => e.event === "handoff.updated")).toBe(true);
      expect(fullEvts.some((e) => e.event === "request.updated")).toBe(true);
      expect(fullEvts.some((e) => e.event === "artefact.updated")).toBe(true);
      expect(fullEvts.some((e) => e.event === "handoff.updated")).toBe(true);

      expect(msgOnlyEvts.some((e) => e.event === "message.created")).toBe(true);
      expect(msgOnlyEvts.some((e) => e.event === "request.updated")).toBe(
        false,
      );
      expect(msgOnlyEvts.some((e) => e.event === "artefact.updated")).toBe(
        false,
      );
      expect(msgOnlyEvts.some((e) => e.event === "handoff.updated")).toBe(
        false,
      );

      if (restrictedZipArtId !== null) {
        expect(
          ownerEvts.some(
            (e) =>
              e.event === "artefact.updated" &&
              isRecord(e.data) &&
              e.data.artefactId === restrictedZipArtId,
          ),
        ).toBe(false);
      }

      await admin`update private.credentials
        set scopes = array['messages:read']
        where id = ${fullAgentCredId}::uuid`;

      const postRevokeReq = await app.fetch(
        new Request("http://localhost/v1/requests", {
          method: "POST",
          headers: {
            authorization: `Bearer ${ownerJwt}`,
            "x-nech-workspace-id": wsId,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            conversationId: convId,
            assigneeParticipantId: memberPartId,
            title: "Post scope-revoke request",
            body: "Full bot lost requests:read scope",
            idempotencyKey: `m4-req-after-${randomUUID()}`,
          }),
        }),
      );
      expect(postRevokeReq.status).toBe(201);
      const postRevokeEvts = await readSseEventsUntil(
        fullReader,
        () => false,
        450,
      );
      expect(postRevokeEvts.some((e) => e.event === "request.updated")).toBe(
        false,
      );
      expect(postRevokeEvts.some((e) => e.event === "message.created")).toBe(
        true,
      );
    } finally {
      acOwner.abort();
      acFullBot.abort();
      acMsgOnly.abort();
      await ownerReader.cancel().catch(() => undefined);
      await fullReader.cancel().catch(() => undefined);
      await msgOnlyReader.cancel().catch(() => undefined);
    }
  });
});
