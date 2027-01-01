import { expect, test } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateMcpOAuthToken,
  authorizeWorkerOutbox,
  computePkceS256Challenge,
  createSecretCipher,
  hashBearerToken,
  parseOutboxId,
  parseIdempotencyKey,
  type ExternalContactPrincipal,
  type HumanPrincipal,
  type MachinePrincipal,
  type ParticipantScope,
} from "@nech/auth";
import {
  claimMcpEventDelivery,
  requestApprovalInTx,
  decideApprovalInTx,
  type McpEventNameDb,
  listPendingAnswersInTx,
  completeMcpEventDelivery,
  createConnection,
  createRequest,
  getRequestStatus,
  listRequests,
  transitionRequest,
  createPgCredentialLookupStore,
  createRlsDb,
  exchangeCode,
  expandMcpEventsOutbox,
  issueCode,
  issueCredential,
  ownerKeyForMcpPrincipal,
  preflightMcpEventSubscription,
  refreshToken,
  registerOAuthClient,
  revokeCredential,
  revokeToken,
  rotateContactCredentialInTx,
  rotateCredential,
  unsubscribeMcpEvent,
  upsertMcpEventSubscriptionInTx,
  withRlsTransaction,
} from "@nech/db";
import {
  first,
  fixture,
  hash,
  must,
  type Fixture,
} from "./b17-schema-counts.test";
import { office, ask, answer, decide } from "./pending-messages-fixture";
import { WORKER_RUNTIME_URL } from "./test-env";

const RESOURCE = "http://127.0.0.1:3701/mcp";
const REDIRECT_URI = "http://127.0.0.1:8787/callback";
const SCOPES = ["messages:read", "messages:send"] as const;
const ENDED = { kind: "dead_lettered", reason: "access_ended" } as const;

type Subscriber = HumanPrincipal | MachinePrincipal | ExternalContactPrincipal;

const cipher = createSecretCipher({
  activeKeyId: "events",
  keys: new Map([["events", randomBytes(32)]]),
});

async function withEvents(run: (e: Events) => Promise<void>) {
  await fixture(async (f) => {
    const worker = createRlsDb({ connectionString: WORKER_RUNTIME_URL });
    try {
      await run(createEvents(f, worker));
    } finally {
      await worker.close();
    }
  });
}

