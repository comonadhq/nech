import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  createAgentAccessFixture,
  field,
  PRIVATE_TEXT,
  record,
  type Ai,
  type Human,
} from "./support/agent-access";

const REDIRECT = "http://127.0.0.1:4111/callback";
const ADDRESS = "https://hooks.partner-company.com/new";
const INBOUND_SECRET = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;

describe("a change of the Agent Owner", () => {
  let f: ReturnType<typeof createAgentAccessFixture>;
  beforeAll(() => {
    f = createAgentAccessFixture();
  });
  afterAll(() => f.close());

  async function call(ai: Ai, person: Human, path: string, body: unknown) {
    const response = await f.request(ai.ws, person, "POST", path, body);
    if (response.status >= 300) {
      throw new Error(`${path} ${response.status} ${await response.text()}`);
    }
    return record(await response.json());
  }

  async function tokenRequest(form: Readonly<Record<string, string>>) {
    const response = await f.app.request("/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    });
    return { status: response.status, body: record(await response.json()) };
  }

  async function signIn(ai: Ai, person: Human) {
    const clientId = randomUUID();
    await f.admin`insert into private.oauth_clients (id, client_name, redirect_uris, scopes) values (${clientId}, 'Codex', ${[REDIRECT]}, ${["messages:read"]})`;
    const verifier = randomBytes(32).toString("base64url");
    const approved = await call(ai, person, "/v1/oauth/approve", {
      clientId,
      redirectUri: REDIRECT,
      codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
      codeChallengeMethod: "S256",
      scopes: ["messages:read"],
      target: { mode: "existing", connectionId: ai.connectionId },
    });
    const { body } = await tokenRequest({
      grant_type: "authorization_code",
      client_id: clientId,
      code: field(approved, "code"),
      redirect_uri: REDIRECT,
      code_verifier: verifier,
    });
    return {
      clientId,
      access: field(body, "access_token"),
      refresh: field(body, "refresh_token"),
    };
  }
  type SignIn = Awaited<ReturnType<typeof signIn>>;

  async function refresh(session: SignIn) {
    const { status, body } = await tokenRequest({
      grant_type: "refresh_token",
      client_id: session.clientId,
      refresh_token: session.refresh,
    });
    return status === 200
      ? {
          clientId: session.clientId,
          access: field(body, "access_token"),
          refresh: field(body, "refresh_token"),
        }
      : null;
  }

  async function issueToken(ai: Ai, person: Human) {
    const made = await call(ai, person, "/v1/connection-credentials", {
      connectionId: ai.connectionId,
      scopes: ["messages:read"],
    });
    return {
      id: field(made, "credentialId"),
      secret: field(made, "rawToken"),
    };
  }

  async function reads(ai: Ai, bearer: string) {
    if (!bearer.startsWith("nech_mcp_")) {
      const response = await f.app.request(
        `/v1/messages?conversationId=${ai.conversationId}`,
        {
          headers: {
            authorization: `Bearer ${bearer}`,
            "x-nech-workspace-id": ai.ws,
          },
        },
      );
      const text = await response.text();
      return text.includes(PRIVATE_TEXT) ? "reads" : response.status;
    }
    const response = await f.app.request("/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${bearer}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "messages_list",
          arguments: { conversationId: ai.conversationId },
        },
      }),
    });
    const text = await response.text();
    return text.includes(PRIVATE_TEXT) ? "reads" : response.status;
  }

  async function setAddress(ai: Ai, person: Human) {
    const response = await f.request(
      ai.ws,
      person,
      "PATCH",
      "/v1/connections",
      {
        connectionId: ai.connectionId,
        destinationUrl: ADDRESS,
      },
    );
    expect(response.status).toBe(200);
  }

  const setSecret = (ai: Ai, person: Human, purpose: string) =>
    call(ai, person, "/v1/connection-signing-secrets", {
      connectionId: ai.connectionId,
      purpose,
      ...(purpose === "inbound_verify" ? { secret: INBOUND_SECRET } : {}),
    });

  async function subscribe(ai: Ai) {
    await f.admin`insert into private.mcp_event_subscriptions (id, workspace_id, owner_key, owner_participant_id, principal_kind, connection_id, bound_scopes, payload_mode, event_name, canonical_arguments_json, callback_url, callback_host, secret_sha256, secret_key_id, secret_iv, secret_ciphertext, secret_auth_tag, expires_at, refresh_before)
      values (${`sub_${randomBytes(16).toString("hex")}`}, ${ai.ws}, ${`connection:${ai.connectionId}`}, ${ai.participantId}, 'machine', ${ai.connectionId}, ${["messages:read"]}, 'pointer', 'message.created', '{}', 'https://events.partner-company.com/in', 'events.partner-company.com', ${"a".repeat(64)}, 'access1', ${randomBytes(12)}, ${randomBytes(32)}, ${randomBytes(16)}, now() + interval '1 day', now() + interval '12 hours')`;
  }

  async function changeOwner(ai: Ai, person: Human, next: Human | null) {
    const [row] =
      await f.admin`select profile_revision from public.participants where id = ${ai.participantId}`;
    return f.request(ai.ws, person, "POST", "/v1/participants/admin-profile", {
      participantId: ai.participantId,
      expectedRevision: row?.profile_revision,
      ownerParticipantId: next?.id ?? null,
    });
  }

  async function live(ai: Ai) {
    const [row] = await f.admin`
      select
        (select count(distinct r.family_id)::int from private.oauth_refresh_tokens r join private.credentials k on k.id = r.access_credential_id where r.connection_id = ${ai.connectionId} and ((r.revoked_at is null and r.consumed_at is null) or (k.revoked_at is null and k.expires_at > now()))) as sign_ins,
        (select count(*)::int from private.credentials where connection_id = ${ai.connectionId} and usage = 'bearer' and token_prefix = 'nech_pat_' and revoked_at is null) as tokens,
        (select count(*)::int from private.connection_secrets where connection_id = ${ai.connectionId} and revoked_at is null) as secrets,
        (select count(*)::int from private.credentials where connection_id = ${ai.connectionId} and usage = 'webhook_binding' and revoked_at is null) as bindings,
        (select count(*)::int from public.connections where id = ${ai.connectionId} and destination_url is not null) as addresses,
        (select count(*)::int from private.mcp_event_subscriptions where connection_id = ${ai.connectionId} and revoked_at is null) as subscriptions`;
    return { ...record(row) };
  }
  const NOTHING = {
    sign_ins: 0,
    tokens: 0,
    secrets: 0,
    bindings: 0,
    addresses: 0,
    subscriptions: 0,
  };

  async function ended(ai: Ai) {
    const rows = await f.admin`
      select event_type, actor_kind, actor_participant_id, metadata ->> 'reason' as reason
        from public.audit_events
       where workspace_id = ${ai.ws} and metadata ->> 'reason' in ('agent_owner_changed', 'made_by_different_person')`;
    return rows
      .map((row) => ({ ...row }))
      .sort((a, b) =>
        field(a, "event_type") < field(b, "event_type") ? -1 : 1,
      );
  }

  async function connection(ai: Ai) {
    const [row] =
      await f.admin`select status, revoke_reason from public.connections where id = ${ai.connectionId}`;
    return { ...record(row) };
  }

  const endForeignAccess = (ai: Ai) =>
    f.admin`select private.end_agent_access(${ai.ws}, ${ai.participantId}, null, 'made_by_different_person', false) as ended`.then(
      ([row]) => row?.ended,
    );

  async function team(transport: "mcp" | "webhook") {
    const ws = await f.workspace();
    const admin = await f.human(ws, "admin");
    const first = await f.human(ws, "member");
    const second = await f.human(ws, "member");
    const ai = await f.ai(ws, first, { transport });
    return { ws, admin, first, second, ai };
  }

  async function messages(ai: Ai) {
    const rows = await f.admin`
      select m.sender_participant_id as sender, m.blocks -> 0 ->> 'text' as text, c.kind,
             (select array_agg(cm.participant_id::text) from public.conversation_members cm where cm.conversation_id = c.id) as members,
             (select count(*)::int from public.inbox_items i where i.message_id = m.id) as inbox
        from public.messages m join public.conversations c on c.id = m.conversation_id
       where m.workspace_id = ${ai.ws} and m.blocks -> 0 ->> 'text' like 'Nech sends%'
       order by m.blocks -> 0 ->> 'text'`;
    return rows.map((row) => ({ ...row }));
  }

  async function notSent(ai: Ai) {
    const rows =
      await f.admin`select actor_participant_id as actor, metadata from public.audit_events where workspace_id = ${ai.ws} and entity_id = ${ai.participantId} and event_type = 'participant.owner_message_not_sent'`;
    return rows.map((row) => ({ ...row }));
  }

  async function ownerOf(ai: Ai) {
    const [row] =
      await f.admin`select owner_participant_id from public.participants where id = ${ai.participantId}`;
    return row?.owner_participant_id;
  }

  const dm = (from: Human, to: Human, text: string) => ({
    sender: from.id,
    text,
    kind: "dm",
    members: expect.arrayContaining([from.id, to.id]),
    inbox: 1,
  });

  test("[control:owner-change-ends-access] a new Agent Owner ends each sign-in and token of the earlier one, and the new one signs in", async () => {
    const { admin, first, second, ai } = await team("mcp");
    const used = await signIn(ai, first);
    const refreshed = await refresh(await signIn(ai, first));
    if (refreshed === null) throw new Error("the refresh failed");
    const token = await issueToken(ai, first);
    await subscribe(ai);
    expect([
      await reads(ai, used.access),
      await reads(ai, refreshed.access),
      await reads(ai, token.secret),
    ]).toEqual(["reads", "reads", "reads"]);

    expect((await changeOwner(ai, admin, second)).status).toBe(200);

    expect([
      await reads(ai, used.access),
      await reads(ai, refreshed.access),
      await reads(ai, token.secret),
    ]).toEqual([401, 401, 401]);
    expect([await refresh(used), await refresh(refreshed)]).toEqual([
      null,
      null,
    ]);
    expect(await live(ai)).toEqual(NOTHING);
    const by = {
      actor_kind: "participant",
      actor_participant_id: admin.id,
      reason: "agent_owner_changed",
    };
    expect(await ended(ai)).toEqual([
      { event_type: "credential.revoked", ...by },
      { event_type: "mcp_events.subscription_revoked", ...by },
      { event_type: "oauth.token_revoked", ...by },
      { event_type: "oauth.token_revoked", ...by },
    ]);
    expect(await connection(ai)).toEqual({
      status: "active",
      revoke_reason: null,
    });

    const next = await signIn(ai, second);
    expect(await reads(ai, next.access)).toBe("reads");
  });

  test("[control:owner-change-ends-webhook] a new Agent Owner ends the address, the secrets and the tokens of a webhook", async () => {
    const { admin, first, second, ai } = await team("webhook");
    await setAddress(ai, first);
    await setSecret(ai, first, "outbound_sign");
    await setSecret(ai, first, "inbound_verify");
    expect(await live(ai)).toEqual({
      ...NOTHING,
      tokens: 1,
      secrets: 2,
      bindings: 1,
      addresses: 1,
    });

    expect((await changeOwner(ai, admin, second)).status).toBe(200);

    expect(await live(ai)).toEqual(NOTHING);
    expect((await ended(ai)).map((row) => row.event_type)).toEqual([
      "connection.destination_updated",
      "connection_secret.revoked",
      "connection_secret.revoked",
      "credential.revoked",
    ]);
  });

  test("[control:owner-change-webhook-reason] a webhook keeps the reason until it has an address and an outbound secret again", async () => {
    for (const order of ["address first", "secret first"]) {
      const { admin, first, second, ai } = await team("webhook");
      await setAddress(ai, first);
      await setSecret(ai, first, "outbound_sign");
      expect((await changeOwner(ai, admin, second)).status).toBe(200);
      const reason = async () => (await connection(ai)).revoke_reason;
      const steps = [
        () => setAddress(ai, second),
        () => setSecret(ai, second, "outbound_sign"),
      ];
      const [step, last] =
        order === "address first" ? steps : [...steps].reverse();
      await step?.();
      expect(await reason()).toBe("agent_owner_changed");
      await last?.();
      expect(await reason()).toBeNull();
      const cleared = await f.request(
        ai.ws,
        second,
        "PATCH",
        "/v1/connections",
        { connectionId: ai.connectionId, destinationUrl: null },
      );
      expect(cleared.status).toBe(200);
      expect(await reason()).toBeNull();
    }
  });

  test("[control:owner-change-long-history] a change of the owner touches only the live rows of an AI with many refreshes", async () => {
    const { admin, first, second, ai } = await team("mcp");
    const sessions = [];
    for (let count = 0; count < 3; count += 1) {
      sessions.push(await signIn(ai, first));
    }
    await f.admin`
      with history as (
        select r.family_id, r.client_id, r.resource, gen_random_uuid() as credential, gen_random_uuid() as token, n
          from private.oauth_refresh_tokens r, generate_series(1, 100) n
         where r.connection_id = ${ai.connectionId}
      ), old_credentials as (
        insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_prefix, oauth_resource, token_hash, token_hint, scopes, created_at, expires_at)
        select credential, ${ai.ws}, ${ai.participantId}, ${ai.connectionId}, 'machine', 'nech_mcp_', resource, md5(credential::text) || md5(token::text), 'hint', array['messages:read'], now() - make_interval(hours => n + 1), now() - make_interval(hours => n)
          from history returning id
      )
      insert into private.oauth_refresh_tokens (token_hash, family_id, client_id, workspace_id, connection_id, access_credential_id, resource, scopes, created_at, expires_at, consumed_at)
      select md5(token::text) || md5(credential::text), family_id, client_id, ${ai.ws}, ${ai.connectionId}, credential, resource, array['messages:read'], now() - interval '1 hour', now() + interval '1 day', now()
        from history where (select count(*) from old_credentials) > 0`;
    expect((await changeOwner(ai, admin, second)).status).toBe(200);
    for (const session of sessions) {
      expect(await reads(ai, session.access)).toBe(401);
      expect(await refresh(session)).toBeNull();
    }
    const [rows] = await f.admin`
      select count(*) filter (where revoked_at is not null)::int as ended, count(*)::int as total
        from private.credentials where connection_id = ${ai.connectionId}`;
    expect({ ...rows }).toEqual({ ended: 3, total: 303 });
  });

  test("[control:owner-change-idle-client] a sign-in with an expired access token ends with a reason that the page can show", async () => {
    const { admin, first, second, ai } = await team("mcp");
    const idle = await signIn(ai, first);
    await f.admin`update private.credentials set created_at = now() - interval '3 hours', expires_at = now() - interval '2 hours' where connection_id = ${ai.connectionId}`;
    expect((await changeOwner(ai, admin, second)).status).toBe(200);
    expect(await refresh(idle)).toBeNull();
    const reasons =
      await f.admin`select revoke_reason, revoked_at is not null as ended from private.credentials where connection_id = ${ai.connectionId}`;
    expect(reasons.map((row) => ({ ...row }))).toEqual([
      { revoke_reason: "agent_owner_changed", ended: true },
    ]);
  });

  test("[control:owner-change-own-access] an AI with no Agent Owner that goes to the person who made its access keeps it", async () => {
    const { admin, first, second, ai } = await team("mcp");
    const own = await signIn(ai, first);
    const foreign = await issueToken(ai, first);
    await f.admin`update private.credentials set created_by_participant_id = ${second.id} where id = ${foreign.id}`;
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.participants set owner_participant_id = null where id = ${ai.participantId}`;
    });
    expect((await changeOwner(ai, admin, first)).status).toBe(200);
    expect(await reads(ai, own.access)).toBe("reads");
    expect(await reads(ai, foreign.secret)).toBe(401);
    expect(await connection(ai)).toEqual({
      status: "active",
      revoke_reason: null,
    });
  });

  test("[control:owner-change-stale] a change from an old page ends nothing and sends nothing", async () => {
    const { ws, admin, first, second, ai } = await team("mcp");
    const session = await signIn(ai, first);
    await f.admin`update public.participants set profile_revision = 7 where id = ${ai.participantId}`;
    const response = await f.request(
      ws,
      admin,
      "POST",
      "/v1/participants/admin-profile",
      {
        participantId: ai.participantId,
        expectedRevision: 6,
        ownerParticipantId: second.id,
      },
    );
    expect(response.status).toBe(409);
    expect(await reads(ai, session.access)).toBe("reads");
    expect(await messages(ai)).toEqual([]);
    expect(await ended(ai)).toEqual([]);
  });

  test("[control:owner-change-unassigned] an AI with no Agent Owner has no access, also when no record names the maker", async () => {
    const { admin, first, ai } = await team("webhook");
    const token = await issueToken(ai, first);
    await f.admin`update private.credentials set created_by_participant_id = null where id = ${token.id}`;
    expect((await changeOwner(ai, admin, null)).status).toBe(200);
    expect(await live(ai)).toEqual(NOTHING);
    expect(await reads(ai, token.secret)).toBe(401);
  });

  test("[control:owner-change-return] an AI that goes to a new owner and back ends the access two times", async () => {
    const { admin, first, second, ai } = await team("mcp");
    const before = await signIn(ai, first);
    expect((await changeOwner(ai, admin, second)).status).toBe(200);
    const between = await signIn(ai, second);
    expect((await changeOwner(ai, admin, first)).status).toBe(200);
    expect([
      await reads(ai, before.access),
      await reads(ai, between.access),
    ]).toEqual([401, 401]);
    expect(await live(ai)).toEqual(NOTHING);
    expect(await reads(ai, (await signIn(ai, first)).access)).toBe("reads");
  });

  test("[control:owner-change-other-fields] a change of the profile and a service with a new owner end nothing", async () => {
    const { ws, admin, first, second, ai } = await team("mcp");
    const session = await signIn(ai, first);
    const described = await f.request(
      ws,
      admin,
      "POST",
      "/v1/participants/admin-profile",
      {
        participantId: ai.participantId,
        expectedRevision: 0,
        description: "Writes the reports",
        ownerParticipantId: first.id,
      },
    );
    expect(described.status).toBe(200);
    expect(await reads(ai, session.access)).toBe("reads");

    const service = await f.ai(ws, admin, { kind: "service" });
    const used = await signIn(service, admin);
    expect((await changeOwner(service, admin, second)).status).toBe(200);
    expect(await reads(service, used.access)).toBe("reads");
    expect(await ended(ai)).toEqual([]);
  });

  test("[control:foreign-access-rightful-stays] the Agent Owner keeps each access on a Connection where a different person also had access", async () => {
    const { first, second, ai } = await team("webhook");
    await f.admin`update public.connections set transport = 'mcp' where id = ${ai.connectionId}`;
    const plain = await signIn(ai, first);
    const refreshed = await refresh(await signIn(ai, first));
    if (refreshed === null) throw new Error("the refresh failed");
    const token = await issueToken(ai, first);
    const replaced = await call(
      ai,
      first,
      "/v1/connection-credentials/rotate",
      { credentialId: ai.credentialId, overlapSeconds: 0 },
    );
    const foreignSignIn = await refresh(await signIn(ai, first));
    if (foreignSignIn === null) throw new Error("the refresh failed");
    const foreignToken = await issueToken(ai, first);
    await f.admin`update private.oauth_authorization_codes set approved_by_participant_id = ${second.id} where client_id = ${foreignSignIn.clientId}`;
    await f.admin`update private.credentials set created_by_participant_id = ${second.id} where id = ${foreignToken.id}`;
    await f.admin`update public.connections set transport = 'webhook' where id = ${ai.connectionId}`;
    await setAddress(ai, first);
    await setSecret(ai, first, "outbound_sign");
    await setSecret(ai, first, "inbound_verify");
    await f.admin`update public.connections set transport = 'mcp' where id = ${ai.connectionId}`;

    expect(await endForeignAccess(ai)).toBe(2);

    expect([
      await reads(ai, foreignSignIn.access),
      await reads(ai, foreignToken.secret),
      await refresh(foreignSignIn),
    ]).toEqual([401, 401, null]);
    expect([
      await reads(ai, plain.access),
      await reads(ai, refreshed.access),
      await reads(ai, token.secret),
      await reads(ai, field(replaced, "rawToken")),
    ]).toEqual(["reads", "reads", "reads", "reads"]);
    const again = await refresh(refreshed);
    if (again === null) throw new Error("the refresh failed");
    expect(await reads(ai, again.access)).toBe("reads");
    expect(await live(ai)).toEqual({
      sign_ins: 2,
      tokens: 2,
      secrets: 2,
      bindings: 1,
      addresses: 1,
      subscriptions: 0,
    });
    expect(await ended(ai)).toEqual(
      ["credential.revoked", "oauth.token_revoked"].map((event_type) => ({
        event_type,
        actor_kind: "system_worker",
        actor_participant_id: null,
        reason: "made_by_different_person",
      })),
    );
    expect(await endForeignAccess(ai)).toBe(0);
  });

  test("[control:foreign-access-webhook] a secret and an address of a different person end, and an address with no record stays", async () => {
    const { first, second, ai } = await team("webhook");
    await setAddress(ai, first);
    await setSecret(ai, first, "outbound_sign");
    await setSecret(ai, first, "inbound_verify");
    await f.admin`update private.connection_secrets set created_by_participant_id = ${second.id} where connection_id = ${ai.connectionId}`;
    await f.admin`insert into public.audit_events (workspace_id, actor_participant_id, event_type, entity_type, entity_id, metadata, occurred_at) values (${ai.ws}, ${second.id}, 'connection.destination_updated', 'connection', ${ai.connectionId}, '{"cleared":false,"destinationHost":"hooks.partner-company.com"}', now() + interval '1 second')`;
    const unknown = await f.ai(ai.ws, first, { transport: "webhook" });

    expect(await endForeignAccess(ai)).toBe(3);
    expect(await live(ai)).toEqual({ ...NOTHING, tokens: 1 });
    expect(await endForeignAccess(unknown)).toBe(0);
    expect(await live(unknown)).toEqual({
      ...NOTHING,
      tokens: 1,
      addresses: 1,
    });
  });

  test("[control:foreign-access-inbound-shared] the inbound binding stays while the Agent Owner has a live secret on it", async () => {
    const { first, second, ai } = await team("webhook");
    await setSecret(ai, first, "inbound_verify");
    await f.admin`update private.connection_secrets set created_by_participant_id = ${second.id} where connection_id = ${ai.connectionId}`;
    await f.admin`update private.credentials set created_by_participant_id = ${second.id} where connection_id = ${ai.connectionId} and usage = 'webhook_binding'`;
    await call(ai, first, "/v1/connection-signing-secrets", {
      connectionId: ai.connectionId,
      purpose: "inbound_verify",
      secret: `whsec_${Buffer.alloc(32, 9).toString("base64")}`,
      overlapSeconds: 600,
    });
    expect((await live(ai)).secrets).toBe(2);
    expect(await endForeignAccess(ai)).toBe(1);
    expect(await live(ai)).toEqual({
      ...NOTHING,
      tokens: 1,
      secrets: 1,
      bindings: 1,
      addresses: 1,
    });
  });

  test("[control:owner-change-refresh-race] a refresh at the same moment never leaves the earlier owner with access", async () => {
    const { admin, first, second, ai } = await team("mcp");
    const people = [second, first];
    for (let round = 0; round < 6; round += 1) {
      const [next, present] = round % 2 === 0 ? people : [...people].reverse();
      if (next === undefined || present === undefined) throw new Error("round");
      const session = await signIn(ai, present);
      const [changed, renewed] = await Promise.all([
        changeOwner(ai, admin, next),
        refresh(session),
      ]);
      expect(changed.status).toBe(200);
      expect(await live(ai)).toEqual(NOTHING);
      if (renewed !== null) {
        expect(await reads(ai, renewed.access)).toBe(401);
        expect(await refresh(renewed)).toBeNull();
      }
    }
  });

  test("[control:owner-change-busy-access] a change that cannot lock the access changes nothing", async () => {
    const { admin, first, second, ai } = await team("mcp");
    const session = await signIn(ai, first);
    await f.admin.begin(async (tx) => {
      await tx`select 1 from private.credentials where connection_id = ${ai.connectionId} for update`;
      expect((await changeOwner(ai, admin, second)).status).toBe(503);
    });
    const [row] =
      await f.admin`select owner_participant_id from public.participants where id = ${ai.participantId}`;
    expect(row?.owner_participant_id).toBe(first.id);
    expect(await reads(ai, session.access)).toBe("reads");
  });

  const LOST =
    "Nech sends this message for The admin, who changed the owner of your AI Codex. The new owner is The member. The access of Codex that you made ended. The new owner can read the Conversations of Codex, also the Messages from before this change.";
  const GOT =
    "Nech sends this message for The admin, who made you the owner of the AI Codex. You can read the Conversations of Codex, also the Messages from before this change. Each access of Codex that you did not make ended. If Codex stopped, open Connections and connect it again.";

  test("[control:owner-message-sent] both owners get one direct message in the name of the admin, and the API answer has the same text", async () => {
    const { admin, first, second, ai } = await team("mcp");
    const response = await changeOwner(ai, admin, second);
    expect(record(await response.json()).ownerChange).toEqual({
      effect:
        "The change ends each access of Codex that The member did not make: sign-ins, tokens, signing secrets and webhook addresses. It also ends all event subscriptions of Codex. If Codex stops, The member must connect it again.",
      messages: [
        { recipientParticipantId: first.id, text: LOST, sent: true },
        { recipientParticipantId: second.id, text: GOT, sent: true },
      ],
    });
    expect(await messages(ai)).toEqual([
      dm(admin, first, LOST),
      dm(admin, second, GOT),
    ]);
    expect(await notSent(ai)).toEqual([]);

    const back = await changeOwner(ai, admin, first);
    expect(back.status).toBe(200);
    expect(await messages(ai)).toHaveLength(4);
    const [conversations] =
      await f.admin`select count(*)::int as dms from public.conversations where workspace_id = ${ai.ws} and kind = 'dm'`;
    expect(conversations?.dms).toBe(2);
  });

  test("[control:owner-message-self] the person who makes the change gets no message", async () => {
    const { ws, admin, first, second } = await team("mcp");
    const own = await f.ai(ws, admin);
    expect((await changeOwner(own, admin, second)).status).toBe(200);
    expect(await messages(own)).toEqual([dm(admin, second, GOT)]);

    const other = await team("mcp");
    expect((await changeOwner(other.ai, other.admin, other.admin)).status).toBe(
      200,
    );
    expect(await messages(other.ai)).toEqual([
      dm(
        other.admin,
        other.first,
        LOST.replace("is The member", "is The admin"),
      ),
    ]);
    expect(first.id).not.toBe(other.first.id);
  });

  test("[control:owner-message-same-owner] a change of other fields and a service send no message and give no owner change", async () => {
    const { ws, admin, first, second, ai } = await team("mcp");
    const same = await changeOwner(ai, admin, first);
    expect(record(await same.json()).ownerChange).toBeUndefined();
    const service = await f.ai(ws, first, { kind: "service" });
    const changed = await changeOwner(service, admin, second);
    expect(record(await changed.json()).ownerChange).toBeUndefined();
    expect(await messages(ai)).toEqual([]);
  });

  const BLOCKED = {
    "the usage limit is full": {
      reason: "QuotaExceeded",
      block: async (ws: string) => {
        await f.admin`update public.usage_limits set max_monthly_messages = 1 where workspace_id = ${ws}`;
        await f.admin`insert into public.usage_counters (workspace_id, period_start, messages_count) values (${ws}, private.billing_period_of(now()), 5) on conflict (workspace_id, period_start) do update set messages_count = 5`;
      },
    },
    "the direct message is closed for the admin": {
      reason: "Forbidden",
      block: async (ws: string, admin: Human, first: Human) => {
        const opened = await f.request(
          ws,
          admin,
          "POST",
          "/v1/direct-messages",
          { participantIds: [first.id] },
        );
        const conversation = field(await opened.json(), "conversationId");
        await f.admin`update public.conversation_members set revoked_at = now(), removal_reason = 'admin_removed' where conversation_id = ${conversation} and participant_id = ${admin.id}`;
      },
    },
    "the earlier owner is gone": {
      reason: "ConversationUnavailable",
      block: async (_ws: string, _admin: Human, first: Human) => {
        await f.admin`update public.participants set revoked_at = now() where id = ${first.id}`;
      },
    },
  } as const;
  for (const name of [
    "the usage limit is full",
    "the direct message is closed for the admin",
    "the earlier owner is gone",
  ] as const) {
    test(`[control:owner-message-not-permitted] the change goes through when ${name}, and an Audit Event records the missing message`, async () => {
      const { ws, admin, first, ai } = await team("mcp");
      const session = await signIn(ai, first);
      await BLOCKED[name].block(ws, admin, first);
      const response = await changeOwner(ai, admin, admin);
      expect(response.status).toBe(200);
      expect(
        record(record(await response.json()).ownerChange).messages,
      ).toEqual([
        {
          recipientParticipantId: first.id,
          text: expect.any(String),
          sent: false,
        },
      ]);
      expect(await ownerOf(ai)).toBe(admin.id);
      expect(await reads(ai, session.access)).toBe(401);
      expect(await messages(ai)).toEqual([]);
      const [empty] =
        await f.admin`select count(*)::int as chats from public.conversations c where c.workspace_id = ${ws} and c.kind = 'dm' and not exists (select 1 from public.conversation_members m where m.conversation_id = c.id and m.revoked_at is not null)`;
      expect(empty?.chats).toBe(0);
      expect(await notSent(ai)).toEqual([
        {
          actor: admin.id,
          metadata: {
            recipientParticipantId: first.id,
            reason: BLOCKED[name].reason,
          },
        },
      ]);
    });
  }

  test("[control:owner-message-policy] a Policy with the smallest limits does not stop the message of a person", async () => {
    const { ws, admin, second, ai } = await team("mcp");
    await f.admin`insert into public.policies (workspace_id, scope, max_hop_depth, max_workflow_messages, burst_per_minute, paused, updated_by_participant_id) values (${ws}, 'workspace', 1, 1, 1, true, ${admin.id})`;
    expect((await changeOwner(ai, admin, second)).status).toBe(200);
    expect(await messages(ai)).toHaveLength(2);
  });

  test("[control:owner-message-read-only] the Read-Only Lock refuses the change as before, and nothing ends", async () => {
    const { ws, admin, first, second, ai } = await team("mcp");
    const session = await signIn(ai, first);
    await f.admin`update public.workspaces set deletion_scheduled_at = now(), deletion_due_at = now() + interval '7 days', deletion_requested_by_participant_id = ${admin.id} where id = ${ws}`;
    expect((await changeOwner(ai, admin, second)).status).toBe(402);
    expect(await ownerOf(ai)).toBe(first.id);
    expect(await reads(ai, session.access)).toBe("reads");
    expect(await messages(ai)).toEqual([]);
  });

  test("[control:owner-message-database-error] a database error in the message changes nothing", async () => {
    const { ws, admin, first, second, ai } = await team("mcp");
    const session = await signIn(ai, first);
    const opened = await f.request(ws, admin, "POST", "/v1/direct-messages", {
      participantIds: [second.id],
    });
    const conversation = field(await opened.json(), "conversationId");
    await f.admin.begin(async (tx) => {
      await tx`select 1 from public.conversations where id = ${conversation} for update`;
      expect((await changeOwner(ai, admin, second)).status).toBe(503);
    });
    expect(await ownerOf(ai)).toBe(first.id);
    expect(await reads(ai, session.access)).toBe("reads");
    expect(await messages(ai)).toEqual([]);
    expect(await ended(ai)).toEqual([]);
  });
});
