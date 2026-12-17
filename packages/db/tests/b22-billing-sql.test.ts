import { test, expect } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  computePkceS256Challenge,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseUserId,
} from "@nech/auth";
import {
  conversations,
  createPgCredentialLookupStore,
  createWorkspaceWithGeneral,
  createRlsDb,
  createConnection,
  createHandoff,
  transitionHandoff,
  createMemory,
  transitionMemory,
  registerOAuthClient,
  exchangeCode,
  issueCode,
  refreshToken,
  withRlsTransaction,
  getBillingSummaryInTx,
  getCheckoutContextInTx,
  attachBillingCustomerInTx,
  mapQuotaError,
  applyBillingWebhookEvent,
  sweepBillingSubscriptions,
  reconcileUsageCounters,
} from "../src";
import { fixture, first, must, type Fixture } from "./b17-schema-counts.test";
import {
  WORKER_RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "./test-env";

async function lock({ admin, ws }: Fixture) {
  await admin`update public.billing_subscriptions set plan='personal',status='trialing',trial_ends_at=now()-interval '1 second' where workspace_id=${ws}`;
}
function agent(f: Fixture) {
  return createConnection(f.db, f.human, {
    participant: {
      mode: "create",
      displayName: "Helper",
      participantKind: "agent",
    },
    transport: "mcp",
    provider: "custom",
    destinationUrl: null,
    destinationHost: null,
  });
}
async function refused(write: Promise<unknown>, message: string) {
  await expect(write).rejects.toMatchObject({ code: "NB402", message });
}
test("[control:b22-quota-dimensions] each counter refuses excess usage", () =>
  fixture(async (f) => {
    const { admin, ws } = f;
    await admin`update public.usage_limits set max_active_agents=1,max_contacts=1,max_live_invitations=1,max_monthly_messages=1,max_storage_bytes=1,max_monthly_ai_tokens=1 where workspace_id=${ws}`;
    must(await agent(f));
    await f.joinContact();
    await f.invite();
    await f.post();
    const insert = (table: "participants" | "contacts" | "invitations") =>
      admin.begin(async (tx) => {
        await tx`set local role nech_connect_writer`;
        if (table === "participants")
          return tx`insert into public.participants(workspace_id,kind,role,display_name) values(${ws},'agent','member','More')`;
        return tx`insert into public.${tx(table)}(workspace_id) values(${ws})`;
      });
    await refused(insert("participants"), "quota_exceeded:active_agents:2:1");
    await refused(insert("contacts"), "quota_exceeded:contacts:2:1");
    await refused(insert("invitations"), "quota_exceeded:live_invitations:2:1");
    await refused(f.post(), "quota_exceeded:monthly_messages:2:1");
    const check = (dimension: string, amount: number) =>
      admin.begin(async (tx) => {
        await tx`set local role nech_memory_writer`;
        return tx`select private.assert_billing_capacity(${ws},${dimension},${amount})`;
      });
    await check("storage", 1);
    await refused(check("storage", 2), "quota_exceeded:storage:2:1");
    await check("ai_tokens", 0);
    await admin`update public.usage_counters set ai_tokens=1 where workspace_id=${ws}`;
    await refused(check("ai_tokens", 0), "quota_exceeded:ai_tokens:1:1");
    expect(
      mapQuotaError({
        cause: { code: "NB402", message: "quota_exceeded:ai_tokens:1:1" },
      })?.refusal,
    ).toEqual({ kind: "dimension", dimension: "ai_tokens", used: 1, limit: 1 });
    expect(
      mapQuotaError({
        code: "NB402",
        message: "quota_exceeded:storage:9007199254740992:1",
      }),
    ).toBeUndefined();
  }));

test("[control:b22-lazy-expiry] unswept trial blocks new work and retains the stored status", () =>
  fixture(async (f) => {
    await lock(f);
    await refused(f.post(), "workspace_read_only:expired");
    const summary = must(
      await withRlsTransaction(f.db, f.human, getBillingSummaryInTx),
    );
    expect(summary).toMatchObject({
      outcome: "ok",
      writable: false,
      status: "trialing",
      effectiveStatus: "expired",
    });
    const worker = createRlsDb({ connectionString: WORKER_RUNTIME_URL });
    try {
      expect(must(await sweepBillingSubscriptions(worker, 1000)).outcome).toBe(
        "swept",
      );
      expect(
        first(
          await f.admin`select status from public.billing_subscriptions where workspace_id=${f.ws}`,
        ).status,
      ).toBe("expired");
    } finally {
      await worker.close();
    }
  }));

test("[control:b22-read-only-dml] locked workspaces refuse Drizzle writes and limit changes but allow OAuth refresh", () =>
  fixture(async (f) => {
    const { db, human, ws } = f;
    const connection = must(await agent(f));
    const redirectUri = "http://127.0.0.1:8787/callback",
      resource = "http://127.0.0.1:3701/mcp";
    const registered = must(
      await registerOAuthClient(db, {
        clientName: "Billing Proof",
        redirectUris: [redirectUri],
        grantTypes: ["authorization_code", "refresh_token"],
        responseTypes: ["code"],
        scopes: ["messages:read"],
      }),
    );
    if (registered._tag !== "Registered")
      throw new Error("registration failed");
    const clientId = registered.client.clientId;
    const codeVerifier = randomBytes(32).toString("base64url");
    const { code } = must(
      await issueCode(db, human, {
        clientId,
        connectionId: connection.connectionId,
        redirectUri,
        resource,
        codeChallenge: computePkceS256Challenge(codeVerifier),
        scopes: ["messages:read"],
      }),
    );
    const session = must(
      await exchangeCode(db, {
        clientId,
        redirectUri,
        resource,
        codeVerifier,
        code,
      }),
    );
    if (session._tag !== "Issued" || session.token.refreshToken === undefined)
      throw new Error("missing refresh token");
    await lock(f);
    const rotated = must(
      await refreshToken(db, {
        clientId,
        resource,
        refreshToken: session.token.refreshToken,
        requestedScopes: ["messages:read"],
      }),
    );
    expect(rotated._tag).toBe("Issued");
    await refused(
      f.tenant(
        async (tx) =>
          tx`select * from private.set_workspace_connect_limits_in_tx(1,1)`,
      ),
      "workspace_read_only:expired",
    );
    await expect(
      f.tenant(async (tx) => tx`select private.is_workspace_writable(${ws})`),
    ).rejects.toMatchObject({ code: "42501" });
    let refusal: ReturnType<typeof mapQuotaError>;
    const write = await withRlsTransaction(db, human, async (tx) => {
      try {
        await tx.insert(conversations).values({
          workspaceId: ws,
          kind: "private_channel",
          id: randomUUID(),
        });
      } catch (error) {
        refusal = mapQuotaError(error);
        throw error;
      }
      return { ok: true, value: true };
    });
    expect(write.ok).toBe(false);
    expect(refusal?.refusal).toEqual({ kind: "read_only", status: "expired" });
  }));

test("[control:b22-connect-sync] plan changes preserve stricter admin limits", () =>
  fixture(async (f) => {
    const { admin, ws, db, human } = f;
    expect(
      must(await withRlsTransaction(db, human, getCheckoutContextInTx)),
    ).toMatchObject({
      customerId: null,
      subscriptionId: null,
      status: "beta_active",
      humanCount: 1,
    });
    const customer = "cus_" + ws.replaceAll("-", "");
    expect(
      must(
        await withRlsTransaction(db, human, (tx) =>
          attachBillingCustomerInTx(tx, customer),
        ),
      ),
    ).toBe("attached");
    await f.tenant(
      async (tx) =>
        tx`select * from private.set_workspace_connect_limits_in_tx(10,50)`,
    );
    await admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(9170,hashtext(${ws}))`;
      await tx`update public.billing_subscriptions set plan='team',status='active' where workspace_id=${ws}`;
      await tx`select private.sync_workspace_plan_limits(${ws})`;
    });
    expect(
      first(
        await admin`select max_contacts,ceiling_contacts,max_pending_invitations from private.workspace_connect_limits where workspace_id=${ws}`,
      ),
    ).toEqual({
      max_contacts: 10,
      ceiling_contacts: 250,
      max_pending_invitations: 500,
    });
    expect(
      first(
        await f.tenant(
          async (tx) =>
            tx`select * from private.set_workspace_connect_limits_in_tx(100,200)`,
        ),
      ).outcome,
    ).toBe("updated");
  }));

test("[control:b22-usage-counters] reconciliation repairs drift and excludes operator messages", () =>
  fixture(async (f) => {
    const { admin, ws } = f;
    await f.post();
    const period = first(
      await admin`select period_start::text as month from public.usage_counters where workspace_id=${ws}`,
    ).month;
    if (typeof period !== "string") throw new Error("missing usage month");
    await admin`update public.usage_counters set messages_count=99,ai_tokens=42 where workspace_id=${ws}`;
    const worker = createRlsDb({ connectionString: WORKER_RUNTIME_URL });
    try {
      expect(must(await reconcileUsageCounters(worker, ws, period))).toEqual({
        outcome: "reconciled",
        messagesCount: 1,
        aiTokens: 0,
      });
      await admin`insert into public.messages(id,workspace_id,conversation_id,sender_participant_id,sequence,idempotency_key,payload_hash,blocks)
 values(gen_random_uuid(),${ws},${f.conv},${f.owner},2,${randomUUID()},repeat('9',64),'[{"type":"text","text":"operator"}]'::jsonb)`;
      expect(
        first(
          await admin`select operator_messages::int as n from public.usage_counters where workspace_id=${ws}`,
        ).n,
      ).toBe(1);
      expect(must(await reconcileUsageCounters(worker, ws, period))).toEqual({
        outcome: "reconciled",
        messagesCount: 1,
        aiTokens: 0,
      });
    } finally {
      await worker.close();
    }
  }));

test("[control:b22-agent-revoke-sql] locked revocation frees one slot and audits once", () =>
  fixture(async (f) => {
    const { admin, ws, owner } = f;
    await admin`update public.usage_limits set max_active_agents=1 where workspace_id=${ws}`;
    const { participantId, connectionId } = must(await agent(f));
    await lock(f);
    const revoke = async (id: string) =>
      first(
        await f.tenant(
          async (tx) =>
            tx`select * from private.revoke_agent_participant_in_tx(${ws},${owner},${id})`,
        ),
      ).outcome;
    expect(await revoke(owner)).toBe("not_agent");
    expect(await revoke(randomUUID())).toBe("not_found");
    expect(await revoke(participantId)).toBe("revoked");
    expect(await revoke(participantId)).toBe("already_revoked");
    expect(
      first(
        await admin`select revoked_at is not null as revoked from public.connections where id=${connectionId}`,
      ).revoked,
    ).toBe(true);
    expect(
      await admin`select event_type from public.audit_events where workspace_id=${ws} and event_type='participant.agent_revoked'`,
    ).toHaveLength(1);
    await admin`update public.billing_subscriptions set status='active' where workspace_id=${ws}`;
    expect((await agent(f)).ok).toBe(true);
  }));

test("[control:b22-guard-columns] sequence jumps and unsupported increments fail under the lock", () =>
  fixture(async (f) => {
    const { invitationId } = await f.invite();
    await lock(f);
    await refused(
      f.admin.begin(async (tx) => {
        await tx`set local role nech_connect_writer`;
        return tx`update public.invitations set revoked_at=now(),redeem_idempotency_key='mixed' where id=${invitationId}`;
      }),
      "workspace_read_only:expired",
    );
    const bump = (sequence: number) =>
      f.admin.begin(async (tx) => {
        await tx`select set_config('nech.workspace_id',${f.ws},true)`;
        await tx`set local role nech_message_writer`;
        return tx`update public.conversations set last_sequence=${sequence} where id=${f.conv}`;
      });
    await refused(bump(999), "workspace_read_only:expired");
    await refused(bump(1), "workspace_read_only:sequence_without_message");
  }));

test("locked workspaces allow real handoff cancel and decline, memory archive, OAuth code exchange, and agent revocation with secrets", () =>
  fixture(async (f) => {
    const { admin, db, human, ws, conv, owner } = f;
    const convId = must(parseConversationId(conv));
    const memberId = must(parseParticipantId(randomUUID()));
    const memberUserId = randomUUID();
    await admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values(${memberId},${ws},'human','member',${memberUserId},'Recipient')`;
    await admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values(${ws},${conv},${memberId},'member')`;
    const recipient = must(
      await authenticateHumanJwt(
        createTestHumanJwtVerifier(),
        createPgCredentialLookupStore(db),
        signHumanTestJwt(memberUserId, 3600),
        ws,
      ),
    );
    const makeHandoff = (title: string) =>
      createHandoff(db, human, {
        conversationId: convId,
        recipientParticipantId: memberId,
        requestId: null,
        title,
        objective: "Check terminal lock",
        summary: "Summary",
        expectedResult: "Result",
        decisions: [],
        constraints: [],
        openQuestions: [],
        citations: [],
        items: [],
        idempotencyKey: must(parseIdempotencyKey("ho-" + randomUUID())),
      });
    const toCancel = must(await makeHandoff("Cancel me")).handoff;
    const toDecline = must(await makeHandoff("Decline me")).handoff;
    const toTamper = must(await makeHandoff("Tamper me")).handoff;
    const memory = must(
      await createMemory(db, human, {
        scope: "conversation",
        conversationId: convId,
        kind: "fact",
        requestedStatus: "active",
        content: {
          title: "Lock fact",
          summary: "Summary",
          body: "Body",
          tags: [],
          knowledgeDomains: [],
        },
        sources: [],
        replacesMemoryId: null,
        idempotencyKey: must(parseIdempotencyKey("mem-" + randomUUID())),
      }),
    ).record;
    const oauthConn = must(await agent(f));
    const webhookConn = must(await agent(f));
    await admin`insert into private.connection_secrets(id,workspace_id,connection_id,purpose,version,key_id,iv,ciphertext,auth_tag,created_by_participant_id)
      values(${randomUUID()},${ws},${webhookConn.connectionId},'outbound_sign',1,'k1',decode('0102030405060708090a0b0c','hex'),decode(repeat('ab',32),'hex'),decode('00112233445566778899aabbccddeeff','hex'),${owner})`;
    const redirectUri = "http://127.0.0.1:8787/callback",
      resource = "http://127.0.0.1:3701/mcp";
    const registered = must(
      await registerOAuthClient(db, {
        clientName: "Lock Exchange Proof",
        redirectUris: [redirectUri],
        grantTypes: ["authorization_code", "refresh_token"],
        responseTypes: ["code"],
        scopes: ["messages:read"],
      }),
    );
    if (registered._tag !== "Registered")
      throw new Error("registration failed");
    const clientId = registered.client.clientId;
    const exchangeVerifier = randomBytes(32).toString("base64url");
    const exchangeIssued = must(
      await issueCode(db, human, {
        clientId,
        connectionId: oauthConn.connectionId,
        redirectUri,
        resource,
        codeChallenge: computePkceS256Challenge(exchangeVerifier),
        scopes: ["messages:read"],
      }),
    );
    const revokeVerifier = randomBytes(32).toString("base64url");
    must(
      await issueCode(db, human, {
        clientId,
        connectionId: webhookConn.connectionId,
        redirectUri,
        resource,
        codeChallenge: computePkceS256Challenge(revokeVerifier),
        scopes: ["messages:read"],
      }),
    );

    await lock(f);

    const cancelled = must(
      await transitionHandoff(db, human, {
        handoffId: toCancel.id,
        action: "cancel",
        note: "Closing under lock",
        resultSummary: null,
        idempotencyKey: must(parseIdempotencyKey("cancel-" + randomUUID())),
      }),
    );
    expect(cancelled.toStatus).toBe("cancelled");
    const declined = must(
      await transitionHandoff(db, recipient, {
        handoffId: toDecline.id,
        action: "decline",
        note: "Declining under lock",
        resultSummary: null,
        idempotencyKey: must(parseIdempotencyKey("decline-" + randomUUID())),
      }),
    );
    expect(declined.toStatus).toBe("declined");
    await refused(
      admin.begin(async (tx) => {
        await tx`select set_config('nech.workspace_id',${ws},true)`;
        await tx`set local role nech_handoff_writer`;
        return tx`update public.handoffs set status='cancelled',closed_at=now(),result_summary='tampered' where id=${toTamper.id}`;
      }),
      "workspace_read_only:expired",
    );
    const archived = must(
      await transitionMemory(db, human, {
        memoryId: memory.id,
        action: "archive",
        expectedVersion: memory.version,
        title: null,
        summary: null,
        body: null,
        tags: null,
        knowledgeDomains: null,
        sources: null,
        relatedMemoryId: null,
        resolution: null,
        reason: null,
        claim: null,
        note: "Archive under lock",
        idempotencyKey: must(parseIdempotencyKey("arch-" + randomUUID())),
        expectedReplacedVersion: null,
      }),
    );
    expect(archived.record.status).toBe("archived");
    const exchanged = must(
      await exchangeCode(db, {
        clientId,
        redirectUri,
        resource,
        codeVerifier: exchangeVerifier,
        code: exchangeIssued.code,
      }),
    );
    expect(exchanged._tag).toBe("Issued");
    const revokedAgent = first(
      await f.tenant(
        async (tx) =>
          tx`select * from private.revoke_agent_participant_in_tx(${ws},${owner},${webhookConn.participantId})`,
      ),
    );
    expect(revokedAgent.outcome).toBe("revoked");
  }));

test("paid bootstrap sets a fourteen day trial and the next default workspace starts in beta", () =>
  fixture(async (f) => {
    const userId = must(parseUserId(f.user));
    const input = { userId, name: "Billing", displayName: "Owner" };
    const paid = must(
      await createWorkspaceWithGeneral(f.db, {
        ...input,
        slug: "trial-" + f.ws.slice(0, 8),
        billingMode: "paid",
      }),
    );
    const beta = must(
      await createWorkspaceWithGeneral(f.db, {
        ...input,
        slug: "beta-" + f.ws.slice(0, 8),
      }),
    );
    expect(
      Array.from(
        await f.admin`select plan,status,trial_ends_at=created_at+interval '14 days' as fortnight from public.billing_subscriptions where workspace_id in (${paid.workspaceId},${beta.workspaceId}) order by plan`,
      ),
    ).toEqual([
      { plan: "beta", status: "beta_active", fortnight: null },
      { plan: "personal", status: "trialing", fortnight: true },
    ]);
  }));

test("sweeping an expired grace keeps the original payment-failure deadline across newer past_due webhooks", () =>
  fixture(async (f) => {
    const { admin, db, ws } = f;
    const suffix = ws.replaceAll("-", "");
    const customerId = "cus_" + suffix;
    const subscriptionId = "sub_" + suffix;
    const nowSec = Math.floor(Date.now() / 1000);
    const firstFailSec = nowSec - 8 * 86400;
    const originalGraceSec = firstFailSec + 7 * 86400;
    const subCreated = new Date((firstFailSec - 60) * 1000);
    const send = (
      eventId: string,
      createdSec: number,
      status: "past_due" | "active",
    ) =>
      applyBillingWebhookEvent(db, {
        eventId,
        eventType: "customer.subscription.updated",
        eventCreated: new Date(createdSec * 1000),
        payloadSha256: "b".repeat(64),
        workspaceId: ws,
        customerId,
        subscriptionId,
        subscriptionCreated: subCreated,
        trialEndsAt: null,
        currentPeriodEnd: null,
        kind: "subscription",
        plan: "team",
        status,
        seats: 5,
      });
    expect(
      must(await send("evt_" + suffix + "1", firstFailSec, "past_due")),
    ).toBe("applied");
    const worker = createRlsDb({ connectionString: WORKER_RUNTIME_URL });
    try {
      expect(must(await sweepBillingSubscriptions(worker, 1000)).outcome).toBe(
        "swept",
      );
    } finally {
      await worker.close();
    }
    expect(
      first(
        await admin`select status,extract(epoch from grace_ends_at)::int as grace from public.billing_subscriptions where workspace_id=${ws}`,
      ),
    ).toEqual({ status: "expired", grace: originalGraceSec });
    expect(must(await send("evt_" + suffix + "2", nowSec, "past_due"))).toBe(
      "applied",
    );
    expect(
      first(
        await admin`select status,extract(epoch from grace_ends_at)::int as grace from public.billing_subscriptions where workspace_id=${ws}`,
      ),
    ).toEqual({ status: "past_due", grace: originalGraceSec });
    await refused(f.post(), "workspace_read_only:expired");
    expect(must(await send("evt_" + suffix + "3", nowSec + 1, "active"))).toBe(
      "applied",
    );
    expect(
      first(
        await admin`select status,grace_ends_at from public.billing_subscriptions where workspace_id=${ws}`,
      ),
    ).toEqual({ status: "active", grace_ends_at: null });
    await f.post();
    expect(
      must(await send("evt_" + suffix + "4", nowSec + 2, "past_due")),
    ).toBe("applied");
    expect(
      first(
        await admin`select extract(epoch from grace_ends_at)::int as grace from public.billing_subscriptions where workspace_id=${ws}`,
      ),
    ).toEqual({ grace: nowSec + 2 + 7 * 86400 });
  }));

test("pre-attachment beta deletion tombstones the subscription so delayed creation cannot resurrect it", () =>
  fixture(async (f) => {
    const { admin, db, ws } = f;
    const suffix = ws.replaceAll("-", "");
    const customerId = "cus_" + suffix;
    const deadSub = "sub_" + suffix + "a";
    const freshSub = "sub_" + suffix + "b";
    const nowSec = Math.floor(Date.now() / 1000);
    const delInput = {
      eventId: "evt_" + suffix + "del",
      eventType: "customer.subscription.deleted",
      eventCreated: new Date(nowSec * 1000),
      payloadSha256: "c".repeat(64),
      workspaceId: ws,
      customerId,
      subscriptionId: deadSub,
      subscriptionCreated: new Date((nowSec - 120) * 1000),
      trialEndsAt: null,
      currentPeriodEnd: null,
      kind: "deletion" as const,
      plan: null,
      status: "canceled" as const,
      seats: null,
    };
    expect(must(await applyBillingWebhookEvent(db, delInput))).toBe("ignored");
    expect(
      first(
        await admin`select replaced_by_subscription_id,retired_by_event_id from private.billing_retired_subscriptions where stripe_subscription_id=${deadSub}`,
      ),
    ).toEqual({
      replaced_by_subscription_id: null,
      retired_by_event_id: delInput.eventId,
    });
    expect(
      must(
        await applyBillingWebhookEvent(db, {
          eventId: "evt_" + suffix + "late",
          eventType: "customer.subscription.created",
          eventCreated: new Date((nowSec - 60) * 1000),
          payloadSha256: "d".repeat(64),
          workspaceId: ws,
          customerId,
          subscriptionId: deadSub,
          subscriptionCreated: new Date((nowSec - 120) * 1000),
          trialEndsAt: null,
          currentPeriodEnd: null,
          kind: "subscription",
          plan: "team",
          status: "active",
          seats: 5,
        }),
      ),
    ).toBe("ignored");
    expect(
      first(
        await admin`select plan,status,stripe_subscription_id from public.billing_subscriptions where workspace_id=${ws}`,
      ),
    ).toEqual({
      plan: "beta",
      status: "beta_active",
      stripe_subscription_id: null,
    });
    expect(must(await applyBillingWebhookEvent(db, delInput))).toBe(
      "duplicate",
    );
    expect(
      must(
        await applyBillingWebhookEvent(db, {
          eventId: "evt_" + suffix + "new",
          eventType: "customer.subscription.created",
          eventCreated: new Date((nowSec + 10) * 1000),
          payloadSha256: "e".repeat(64),
          workspaceId: ws,
          customerId,
          subscriptionId: freshSub,
          subscriptionCreated: new Date((nowSec + 5) * 1000),
          trialEndsAt: null,
          currentPeriodEnd: null,
          kind: "subscription",
          plan: "team",
          status: "active",
          seats: 5,
        }),
      ),
    ).toBe("applied");
    expect(
      first(
        await admin`select plan,status,stripe_subscription_id from public.billing_subscriptions where workspace_id=${ws}`,
      ),
    ).toEqual({
      plan: "team",
      status: "active",
      stripe_subscription_id: freshSub,
    });
  }));