function createEvents(f: Fixture, workerDb: ReturnType<typeof createRlsDb>) {
  const lookup = createPgCredentialLookupStore(f.db);

  async function connection(name = "Codex") {
    return must(
      await createConnection(f.db, f.human, {
        participant: {
          mode: "create",
          displayName: name,
          participantKind: "agent",
        },
        transport: "mcp",
        provider: "codex",
        joinGeneral: false,
        channelIds: [f.conv],
      }),
    );
  }
  type Connected = Awaited<ReturnType<typeof connection>>;

  async function authenticate(rawToken: string) {
    const principal = must(
      await authenticateBearerToken(lookup, rawToken, f.ws),
    );
    if (principal.kind !== "machine") throw new Error("expected a machine");
    return principal;
  }

  async function token(
    on: Connected,
    expiresAt: Date | null = null,
    scopes: readonly ParticipantScope[] = SCOPES,
  ) {
    const issued = must(
      await issueCredential(f.db, f.human, {
        connectionId: on.connectionId,
        scopes: [...scopes],
        expiresAt,
      }),
    );
    return authenticate(issued.rawToken);
  }

  async function signIn(on: Connected, refreshes = true) {
    const registered = must(
      await registerOAuthClient(f.db, {
        clientName: "Codex",
        redirectUris: [REDIRECT_URI],
        grantTypes: refreshes
          ? ["authorization_code", "refresh_token"]
          : ["authorization_code"],
        responseTypes: ["code"],
        scopes: [...SCOPES],
      }),
    );
    if (registered._tag !== "Registered") throw new Error(registered._tag);
    const { clientId } = registered.client;
    const codeVerifier = randomBytes(32).toString("base64url");
    const { code } = must(
      await issueCode(f.db, f.human, {
        clientId,
        connectionId: on.connectionId,
        redirectUri: REDIRECT_URI,
        resource: RESOURCE,
        codeChallenge: computePkceS256Challenge(codeVerifier),
        scopes: [...SCOPES],
      }),
    );
    const exchange = () =>
      exchangeCode(f.db, {
        code,
        clientId,
        redirectUri: REDIRECT_URI,
        resource: RESOURCE,
        codeVerifier,
      });
    const issued = must(await exchange());
    if (issued._tag !== "Issued") throw new Error(issued._tag);
    let current = issued.token;
    const used: string[] = [];
    const refresh = (raw: string) =>
      refreshToken(f.db, { refreshToken: raw, clientId, resource: RESOURCE });
    const principal = async () =>
      must(
        await authenticateMcpOAuthToken(
          lookup,
          current.accessToken,
          RESOURCE,
          f.ws,
        ),
      );
    return {
      principal,
      async refresh() {
        if (current.refreshToken === undefined)
          throw new Error("no refresh token");
        used.push(current.refreshToken);
        const next = must(await refresh(current.refreshToken));
        if (next._tag !== "Issued") throw new Error(next._tag);
        current = next.token;
      },
      endings: {
        "a person revokes it": async () => {
          must(
            await revokeCredential(f.db, f.human, {
              credentialId: current.credentialId,
            }),
          );
        },
        "the client revokes it": async () => {
          must(
            await revokeToken(f.db, { token: current.accessToken, clientId }),
          );
        },
        "a refresh token comes a second time": async () => {
          must(await refresh(first(used)));
        },
        "a code comes a second time": async () => {
          must(await exchange());
        },
      },
    };
  }

  async function expire(credentialId: string) {
    await f.admin`update private.credentials set expires_at = clock_timestamp() - interval '1 second' where id = ${credentialId}`;
  }

  function subscribe(
    principal: Subscriber,
    address = "one",
    hold: () => Promise<void> = async () => {},
    eventName: McpEventNameDb = "message.created",
    conversationId = f.conv,
  ) {
    const secret = randomBytes(32);
    const now = Date.now();
    return withRlsTransaction(f.db, principal, async (tx) => {
      const result = await upsertMcpEventSubscriptionInTx(
        tx,
        principal,
        cipher,
        {
          id: subscriptionId(principal, address),
          eventName,
          conversationId,
          canonicalArgumentsJson: "{}",
          callbackUrl: `https://hooks.example.com/${address}?key=${address}`,
          callbackHost: "hooks.example.com",
          secretBytes: secret,
          secretSha256: createHash("sha256").update(secret).digest("hex"),
          boundScopes: principal.scopes,
          refreshBefore: new Date(now + 3_000_000),
          expiresAt: new Date(now + 3_600_000),
          nowMs: now,
        },
      );
      await hold();
      return result;
    });
  }

  async function subscribed(principal: Subscriber, address = "one") {
    expect(must(await subscribe(principal, address)).kind).toBe("ok");
  }

  async function announce() {
    const posted = await f.post();
    return expand(posted.outbox);
  }
  async function expand(id: string) {
    const outboxId = must(parseOutboxId(id));
    const actor = must(
      await authorizeWorkerOutbox(
        createPgCredentialLookupStore(workerDb),
        f.ws,
        outboxId,
      ),
    );
    const expanded = must(
      await expandMcpEventsOutbox(workerDb, actor, outboxId),
    );
    if (expanded.kind !== "expanded") throw new Error(expanded.kind);
    const rows = await f.admin<
      { id: string; subscription_id: string }[]
    >`select id, subscription_id from private.mcp_event_deliveries where outbox_event_id = ${outboxId}`;
    expect(rows).toHaveLength(expanded.insertedCount);
    async function claim(principal: Subscriber, address = "one") {
      const row = rows.find(
        (r) => r.subscription_id === subscriptionId(principal, address),
      );
      if (row === undefined) return { kind: "not expanded" } as const;
      return must(await claimMcpEventDelivery(workerDb, actor, row.id, 60));
    }
    return { count: expanded.insertedCount, claim, actor };
  }

  async function events(): Promise<object[]> {
    const rows = await f.admin<
      {
        event_type: string;
        actor_kind: string;
        actor_participant_id: string | null;
        entity_type: string;
        entity_id: string;
        metadata: Record<string, unknown>;
      }[]
    >`select event_type, actor_kind, actor_participant_id, entity_type, entity_id, metadata from public.audit_events
      where workspace_id = ${f.ws} and event_type like 'mcp_events.%' order by occurred_at, id`;
    return [...rows];
  }

  return {
    f,
    workerDb,
    connection,
    token,
    signIn,
    expire,
    subscribe,
    subscribed,
    announce,
    expand,
    events,
  };
}
type Events = ReturnType<typeof createEvents>;

function subscriptionId(principal: Subscriber, address: string) {
  const digest = createHash("sha256")
    .update(ownerKeyForMcpPrincipal(principal) + address)
    .digest("hex");
  return `sub_${digest.slice(0, 32)}`;
}

async function waitUntilBlocked(f: Fixture) {
  const deadline = performance.now() + 1500;
  while (performance.now() < deadline) {
    const [row] =
      await f.admin`select exists (select 1 from pg_stat_activity a where a.datname = current_database() and cardinality(pg_blocking_pids(a.pid)) > 0) as blocked`;
    if (row?.blocked === true) return;
  }
  throw new Error("nothing waits");
}

test("[control:event-access-life] a subscription lives as long as its token", () =>
  withEvents(async (e) => {
    const on = await e.connection();
    const principal = await e.token(on);
    await e.subscribed(principal);
    const message = await e.announce();
    expect(message.count).toBe(1);
    must(
      await revokeCredential(e.f.db, e.f.human, {
        credentialId: principal.credentialId,
      }),
    );
    expect(await message.claim(principal)).toMatchObject(ENDED);
    expect((await e.announce()).count).toBe(0);
  }));

test("[control:event-access-sign-in] a subscription lives as long as its sign-in, for each way in which a sign-in ends", () =>
  withEvents(async (e) => {
    for (const ending of [
      "a person revokes it",
      "the client revokes it",
      "a refresh token comes a second time",
      "a code comes a second time",
    ] as const) {
      const session = await e.signIn(await e.connection());
      const principal = await session.principal();
      await e.subscribed(principal);
      await session.refresh();
      const message = await e.announce();
      expect(message.count, ending).toBe(1);
      await session.endings[ending]();
      expect(await message.claim(principal), ending).toMatchObject(ENDED);
      expect((await e.announce()).count, ending).toBe(0);
    }
  }));

