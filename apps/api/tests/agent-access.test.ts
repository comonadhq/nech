import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createAgentAccessFixture,
  field,
  record,
  type Ai,
  type Human,
} from "./support/agent-access";

const NEW_ADDRESS = "https://hooks.partner-company.com/new";
const INBOUND_SECRET = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;

interface Operation {
  readonly name: string;
  readonly method: "POST" | "PATCH";
  readonly path: string;
  readonly body: (ai: Ai) => Readonly<Record<string, unknown>>;
}

const OPERATIONS: readonly Operation[] = [
  {
    name: "add a Connection",
    method: "POST",
    path: "/v1/connections",
    body: (ai) => ({
      participantId: ai.participantId,
      transport: "webhook",
      provider: "custom",
      destinationUrl: NEW_ADDRESS,
    }),
  },
  {
    name: "make a token",
    method: "POST",
    path: "/v1/connection-credentials",
    body: (ai) => ({
      connectionId: ai.connectionId,
      scopes: ["messages:read"],
    }),
  },
  {
    name: "replace a token",
    method: "POST",
    path: "/v1/connection-credentials/rotate",
    body: (ai) => ({ credentialId: ai.credentialId, overlapSeconds: 0 }),
  },
  {
    name: "change the webhook address",
    method: "PATCH",
    path: "/v1/connections",
    body: (ai) => ({
      connectionId: ai.connectionId,
      destinationUrl: NEW_ADDRESS,
    }),
  },
  {
    name: "clear the webhook address",
    method: "PATCH",
    path: "/v1/connections",
    body: (ai) => ({ connectionId: ai.connectionId, destinationUrl: null }),
  },
  {
    name: "change the payload mode",
    method: "PATCH",
    path: "/v1/connections",
    body: (ai) => ({
      connectionId: ai.connectionId,
      deliveryPayloadMode: "pointer",
    }),
  },
  {
    name: "change the provider",
    method: "PATCH",
    path: "/v1/connections",
    body: (ai) => ({ connectionId: ai.connectionId, provider: "gemini-cli" }),
  },
  {
    name: "set the outbound secret",
    method: "POST",
    path: "/v1/connection-signing-secrets",
    body: (ai) => ({ connectionId: ai.connectionId, purpose: "outbound_sign" }),
  },
  {
    name: "set the inbound secret",
    method: "POST",
    path: "/v1/connection-signing-secrets",
    body: (ai) => ({
      connectionId: ai.connectionId,
      purpose: "inbound_verify",
      secret: INBOUND_SECRET,
    }),
  },
  {
    name: "send one failed delivery again",
    method: "POST",
    path: "/v1/deliveries/redrive",
    body: (ai) => ({ mode: "single", deliveryId: ai.deliveryId }),
  },
  {
    name: "send all failed deliveries again",
    method: "POST",
    path: "/v1/deliveries/redrive",
    body: (ai) => ({ mode: "batch", connectionId: ai.connectionId }),
  },
];

