import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import {
  createApiApp,
  createDbWebhookBindingRegistry,
  createJoseJwtVerifier,
} from "@nech/api";
import {
  authenticateHumanJwt,
  createHs256JwtVerifier,
  createSecretCipher,
  parseConnectionId,
  parseSecretKeyRing,
  parseWorkspaceId,
  type ConnectionId,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createPgWebhookBindingLookupStore,
  createRlsDb,
} from "@nech/db";
import {
  createInMemoryReplayStore,
  deriveWebhookIdempotencyKey,
  signStandardWebhook,
  type WebhookProvider,
} from "@nech/protocols";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  redactSecrets,
} from "@nech/runtime";
import { SignJWT } from "jose";
import postgres from "postgres";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";

export interface PollingFallbackContract {
  readonly endpoint: string;
  readonly authMode: "participant-token";
  readonly pollIntervalMs: number;
  readonly idempotencyPrefix: string;
  readonly reason: string;
}

export interface ProviderProbeResult {
  readonly provider: WebhookProvider;
  readonly transport: "mcp-events-webhook" | "standard-webhook";
  readonly fixtureRoundTripOk: boolean;
  readonly invalidSignatureRejected: boolean;
  readonly staleTimestampRejected: boolean;
  readonly duplicateReplayRejected: boolean;
  readonly committedRows: number;
  readonly liveMode: "verified-live" | "polling-fallback";
  readonly liveDetail: string;
  readonly pollingFallback: PollingFallbackContract;
}

export interface ProviderProbeReport {
  readonly ok: boolean;
  readonly executedAt: string;
  readonly leakedSentinels: readonly string[];
  readonly adapters: Readonly<Record<"email" | "telegram" | "a2a", boolean>>;
  readonly providers: readonly ProviderProbeResult[];
}

function checkSentinelLeaks(
  serialized: string,
  sentinels: readonly string[],
): readonly string[] {
  return sentinels.filter(
    (sentinel) => sentinel.length >= 4 && serialized.includes(sentinel),
  );
}