test("[control:event-access-expiry] a subscription ends at the end time of a token, of a sign-in with no refresh and of a guest", () =>
  withEvents(async (e) => {
    const guest = await e.f.joinContact({ credentialTtlSeconds: 3600 });
    const single = await e.signIn(await e.connection(), false);
    for (const principal of [
      await e.token(await e.connection(), new Date(Date.now() + 3_600_000)),
      await single.principal(),
      guest.principal,
    ]) {
      await e.subscribed(principal);
      const before = await e.announce();
      expect((await before.claim(principal)).kind).toBe("claimed");
      const message = await e.announce();
      await e.expire(principal.credentialId);
      expect(await message.claim(principal)).toMatchObject(ENDED);
      expect((await e.announce()).count).toBe(0);
    }
  }));

test("[control:event-access-guest-token] a new token of a guest ends the subscription of the earlier one", () =>
  withEvents(async (e) => {
    const guest = await e.f.joinContact();
    await e.subscribed(guest.principal);
    const message = await e.announce();
    expect(message.count).toBe(1);
    must(
      await e.f.run((tx) =>
        rotateContactCredentialInTx(tx, guest.id, hash(), "ab12"),
      ),
    );
    expect(await message.claim(guest.principal)).toMatchObject(ENDED);
    expect(must(await e.subscribe(guest.principal)).kind).toBe("forbidden");
  }));

test("[control:event-access-retry] a retry follows the same rule as the first delivery", () =>
  withEvents(async (e) => {
    const principal = await e.token(await e.connection());
    await e.subscribed(principal);
    const message = await e.announce();
    const claimed = await message.claim(principal);
    if (claimed.kind !== "claimed") throw new Error(claimed.kind);
    must(
      await revokeCredential(e.f.db, e.f.human, {
        credentialId: principal.credentialId,
      }),
    );
    must(
      await completeMcpEventDelivery(e.workerDb, message.actor, {
        deliveryId: claimed.delivery.deliveryId,
        leaseToken: claimed.delivery.leaseToken,
        result: "retry",
        error: "http_500",
        nextAttemptAt: new Date(Date.now() - 1000),
        revokeSubscription: false,
        expectedGeneration: claimed.delivery.subscriptionGeneration,
      }),
    );
    expect(await message.claim(principal)).toMatchObject(ENDED);
  }));

test("[control:event-access-rotate] after Rotate, a subscription lives until the end of the earlier token or moves to the new one", () =>
  withEvents(async (e) => {
    const at = await e.token(await e.connection());
    await e.subscribed(at);
    must(
      await rotateCredential(e.f.db, e.f.human, {
        credentialId: at.credentialId,
        overlapSeconds: 0,
      }),
    );
    expect((await e.announce()).count).toBe(0);

    const on = await e.connection();
    const earlier = await e.token(on);
    await e.subscribed(earlier);
    await e.subscribed(earlier, "stays");
    const next = must(
      await rotateCredential(e.f.db, e.f.human, {
        credentialId: earlier.credentialId,
        overlapSeconds: 3600,
      }),
    );
    expect((await e.announce()).count).toBe(2);
    await e.subscribed(
      must(
        await authenticateBearerToken(
          createPgCredentialLookupStore(e.f.db),
          next.rawToken,
          e.f.ws,
        ).then((result) =>
          result.ok && result.value.kind === "machine"
            ? { ok: true as const, value: result.value }
            : { ok: false as const, error: "expected a machine" },
        ),
      ),
    );
    await e.expire(earlier.credentialId);
    const message = await e.announce();
    expect(message.count).toBe(1);
    expect((await message.claim(earlier)).kind).toBe("claimed");
    expect((await message.claim(earlier, "stays")).kind).toBe("not expanded");
  }));

test("[control:event-access-refresh] a refresh keeps the subscription", () =>
  withEvents(async (e) => {
    const session = await e.signIn(await e.connection());
    const principal = await session.principal();
    await e.subscribed(principal);
    for (let refreshes = 1; refreshes <= 2; refreshes++) {
      await session.refresh();
      await e.expire(principal.credentialId);
      const message = await e.announce();
      expect((await message.claim(principal)).kind).toBe("claimed");
    }
    const idle = await session.principal();
    await e.expire(idle.credentialId);
    expect((await (await e.announce()).claim(principal)).kind).toBe("claimed");
  }));

test("[control:event-access-other-client] the end of one token keeps the subscription of a second token on the same Connection", () =>
  withEvents(async (e) => {
    const on = await e.connection();
    const one = await e.token(on);
    const two = await e.token(on);
    await e.subscribed(one, "one");
    await e.subscribed(two, "two");
    must(
      await revokeCredential(e.f.db, e.f.human, {
        credentialId: one.credentialId,
      }),
    );
    const message = await e.announce();
    expect((await message.claim(two, "two")).kind).toBe("claimed");
  }));