describe("who can give access to an AI", () => {
  let fixture: ReturnType<typeof createAgentAccessFixture>;
  beforeAll(() => {
    fixture = createAgentAccessFixture();
  });
  afterAll(() => fixture.close());

  async function stored(ws: string) {
    const [rows] = await fixture.admin`
      select
        (select jsonb_agg(to_jsonb(t) order by t.id) from public.connections t where t.workspace_id = ${ws}) as connections,
        (select jsonb_agg(to_jsonb(t) order by t.id) from private.credentials t where t.workspace_id = ${ws}) as credentials,
        (select jsonb_agg(to_jsonb(t) order by t.id) from private.connection_secrets t where t.workspace_id = ${ws}) as secrets,
        (select jsonb_agg(to_jsonb(t) order by t.id) from public.deliveries t where t.workspace_id = ${ws}) as deliveries,
        (select count(*)::int from public.audit_events t where t.workspace_id = ${ws}) as audit_events`;
    return record(rows);
  }

  function call(ai: Ai, person: Human, operation: Operation) {
    return fixture.request(
      ai.ws,
      person,
      operation.method,
      operation.path,
      operation.body(ai),
    );
  }

  async function refusals(ai: Ai, person: Human) {
    const before = await stored(ai.ws);
    const lookupsBefore = fixture.lookups.length;
    const outcomes = [];
    for (const operation of OPERATIONS) {
      const response = await call(ai, person, operation);
      const message = response.ok
        ? ""
        : field(record(await response.json()).error, "message");
      outcomes.push({
        operation: operation.name,
        status: response.status,
        saysWhoCan: message.startsWith("Only the owner of an AI can "),
      });
    }
    expect(outcomes).toEqual(
      OPERATIONS.map(({ name }) => ({
        operation: name,
        status: 403,
        saysWhoCan: true,
      })),
    );
    expect(await stored(ai.ws)).toEqual(before);
    expect(fixture.lookups.length).toBe(lookupsBefore);
  }

  async function successes(person: Human, makeAi: () => Promise<Ai>) {
    const outcomes = [];
    for (const operation of OPERATIONS) {
      const response = await call(await makeAi(), person, operation);
      outcomes.push({
        operation: operation.name,
        failure: response.ok ? null : await response.text(),
      });
    }
    expect(outcomes).toEqual(
      OPERATIONS.map(({ name }) => ({ operation: name, failure: null })),
    );
  }

  for (const role of ["owner", "admin", "member"] as const) {
    test(`[control:access-foreign-ai-refused] a person with the role ${role} gives no access to the AI of a different person, and nothing changes`, async () => {
      const ws = await fixture.workspace();
      const person = await fixture.human(ws, "member");
      const ai = await fixture.ai(ws, person, { transport: "webhook" });
      await refusals(ai, await fixture.human(ws, role));
    });

    test(`[control:access-no-owner-refused] a person with the role ${role} gives no access to an AI with no Agent Owner`, async () => {
      const ws = await fixture.workspace();
      const ai = await fixture.ai(ws, null, { transport: "webhook" });
      await refusals(ai, await fixture.human(ws, role));
    });

    test(`[control:access-own-ai-allowed] an Agent Owner with the role ${role} uses each function on the own AI`, async () => {
      const ws = await fixture.workspace();
      const person = await fixture.human(ws, role);
      await successes(person, () =>
        fixture.ai(ws, person, { transport: "webhook" }),
      );
    });
  }

  for (const role of ["owner", "admin"] as const) {
    test(`[control:access-service-managed] a Workspace ${role} uses each function on a service of a different person`, async () => {
      const ws = await fixture.workspace();
      const creator = await fixture.human(ws, "admin");
      await successes(await fixture.human(ws, role), () =>
        fixture.ai(ws, creator, { kind: "service", transport: "webhook" }),
      );
    });
  }

  test("[control:access-service-member-refused] a member gives no access to a service, also as its recorded owner", async () => {
    const ws = await fixture.workspace();
    const member = await fixture.human(ws, "member");
    await refusals(
      await fixture.ai(ws, member, { kind: "service", transport: "webhook" }),
      member,
    );
  });

  test("[control:access-admin-revokes] an admin can still revoke a token, a secret, a Connection and the AI of a different person", async () => {
    const ws = await fixture.workspace();
    const person = await fixture.human(ws, "member");
    const manager = await fixture.human(ws, "admin");
    const ai = await fixture.ai(ws, person, { transport: "webhook" });
    const secret = await fixture.request(
      ws,
      person,
      "POST",
      "/v1/connection-signing-secrets",
      { connectionId: ai.connectionId, purpose: "outbound_sign" },
    );
    const revoke = async (path: string, target: Record<string, string>) =>
      (
        await fixture.request(
          ws,
          manager,
          "DELETE",
          `${path}?${new URLSearchParams(target).toString()}`,
        )
      ).status;
    expect({
      token: await revoke("/v1/connection-credentials", {
        credentialId: ai.credentialId,
      }),
      secret: await revoke("/v1/connection-signing-secrets", {
        secretId: field(await secret.json(), "secretId"),
      }),
      connection: await revoke("/v1/connections", {
        connectionId: ai.connectionId,
      }),
      ai: await revoke("/v1/participants/agents", {
        participantId: ai.participantId,
      }),
    }).toEqual({ token: 200, secret: 200, connection: 200, ai: 200 });
  });

  test("[control:access-token-audit] the Audit Event of a new and a replaced token names the AI and its Agent Owner", async () => {
    const ws = await fixture.workspace();
    const person = await fixture.human(ws, "member");
    const ai = await fixture.ai(ws, person, { transport: "webhook" });
    for (const operation of OPERATIONS) {
      if (!operation.path.startsWith("/v1/connection-credentials")) continue;
      expect((await call(ai, person, operation)).ok).toBe(true);
    }
    const events = await fixture.admin`
      select event_type, actor_participant_id,
             metadata->>'participantId' as participant_id,
             metadata->>'ownerParticipantId' as owner_participant_id
        from public.audit_events
       where workspace_id = ${ws} and event_type like 'credential.%'
       order by event_type`;
    expect(events.map((event) => ({ ...event }))).toEqual(
      ["credential.issued", "credential.rotated"].map((event_type) => ({
        event_type,
        actor_participant_id: person.id,
        participant_id: ai.participantId,
        owner_participant_id: person.id,
      })),
    );
  });
});