export async function runProviderProbes(options?: {
  readonly live?: boolean;
  readonly tunnelUrl?: string;
}): Promise<ProviderProbeReport> {
  const admin = postgres(ADMIN_URL, { max: 2, prepare: false });
  const runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
  const keyBase64 = randomBytes(32).toString("base64");
  const keyRing = parseSecretKeyRing({
    NECH_SECRET_KEYS: `probe1:${keyBase64}`,
    NECH_SECRET_ACTIVE_KEY_ID: "probe1",
  });
  if (!keyRing.ok) {
    throw new Error(keyRing.error.reason);
  }
  const secretCipher = createSecretCipher(keyRing.value);
  const runtime = createProcessRuntime(
    createRlsProcessLayer(runtimeDb, { secretCipher }),
  );

  const wsId = randomUUID();
  const ownerUserId = randomUUID();
  const partHumanId = randomUUID();
  const partChatGptId = randomUUID();
  const partGrokId = randomUUID();
  const connChatGptId = randomUUID();
  const connGrokId = randomUUID();
  const convId = randomUUID();
  const chatGptSecret = "whsec_cHJvYmVfY2hhdGdwdF9zZW50aW5lbF9zZWNyZXRfMTIz";
  const grokSecret = "raw-unprefixed-grok-probe-secret-77889900";
  const sentinels = [keyBase64, chatGptSecret, grokSecret];

  try {
    await admin`insert into public.workspaces (id, slug, name) values
      (${wsId}::uuid, ${`probe-${wsId.slice(0, 8)}`}, 'Provider Probe Workspace')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partHumanId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Probe Owner'),
      (${partChatGptId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'ChatGPT Probe'),
      (${partGrokId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Grok Probe')`;
    await admin`update public.participants set owner_participant_id = ${partHumanId}::uuid where workspace_id = ${wsId}::uuid and id in (${partChatGptId}::uuid, ${partGrokId}::uuid)`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${connChatGptId}::uuid, ${wsId}::uuid, ${partChatGptId}::uuid, 'mcp', 'chatgpt'),
      (${connGrokId}::uuid, ${wsId}::uuid, ${partGrokId}::uuid, 'webhook', 'grok')`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convId}::uuid, ${wsId}::uuid, 'public_channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${convId}::uuid, ${partHumanId}::uuid, 'owner'),
      (${wsId}::uuid, ${convId}::uuid, ${partChatGptId}::uuid, 'member'),
      (${wsId}::uuid, ${convId}::uuid, ${partGrokId}::uuid, 'member')`;

    const ws = parseWorkspaceId(wsId);
    const parsedCgptConn = parseConnectionId(connChatGptId);
    const parsedGrokConn = parseConnectionId(connGrokId);
    if (!ws.ok || !parsedCgptConn.ok || !parsedGrokConn.ok) {
      throw new Error("failed to parse probe identifiers");
    }
    const lookupStore = createPgCredentialLookupStore(runtimeDb);
    const hsSecret = "unused-probe-jwt-secret-key-32bytes";
    const ownerJwt = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(ownerUserId)
      .setIssuer("http://127.0.0.1:55321/auth/v1")
      .setAudience("authenticated")
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(hsSecret));
    const ownerAuth = await authenticateHumanJwt(
      createHs256JwtVerifier({
        secret: hsSecret,
        issuer: "http://127.0.0.1:55321/auth/v1",
        audience: "authenticated",
      }),
      lookupStore,
      ownerJwt,
      ws.value,
    );
    if (!ownerAuth.ok) {
      throw new Error("failed to authenticate probe workspace owner");
    }

    const setCgpt = await runtime.runSetSigningSecret(ownerAuth.value, {
      connectionId: connChatGptId,
      purpose: "inbound_verify",
      secret: chatGptSecret,
    });
    const setGrok = await runtime.runSetSigningSecret(ownerAuth.value, {
      connectionId: connGrokId,
      purpose: "inbound_verify",
      secret: grokSecret,
    });
    if (!setCgpt.ok || !setGrok.ok) {
      throw new Error("failed to store encrypted probe signing secrets");
    }

    const registry = createDbWebhookBindingRegistry(
      createPgWebhookBindingLookupStore(runtimeDb),
      secretCipher,
    );

    const app = createApiApp({
      adapterDb: runtimeDb,
      secretCipher,
      runtime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "hs256",
        hs256Secret: hsSecret,
        issuer: "http://127.0.0.1:55321/auth/v1",
        audience: "authenticated",
      }),
      webhookRegistry: registry,
      webhookReplayStore: createInMemoryReplayStore(),
    });

    const rawTexts: string[] = [];
    const results: ProviderProbeResult[] = [];
    const nowSec = Math.floor(Date.now() / 1000);
    const liveUrl = options?.tunnelUrl ?? process.env.NECH_PROBE_TUNNEL_URL;

    const specs: readonly {
      readonly provider: WebhookProvider;
      readonly transport: "mcp-events-webhook" | "standard-webhook";
      readonly connectionId: ConnectionId;
      readonly secret: string;
      readonly eventType: "mcp.message.created" | "grok.message.received";
      readonly liveSecretEnv: string;
      readonly liveConnectionEnv: string;
      readonly liveWorkspaceEnv: string;
      readonly liveConversationEnv: string;
      readonly pollingFallback: PollingFallbackContract;
    }[] = [
      {
        provider: "chatgpt",
        transport: "mcp-events-webhook",
        connectionId: parsedCgptConn.value,
        secret: chatGptSecret,
        eventType: "mcp.message.created",
        liveSecretEnv: "NECH_CHATGPT_WEBHOOK_SECRET",
        liveConnectionEnv: "NECH_CHATGPT_CONNECTION_ID",
        liveWorkspaceEnv: "NECH_CHATGPT_WORKSPACE_ID",
        liveConversationEnv: "NECH_CHATGPT_CONVERSATION_ID",
        pollingFallback: {
          endpoint: "/mcp",
          authMode: "participant-token",
          pollIntervalMs: 5000,
          idempotencyPrefix: "chatgpt:",
          reason:
            "ChatGPT MCP Events uses stateless POST /mcp tool calls when live webhook tunnel delivery is unavailable",
        },
      },
      {
        provider: "grok",
        transport: "standard-webhook",
        connectionId: parsedGrokConn.value,
        secret: grokSecret,
        eventType: "grok.message.received",
        liveSecretEnv: "NECH_GROK_WEBHOOK_SECRET",
        liveConnectionEnv: "NECH_GROK_CONNECTION_ID",
        liveWorkspaceEnv: "NECH_GROK_WORKSPACE_ID",
        liveConversationEnv: "NECH_GROK_CONVERSATION_ID",
        pollingFallback: {
          endpoint: "/v1/messages",
          authMode: "participant-token",
          pollIntervalMs: 5000,
          idempotencyPrefix: "grok:",
          reason:
            "Grok Bot falls back to scoped REST /v1 polling with participant bearer credentials when live webhook delivery is unavailable",
        },
      },
    ];

    for (const spec of specs) {
      const route = `http://localhost/webhooks/${spec.provider}/${spec.connectionId}`;
      const eventId = `probe_${spec.provider}_${randomUUID()}`;
      const body = JSON.stringify({
        eventId,
        eventType: spec.eventType,
        connectionId: spec.connectionId,
        workspaceId: wsId,
        conversationId: convId,
        text: `Probe round trip for ${spec.provider}`,
      });

      const badRes = await app.fetch(
        new Request(route, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "webhook-id": eventId,
            "webhook-timestamp": String(nowSec),
            "webhook-signature": "v1,aW52YWxpZHNpZ25hdHVyZQ==",
          },
          body,
        }),
      );
      rawTexts.push(await badRes.text());

      const staleTs = nowSec - 900;
      const staleRes = await app.fetch(
        new Request(route, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "webhook-id": eventId,
            "webhook-timestamp": String(staleTs),
            "webhook-signature": signStandardWebhook(
              spec.secret,
              eventId,
              staleTs,
              body,
            ),
          },
          body,
        }),
      );
      rawTexts.push(await staleRes.text());

      const validHeaders = {
        "content-type": "application/json",
        "webhook-id": eventId,
        "webhook-timestamp": String(nowSec),
        "webhook-signature": signStandardWebhook(
          spec.secret,
          eventId,
          nowSec,
          body,
        ),
      };
      const okRes = await app.fetch(
        new Request(route, { method: "POST", headers: validHeaders, body }),
      );
      rawTexts.push(await okRes.text());

      const dupRes = await app.fetch(
        new Request(route, { method: "POST", headers: validHeaders, body }),
      );
      rawTexts.push(await dupRes.text());

      const [row] = await admin<{ count: string }[]>`
        select count(*)::text as count
        from public.messages
        where workspace_id = ${wsId}::uuid
          and idempotency_key = ${deriveWebhookIdempotencyKey(spec.provider, spec.connectionId, eventId)}`;
      const committedRows = Number(row?.count ?? "0");

      let liveMode: "verified-live" | "polling-fallback" = "polling-fallback";
      let liveDetail =
        "local fixture round trip verified; live external tunnel skipped per owner D8 decision (polling fallback documented per D5)";

      if (options?.live === true) {
        const envSecret = process.env[spec.liveSecretEnv]?.trim();
        const envConn = process.env[spec.liveConnectionEnv]?.trim();
        const envWs = process.env[spec.liveWorkspaceEnv]?.trim();
        const envConv = process.env[spec.liveConversationEnv]?.trim();
        if (
          liveUrl === undefined ||
          liveUrl.trim() === "" ||
          envSecret === undefined ||
          envSecret === "" ||
          envConn === undefined ||
          envConn === "" ||
          envWs === undefined ||
          envWs === "" ||
          envConv === undefined ||
          envConv === ""
        ) {
          throw new Error(
            `--live requires NECH_PROBE_TUNNEL_URL, ${spec.liveSecretEnv}, ${spec.liveConnectionEnv}, ${spec.liveWorkspaceEnv}, and ${spec.liveConversationEnv}`,
          );
        }
        const liveEndpoint = `${liveUrl.replace(/\/$/, "")}/webhooks/${spec.provider}/${envConn}`;
        const liveEventId = `live_${spec.provider}_${randomUUID()}`;
        const liveBody = JSON.stringify({
          eventId: liveEventId,
          eventType: spec.eventType,
          connectionId: envConn,
          workspaceId: envWs,
          conversationId: envConv,
          text: `Live tunnel probe for ${spec.provider}`,
        });
        const liveRes = await fetch(liveEndpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "webhook-id": liveEventId,
            "webhook-timestamp": String(nowSec),
            "webhook-signature": signStandardWebhook(
              envSecret,
              liveEventId,
              nowSec,
              liveBody,
            ),
          },
          body: liveBody,
        });
        const liveText = await liveRes.text();
        rawTexts.push(redactSecrets(liveText, [envSecret]));
        if (liveRes.ok) {
          liveMode = "verified-live";
          liveDetail = `live tunnel callback succeeded (${liveRes.status})`;
        } else {
          liveDetail = `live tunnel callback returned ${liveRes.status}; falling back to polling`;
        }
      }

      results.push({
        provider: spec.provider,
        transport: spec.transport,
        fixtureRoundTripOk: okRes.status === 201 && committedRows === 1,
        invalidSignatureRejected: badRes.status === 401,
        staleTimestampRejected: staleRes.status === 401,
        duplicateReplayRejected: dupRes.status === 409,
        committedRows,
        liveMode,
        liveDetail: redactSecrets(liveDetail, sentinels),
        pollingFallback: spec.pollingFallback,
      });
    }

    const adapters = { email: false, telegram: false, a2a: false };
    for (const kind of ["email", "telegram", "a2a"] as const) {
      const sentinel = randomBytes(24).toString("hex");
      sentinels.push(sentinel);
      const path =
        kind === "a2a" ? "/a2a" : "/adapters/" + kind + "/" + randomUUID();
      const res = await app.request(path, {
        method: "POST",
        headers: {
          "svix-signature": sentinel,
          "X-Telegram-Bot-Api-Secret-Token": sentinel,
          Authorization: "Bearer " + sentinel,
        },
        body: JSON.stringify({ sentinel }),
      });
      rawTexts.push(await res.text(), JSON.stringify([...res.headers]));
      adapters[kind] =
        (kind === "a2a"
          ? res.status === 401
          : res.status === 404 &&
            rawTexts.at(-2)?.includes("ADAPTER_UNAVAILABLE") === true) &&
        res.headers.get("cache-control") === "no-store";
    }
    const preliminaryReport: ProviderProbeReport = {
      adapters,
      ok:
        Object.values(adapters).every(Boolean) &&
        results.every(
          (item) =>
            item.fixtureRoundTripOk &&
            item.invalidSignatureRejected &&
            item.staleTimestampRejected &&
            item.duplicateReplayRejected &&
            item.committedRows === 1,
        ),
      executedAt: new Date().toISOString(),
      leakedSentinels: [],
      providers: results,
    };

    const leakedSentinels = checkSentinelLeaks(
      [...rawTexts, JSON.stringify(preliminaryReport)].join("\n"),
      sentinels,
    );

    return {
      ...preliminaryReport,
      ok: preliminaryReport.ok && leakedSentinels.length === 0,
      leakedSentinels,
    };
  } finally {
    await runtime.dispose();
    await runtimeDb.close();
    await admin.end({ timeout: 5 });
  }
}

if (import.meta.main) {
  const live = Bun.argv.includes("--live");
  const reportFlagIndex = Bun.argv.indexOf("--write-report");
  const reportPath =
    reportFlagIndex >= 0 ? Bun.argv[reportFlagIndex + 1] : undefined;

  const report = await runProviderProbes({ live });
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  if (reportPath !== undefined && reportPath.trim() !== "") {
    writeFileSync(reportPath, serialized, "utf8");
  }
  for (const item of report.providers) {
    console.log(
      `${item.fixtureRoundTripOk ? "PASS" : "FAIL"} probe:${item.provider} (transport=${item.transport}, rows=${item.committedRows}, mode=${item.liveMode})`,
    );
  }
  if (!report.ok) {
    console.error(
      `FAIL probe:providers (leakedSentinels=${report.leakedSentinels.length})`,
    );
    process.exit(1);
  }
  console.log(
    `PASS probe:providers (${report.providers.length} providers verified, leakedSentinels=0).`,
  );
}