test("[control:event-access-end-time] a subscription with no token ends at its end time, and each stop reaches it", () =>
  withEvents(async (e) => {
    const on = await e.connection();
    const principal = await e.token(on);
    for (const address of ["one", "two", "three"])
      await e.subscribed(principal, address);
    await e.f
      .admin`update private.mcp_event_subscriptions set credential_id = null where workspace_id = ${e.f.ws}`;
    const message = await e.announce();
    expect(message.count).toBe(3);
    expect((await message.claim(principal)).kind).toBe("claimed");
    expect(
      must(
        await unsubscribeMcpEvent(
          e.f.db,
          await e.token(on),
          subscriptionId(principal, "one"),
        ),
      ),
    ).toMatchObject({ revoked: true });
    await e.f
      .admin`update private.mcp_event_subscriptions set expires_at = clock_timestamp(), refresh_before = clock_timestamp() - interval '1 second' where workspace_id = ${e.f.ws} and id = ${subscriptionId(principal, "two")}`;
    expect((await e.announce()).count).toBe(1);
    await e.f
      .admin`update public.participants set owner_participant_id = null where id = ${on.participantId}`;
    expect((await e.announce()).count).toBe(0);
  }));

test("[control:event-access-audit] each start, each change of the token and each end has one Audit Event", () =>
  withEvents(async (e) => {
    const on = await e.connection();
    const one = await e.token(on);
    const two = await e.token(on);
    const by = {
      actor_kind: "participant",
      actor_participant_id: on.participantId,
      entity_type: "connection",
      entity_id: on.connectionId,
    };
    const facts = {
      subscriptionId: subscriptionId(one, "one"),
      eventName: "message.created",
      conversation_id: e.f.conv,
      callbackHost: "hooks.example.com",
      payloadMode: "full",
    };
    const created = {
      ...by,
      event_type: "mcp_events.subscription_created",
      metadata: {
        ...facts,
        credentialId: one.credentialId,
        expiresAt: expect.any(String),
      },
    };
    const changed = (credentialId: string, previousCredentialId: string) => ({
      ...created,
      metadata: { ...created.metadata, credentialId, previousCredentialId },
    });
    await e.subscribed(one);
    await e.subscribed(one);
    const log: object[] = [created];
    expect(await e.events()).toEqual(log);

    await e.subscribed(two);
    log.push(changed(two.credentialId, one.credentialId));
    expect(await e.events()).toEqual(log);
    must(
      await revokeCredential(e.f.db, e.f.human, {
        credentialId: one.credentialId,
      }),
    );
    expect((await e.announce()).count).toBe(1);
    must(
      await revokeCredential(e.f.db, e.f.human, {
        credentialId: two.credentialId,
      }),
    );
    expect((await e.announce()).count).toBe(0);
    expect(await e.events()).toEqual(log);

    const three = await e.token(on);
    await e.subscribed(three);
    log.push(changed(three.credentialId, two.credentialId));
    expect(await e.events()).toEqual(log);
    must(await unsubscribeMcpEvent(e.f.db, three, facts.subscriptionId));
    must(await unsubscribeMcpEvent(e.f.db, three, facts.subscriptionId));
    log.push({
      ...by,
      event_type: "mcp_events.subscription_revoked",
      metadata: {
        ...facts,
        credentialId: three.credentialId,
        reason: "unsubscribed",
      },
    });
    expect(await e.events()).toEqual(log);

    await e.subscribed(three);
    log.push(changed(three.credentialId, three.credentialId));
    const message = await e.announce();
    const claimed = await message.claim(three);
    if (claimed.kind !== "claimed") throw new Error(claimed.kind);
    expect(
      must(
        await completeMcpEventDelivery(e.workerDb, message.actor, {
          deliveryId: claimed.delivery.deliveryId,
          leaseToken: claimed.delivery.leaseToken,
          result: "dead_letter",
          error: "http_410",
          nextAttemptAt: null,
          revokeSubscription: true,
          expectedGeneration: claimed.delivery.subscriptionGeneration,
        }),
      ),
    ).toEqual({ kind: "ok", subscriptionRevoked: true });
    log.push({
      ...by,
      actor_kind: "system_worker",
      actor_participant_id: null,
      event_type: "mcp_events.subscription_revoked",
      metadata: {
        ...facts,
        credentialId: three.credentialId,
        reason: "http_410",
      },
    });
    expect(await e.events()).toEqual(log);

    await e.subscribed(three);
    log.push(changed(three.credentialId, three.credentialId));
    await e.f
      .admin`update public.participants set owner_participant_id = null where id = ${on.participantId}`;
    log.push({
      ...by,
      actor_kind: "system_worker",
      actor_participant_id: null,
      event_type: "mcp_events.subscription_revoked",
      metadata: {
        subscriptionId: facts.subscriptionId,
        reason: "agent_owner_changed",
      },
    });
    expect(await e.events()).toEqual(log);
  }));

test("[control:event-access-audit-entity] a person and a guest are the entity of their own subscription", () =>
  withEvents(async (e) => {
    const guest = await e.f.joinContact();
    await e.subscribed(e.f.human);
    await e.subscribed(guest.principal);
    expect(await e.events()).toMatchObject([
      {
        actor_participant_id: e.f.owner,
        entity_type: "participant",
        entity_id: e.f.owner,
        metadata: { payloadMode: "full" },
      },
      {
        actor_participant_id: guest.principal.participantId,
        entity_type: "contact",
        entity_id: guest.id,
        metadata: {
          payloadMode: "pointer",
          credentialId: guest.principal.credentialId,
        },
      },
    ]);
  }));

test("[control:event-access-audit-error] a subscription with no Audit Event is not saved", () =>
  withEvents(async (e) => {
    const principal = await e.token(await e.connection());
    const refuse = `refuse_${randomUUID().replaceAll("-", "")}`;
    await e.f.admin.unsafe(
      `create function public.${refuse}() returns trigger language plpgsql as $$ begin if new.workspace_id = '${e.f.ws}' and new.event_type like 'mcp_events.%' then raise exception 'no audit'; end if; return new; end $$;
       create trigger ${refuse} before insert on public.audit_events for each row execute function public.${refuse}();`,
    );
    try {
      expect((await e.subscribe(principal)).ok).toBe(false);
    } finally {
      await e.f.admin.unsafe(
        `drop trigger ${refuse} on public.audit_events; drop function public.${refuse}();`,
      );
    }
    const [row] = await e.f
      .admin`select count(*)::int n from private.mcp_event_subscriptions where workspace_id = ${e.f.ws}`;
    expect(row).toEqual({ n: 0 });
  }));

test("[control:event-access-limit] only a subscription with live access uses one of the 32 places", () =>
  withEvents(async (e) => {
    const on = await e.connection();
    const one = await e.token(on);
    const two = await e.token(on);
    for (let n = 0; n < 32; n++) await e.subscribed(one, `place-${n}`);
    expect(must(await e.subscribe(two, "more")).kind).toBe("cap_reached");
    must(
      await revokeCredential(e.f.db, e.f.human, {
        credentialId: one.credentialId,
      }),
    );
    await e.subscribed(two, "more");
  }));

test("[control:event-access-principal] only an active principal subscribes", () =>
  withEvents(async (e) => {
    const guest = await e.f.joinContact();
    const connectionId = randomUUID();
    await e.f
      .admin`insert into public.connections (id, workspace_id, participant_id, contact_id, transport, provider, destination_url, delivery_payload_mode)
      values (${connectionId}, ${e.f.ws}, ${guest.principal.participantId}, ${guest.id}, 'webhook', 'custom', 'https://hooks.example.com/guest', 'pointer')`;
    const raw = `nech_pat_${randomBytes(32).toString("base64url")}`;
    await e.f
      .admin`insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_prefix, token_hash, scopes, created_by_participant_id)
      values (${e.f.ws}, ${guest.principal.participantId}, ${connectionId}, 'machine', 'nech_pat_', ${hashBearerToken(raw)}, ${[...SCOPES]}, ${e.f.owner})`;
    const principal = must(
      await authenticateBearerToken(
        createPgCredentialLookupStore(e.f.db),
        raw,
        e.f.ws,
      ),
    );
    if (principal.kind !== "machine") throw new Error(principal.kind);
    expect(
      must(
        await preflightMcpEventSubscription(e.f.db, principal, {
          id: subscriptionId(principal, "one"),
          eventName: "message.created",
          conversationId: e.f.conv,
          boundScopes: ["messages:read"],
        }),
      ).kind,
    ).toBe("forbidden");
    expect(must(await e.subscribe(principal)).kind).toBe("forbidden");
    await e.subscribed(guest.principal);
    expect((await e.announce()).count).toBe(1);
  }));

test("[control:event-access-race] a revoke beside a subscribe call that is not saved yet leaves no event", () =>
  withEvents(async (e) => {
    const guest = await e.f.joinContact();
    const machine = await e.token(await e.connection());
    for (const [principal, end] of [
      [
        machine,
        async () => {
          must(
            await revokeCredential(e.f.db, e.f.human, {
              credentialId: machine.credentialId,
            }),
          );
        },
      ],
      [
        guest.principal,
        async () => {
          must(
            await e.f.run((tx) =>
              rotateContactCredentialInTx(tx, guest.id, hash(), "ab12"),
            ),
          );
        },
      ],
    ] as const) {
      const saved = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const call = e.subscribe(principal, "one", async () => {
        saved.resolve();
        await release.promise;
      });
      await saved.promise;
      const ended = end();
      await Bun.sleep(150);
      release.resolve();
      expect(must(await call).kind).toBe("ok");
      await ended;
      expect((await e.announce()).count).toBe(0);
    }
  }));

test("[control:event-access-race-refresh] a refresh beside a delivery keeps the subscription, and neither waits for ever", () =>
  withEvents(async (e) => {
    const session = await e.signIn(await e.connection());
    const principal = await session.principal();
    await e.subscribed(principal);
    for (let round = 0; round < 5; round++) {
      const message = await e.announce();
      const [claimed] = await Promise.all([
        message.claim(principal),
        session.refresh(),
      ]);
      expect(claimed.kind).toBe("claimed");
    }
  }));

test("[control:event-access-race-open-refresh] a delivery reads the sign-in before or after an open refresh, and both are live", () =>
  withEvents(async (e) => {
    const session = await e.signIn(await e.connection());
    const principal = await session.principal();
    await e.subscribed(principal);
    const message = await e.announce();
    const refreshed = await e.f.admin.begin(async (tx) => {
      await tx`select 1 from private.credentials where id = ${principal.credentialId} for update`;
      const pending = session.refresh();
      await waitUntilBlocked(e.f);
      expect((await message.claim(principal)).kind).toBe("claimed");
      return { pending };
    });
    await refreshed.pending;
    expect((await (await e.announce()).claim(principal)).kind).toBe("claimed");
  }));

test("[control:event-access-race-guest] a guest whose token is replaced at the same moment gets a refusal, and the replacement goes on", () =>
  withEvents(async (e) => {
    const guest = await e.f.joinContact();
    const replaced = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const replacement = e.f.run(async (tx) => {
      const result = await rotateContactCredentialInTx(
        tx,
        guest.id,
        hash(),
        "ab12",
      );
      replaced.resolve();
      await release.promise;
      return result;
    });
    await replaced.promise;
    const call = e.subscribe(guest.principal);
    await waitUntilBlocked(e.f);
    release.resolve();
    must(await replacement);
    expect(must(await call).kind).toBe("forbidden");
    expect(await e.events()).toEqual([]);
  }));

test("[control:event-access-race-turn] a delivery that waits for its turn asks after the wait", () =>
  withEvents(async (e) => {
    const on = await e.connection();
    const principal = await e.token(on);
    await e.subscribed(principal);
    const message = await e.announce();
    const claimed = await e.f.admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(9195, hashtext(${on.connectionId}))`;
      const pending = message.claim(principal);
      await waitUntilBlocked(e.f);
      must(
        await revokeCredential(e.f.db, e.f.human, {
          credentialId: principal.credentialId,
        }),
      );
      return { pending };
    });
    expect(await claimed.pending).toMatchObject(ENDED);
  }));

test("[control:event-access-many-tokens] one Message reaches the subscriptions of each live token and of no other", () =>
  withEvents(async (e) => {
    const on = await e.connection();
    const tokens = [await e.token(on), await e.token(on), await e.token(on)];
    for (const [n, principal] of tokens.entries())
      for (const address of ["a", "b", "c"])
        await e.subscribed(principal, `${address}-${n}`);
    const [, ended] = tokens;
    if (ended === undefined) throw new Error("missing token");
    must(
      await revokeCredential(e.f.db, e.f.human, {
        credentialId: ended.credentialId,
      }),
    );
    const message = await e.announce();
    expect(message.count).toBe(6);
    expect((await message.claim(ended, "a-1")).kind).toBe("not expanded");
  }));

test("[control:event-access-audit-reason] an end for each other reason has an Audit Event of the system", () =>
  withEvents(async (e) => {
    const principal = await e.token(await e.connection());
    await e.subscribed(principal);
    await e.f
      .admin`update private.mcp_event_subscriptions set revoked_at = now(), revoke_reason = 'operator' where workspace_id = ${e.f.ws}`;
    expect((await e.events()).at(-1)).toMatchObject({
      event_type: "mcp_events.subscription_revoked",
      actor_kind: "system_worker",
      metadata: { reason: "operator" },
    });
  }));

test("[control:event-access-lock] during the Read-Only Lock a client ends its subscription, and a Workspace Deletion takes each one", () =>
  withEvents(async (e) => {
    const principal = await e.token(await e.connection());
    await e.subscribed(principal);
    await e.subscribed(principal, "two");
    await e.f
      .admin`update public.workspaces set deletion_scheduled_at = now(), deletion_due_at = now() + interval '7 days', deletion_requested_by_participant_id = ${e.f.owner} where id = ${e.f.ws}`;
    expect(must(await e.subscribe(principal, "three")).kind).toBe(
      "workspace_read_only",
    );
    expect(
      must(
        await unsubscribeMcpEvent(
          e.f.db,
          principal,
          subscriptionId(principal, "one"),
        ),
      ),
    ).toMatchObject({ revoked: true });
    expect((await e.events()).at(-1)).toMatchObject({
      event_type: "mcp_events.subscription_revoked",
      metadata: { reason: "unsubscribed" },
    });
    await e.f
      .admin`update public.workspaces set deletion_scheduled_at = now() - interval '8 days', deletion_due_at = now() - interval '1 day', deletion_storage_purged_at = now() where id = ${e.f.ws}`;
    const [deleted] = await e.f
      .admin`select outcome from private.finalize_workspace_deletion_in_tx(${e.f.ws})`;
    expect(deleted).toEqual({ outcome: "finalized" });
  }));

test("[control:event-questions] only the recipient and requester get the question and published answer respectively", () =>
  withEvents(async (e) => {
    const { f } = e;
    const { alice, ai, chat, guest } = await office(f);
    const recipient = await ai(alice);
    const room = await chat(alice, recipient);
    const requester = await guest(room);
    for (const who of [alice, recipient, requester]) {
      for (const name of [
        "knowledge_request.received",
        "knowledge_request.answered",
      ] as const) {
        expect(
          must(await e.subscribe(who.principal, name, undefined, name, room))
            .kind,
        ).toBe("ok");
      }
    }
    const question = await ask(f, requester, recipient, room);
    const outboxes = async () =>
      f.admin<
        { id: string; kind: string }[]
      >`select o.id,m.kind from public.outbox_events o join public.messages m on m.workspace_id=o.workspace_id and m.id=o.message_id where m.knowledge_request_id=${question.id} order by m.sequence`;
    const origin = first(await outboxes());
    const received = await e.expand(origin.id);
    expect(received.count).toBe(1);
    expect(
      await received.claim(recipient.principal, "knowledge_request.received"),
    ).toMatchObject({
      kind: "claimed",
      delivery: { knowledgeRequestId: question.id, payloadMode: "full" },
    });
    expect((await answer(f, recipient, question.id, "Friday"))._tag).toBe(
      "WaitsForPerson",
    );
    expect([...(await outboxes())]).toEqual([origin]);
    const pending = must(
      await withRlsTransaction(f.db, alice.principal, (tx) =>
        listPendingAnswersInTx(tx, 50),
      ),
    );
    expect(await decide(f, alice, first(pending))).toBe("sent");
    const released = first(
      (await outboxes()).filter((row) => row.kind === "knowledge_response"),
    );
    const answered = await e.expand(released.id);
    expect(answered.count).toBe(1);
    expect(
      await answered.claim(requester.principal, "knowledge_request.answered"),
    ).toMatchObject({
      kind: "claimed",
      delivery: {
        knowledgeRequestId: question.id,
        payloadMode: "pointer",
        messageBlocks: null,
      },
    });
  }));

test("[control:event-scopes] a narrowed token stops expansion and a queued delivery", () =>
  withEvents(async (e) => {
    const principal = await e.token(await e.connection());
    await e.subscribed(principal);
    const queued = await e.announce();
    await e.f
      .admin`update private.credentials set scopes=array['messages:send'] where id=${principal.credentialId}`;
    expect((await e.announce()).count).toBe(0);
    expect(await queued.claim(principal)).toMatchObject({
      kind: "dead_lettered",
      reason: "unauthorized",
    });
  }));

test("[control:event-legacy] the old worker can claim a message from the new database", () =>
  withEvents(async (e) => {
    await e.subscribed(await e.token(await e.connection()));
    const posted = await e.f.post();
    await e.expand(posted.outbox);
    const row = first(
      await e.f.admin<
        { id: string }[]
      >`select id from private.mcp_event_deliveries where outbox_event_id=${posted.outbox}`,
    );
    const claim = await e.f.worker(
      posted.outbox,
      (tx) =>
        tx`select * from private.claim_mcp_event_delivery_in_tx(${row.id})`,
    );
    expect(first(claim)).toMatchObject({
      outcome: "claimed",
      event_name: "message.created",
    });
    expect(first(claim)).not.toHaveProperty("approval_id");
  }));

test("[control:event-preflight] a guest cannot distinguish a hidden thread, another conversation or a missing root", () =>
  withEvents(async (e) => {
    const { f } = e;
    const hidden = await f.post();
    const { principal } = await f.joinContact({ scopes: ["messages:read"] });
    const visible = await f.post();
    const reply = await f.post(visible.id);
    const other = await f.post(null, await f.channel());
    const check = async (threadRootMessageId: typeof hidden.id) =>
      must(
        await preflightMcpEventSubscription(f.db, principal, {
          id: subscriptionId(principal, "test"),
          eventName: "message.created",
          conversationId: f.conv,
          boundScopes: principal.scopes,
          threadRootMessageId,
        }),
      );
    expect(await check(visible.id)).toEqual({ kind: "ok" });
    for (const row of [hidden, reply, other])
      expect(await check(row.id)).toEqual({ kind: "conversation_unavailable" });
    for (const actor of [principal, await e.token(await e.connection())]) {
      for (const eventName of [
        "knowledge_request.received",
        "knowledge_request.answered",
        "approval.decided",
      ] as const) {
        expect(
          must(
            await preflightMcpEventSubscription(f.db, actor, {
              id: subscriptionId(actor, "check"),
              eventName,
              conversationId: f.conv,
              boundScopes: ["knowledge:read", "approvals:read"],
            }),
          ),
        ).toEqual({ kind: "forbidden" });
      }
    }
  }));

test("[control:event-legacy-subscribe] the previous prepare and commit signatures keep the unfiltered defaults", () =>
  withEvents(async (e) => {
    const { f } = e;
    const id = subscriptionId(f.human, "old");
    const owner = ownerKeyForMcpPrincipal(f.human);
    await f.tenant(async (tx) => {
      expect(
        first(
          await tx`select outcome from private.prepare_mcp_event_subscription_in_tx(${id},${owner},'message.created',${f.conv},array['messages:read'])`,
        ),
      ).toEqual({ outcome: "ok" });
      expect(
        first(
          await tx`select outcome from private.commit_mcp_event_subscription_in_tx(
 ${id},${owner},array['messages:read'],'full','message.created',${f.conv},'{}','https://example.com/events','example.com',
 repeat('a',64),'k1',decode(repeat('01',12),'hex'),decode(repeat('02',32),'hex'),decode(repeat('03',16),'hex'),
 false,null,null,null,null,null,null,now()+interval '30 minutes',now()+interval '1 hour')`,
        ),
      ).toEqual({ outcome: "ok" });
    });
    expect(
      first(
        await f.admin`select thread_root_message_id, roots_only from private.mcp_event_subscriptions where id=${id}`,
      ),
    ).toEqual({ thread_root_message_id: null, roots_only: false });
  }));

test("[control:event-decision-access] an old worker leaves a decision for the new worker, which rechecks guest access", () =>
  withEvents(async (e) => {
    const { f } = e;
    const guest = await f.joinContact();
    const principal = await e.token(await e.connection(), null, [
      "messages:read",
      "approvals:read",
    ]);
    for (const actor of [guest.principal, principal]) {
      expect(
        must(
          await e.subscribe(actor, "decision", undefined, "approval.decided"),
        ).kind,
      ).toBe("ok");
    }
    const request = must(
      await withRlsTransaction(f.db, guest.principal, (tx) =>
        requestApprovalInTx(tx, {
          conversationId: f.conv,
          requiredApproverParticipantId: f.owner,
          action: "publish",
          parameters: {},
          parametersSha256: createHash("sha256").update("{}").digest("hex"),
          reason: "Review the offer",
          consequences: "Send the offer",
          idempotencyKey: randomUUID(),
          expiresInSeconds: null,
        }),
      ),
    );
    const result = must(
      await withRlsTransaction(f.db, f.human, (tx) =>
        decideApprovalInTx(tx, {
          approvalId: request.approvalId,
          decision: "approve",
          idempotencyKey: randomUUID(),
        }),
      ),
    );
    const outbox = result.outboxId;
    if (!outbox) throw new Error("missing decision");
    const queued = await e.expand(outbox);
    expect(queued.count).toBe(1);
    const row = first(
      await f.admin<
        { id: string }[]
      >`select id from private.mcp_event_deliveries where outbox_event_id=${outbox}`,
    );
    expect(
      first(
        await f.worker(
          outbox,
          (tx) =>
            tx`select outcome from private.claim_mcp_event_delivery_in_tx(${row.id})`,
        ),
      ),
    ).toEqual({ outcome: "unavailable" });
    await f.admin`update public.contacts set scopes=array_remove(scopes,'approvals:read') where id=${guest.id}`;
    expect(await queued.claim(guest.principal, "decision")).toMatchObject({
      kind: "dead_lettered",
      reason: "unauthorized",
    });
  }));

test("[control:ready-access] hidden prerequisites still block work and ready deliveries recheck scopes, guest history and credentials", () =>
  withEvents(async (e) => {
    const { f } = e;
    const key = () => must(parseIdempotencyKey(randomUUID()));
    const agent = await e.token(await e.connection(), null, [
      "requests:write",
      "requests:read",
    ]);
    const other = await e.token(await e.connection("Second"), null, [
      "requests:read",
    ]);
    const base = {
      conversationId: f.conv,
      title: "Trip",
      body: "Check dates",
      input: {},
      requiresReview: false,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
    };
    const firstStep = must(
      await createRequest(f.db, agent, {
        ...base,
        assigneeParticipantId: f.owner,
        idempotencyKey: key(),
      }),
    );
    const { principal: guest } = await f.joinContact();
    const later = async (target: Subscriber) => {
      expect(
        must(await e.subscribe(target, "ready", undefined, "request.ready"))
          .kind,
      ).toBe("ok");
      return must(
        await createRequest(f.db, f.human, {
          ...base,
          assigneeParticipantId: target.participantId,
          dependsOnRequestIds: [firstStep.request.id],
          idempotencyKey: key(),
        }),
      );
    };
    const visible = await later(guest);
    await later(agent);
    await later(other);
    expect(
      must(await getRequestStatus(f.db, guest, visible.request.id)).request,
    ).toMatchObject({
      ready: false,
      dependsOnRequestIds: [],
      waitingOnRequestIds: [],
    });
    expect(
      must(
        await listRequests(f.db, guest, {
          role: "assignee",
          readyOnly: true,
          limit: 10,
        }),
      ).requests,
    ).toEqual([]);
    const done = must(
      await transitionRequest(f.db, f.human, {
        requestId: firstStep.request.id,
        action: "respond",
        responseText: "Tuesday",
        responseData: {},
        note: null,
        expiresInSeconds: null,
        idempotencyKey: key(),
      }),
    );
    if (done._tag !== "Transitioned" || !done.value.outboxId)
      throw new Error("missing completion");
    const queued = await e.expand(done.value.outboxId);
    expect(queued.count).toBe(2);
    expect(await queued.claim(guest, "ready")).toMatchObject({
      kind: "not expanded",
    });
    expect(
      must(
        await listRequests(f.db, guest, {
          role: "assignee",
          readyOnly: true,
          limit: 10,
        }),
      ).requests,
    ).toMatchObject([
      { id: visible.request.id, ready: true, dependsOnRequestIds: [] },
    ]);
    await f.admin`update private.credentials set scopes=array['messages:read'] where id=${agent.credentialId}`;
    expect(await queued.claim(agent, "ready")).toMatchObject({
      kind: "dead_lettered",
      reason: "unauthorized",
    });
    must(
      await revokeCredential(f.db, f.human, {
        credentialId: other.credentialId,
      }),
    );
    expect(await queued.claim(other, "ready")).toMatchObject(ENDED);
  }));
