import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { hashBearerToken } from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  listWorkChatsContract,
  openWorkItemContract,
  readWorkContract,
  type NechProcessRuntime,
  type StandardSchemaV1,
} from "@nech/runtime";
import postgres from "postgres";
import {
  ADMIN_URL,
  createTestHumanJwtVerifier,
  RUNTIME_URL,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import {
  buildWorkWorld,
  type WorkWorld,
} from "../../../packages/db/tests/work-world";
import { createApiApp } from "../src/main";

async function decode<T>(
  schema: StandardSchemaV1<T, T>,
  response: Response,
): Promise<T> {
  expect(response.status).toBe(200);
  const decoded = await schema["~standard"].validate(await response.json());
  if (decoded.issues) throw new Error(JSON.stringify(decoded.issues));
  return decoded.value;
}

describe("the doors of Work", () => {
  const aiToken = `nech_pat_${randomUUID().replaceAll("-", "")}b06a`;
  let admin: postgres.Sql;
  let db: RlsDb;
  let runtime: NechProcessRuntime;
  let app: ReturnType<typeof createApiApp>;
  let world: WorkWorld;
  let requestId: string;
  let secretId: string;

  beforeAll(async () => {
    admin = postgres(ADMIN_URL, { max: 2, onnotice: () => {} });
    db = createRlsDb({ connectionString: RUNTIME_URL, max: 3 });
    runtime = createProcessRuntime(createRlsProcessLayer(db));
    app = createApiApp({
      runtime,
      lookupStore: createPgCredentialLookupStore(db),
      jwtVerifier: createTestHumanJwtVerifier(),
      publicApiOrigin: "https://api.nech.example",
      webOrigin: "https://app.nech.example",
    });
    world = await buildWorkWorld(admin, db, {
      people: [
        ["alice", "member"],
        ["bob", "member"],
      ],
      ais: [["codex", "alice"]],
      chats: [
        ["general", "public_channel", ["alice", "bob", "codex"]],
        ["secret", "private_channel", ["bob", "codex"]],
      ],
    });
    requestId = await world.addRequest({
      title: "Check the numbers",
      status: "requested",
      chat: "general",
      starter: "bob",
      holder: "alice",
    });
    await world.addHandoff({
      title: "Move the refunds",
      status: "returned",
      chat: "general",
      starter: "alice",
      holder: "codex",
    });
    secretId = await world.addRequest({
      title: "Secret",
      status: "requested",
      chat: "secret",
      starter: "bob",
      holder: "codex",
    });
    const connection = randomUUID();
    const codex = world.person("codex");
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, status)
      values (${connection}, ${world.ws}, ${codex}, 'mcp', 'codex', 'active')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes)
      values (${randomUUID()}, ${world.ws}, ${codex}, ${connection}, 'machine', ${hashBearerToken(aiToken)}, array['requests:read', 'handoffs:read']::text[])`;
  }, 60_000);

  afterAll(async () => {
    await world.endEachItem();
    await runtime.dispose();
    await db.close();
    await admin.end({ timeout: 5 });
  });

  const get = async (path: string, token?: string) =>
    app.request(path, {
      headers: {
        authorization: `Bearer ${token ?? (await signHumanTestJwt(world.userOf("alice")))}`,
        "x-nech-workspace-id": world.ws,
      },
    });

  test("[control:b06-door-list] a person gets both kinds in one list with the count of each group", async () => {
    const response = await get("/v1/work");
    const page = await decode(readWorkContract.outputStandardSchema, response);
    expect(
      page.groups.map(({ group, count, rows }) => [
        group,
        count,
        rows.map(({ title }) => title),
      ]),
    ).toEqual([
      ["needs_you", 2, ["Move the refunds", "Check the numbers"]],
      ["in_progress", 0, []],
      ["silent", 0, []],
      ["waits_for_others", 0, []],
      ["not_started", 0, []],
      ["finished", 0, []],
      ["closed", 0, []],
    ]);
    expect(page.numbers).toEqual({
      waiting: 2,
      inHands: 0,
      openToClaim: 0,
      fits: 0,
    });
    expect(page.openCounts?.kinds).toEqual({ request: 1, handoff: 1 });
    expect(
      page.groups.flatMap(({ rows }) =>
        rows.map(({ title, nextAction, goneSide, line }) => ({
          title,
          nextAction,
          goneSide,
          line,
        })),
      ),
    ).toEqual([
      {
        title: "Move the refunds",
        nextAction: "complete",
        goneSide: null,
        line: null,
      },
      {
        title: "Check the numbers",
        nextAction: "accept",
        goneSide: null,
        line: null,
      },
    ]);
  });

  test("[control:b06-door-item] a person opens one item, and an item that they cannot read looks like no item", async () => {
    const response = await get(`/v1/work/request/${requestId}`);
    const opened = await decode(
      openWorkItemContract.outputStandardSchema,
      response,
    );
    expect(opened.item.title).toBe("Check the numbers");
    expect(opened.actions.slice(0, 4)).toEqual([
      { action: "accept", refusal: null },
      { action: "decline", refusal: null },
      { action: "respond", refusal: null },
      { action: "claim", refusal: "not_yours" },
    ]);
    const [secret, absent] = await Promise.all([
      get(`/v1/work/request/${secretId}`),
      get(`/v1/work/request/${randomUUID()}`),
    ]);
    expect(secret.status).toBe(404);
    expect(await secret.json()).toEqual(await absent.json());
  });

  test("[control:b06-door-chats] a person gets the open chats that they share with somebody", async () => {
    const response = await get(`/v1/work/chats?with=${world.person("codex")}`);
    const { conversations } = await decode(
      listWorkChatsContract.outputStandardSchema,
      response,
    );
    expect(conversations.map(({ channelName }) => channelName)).toEqual([
      "general",
    ]);
  });

  test("[control:b06-door-refusals] a wrong filter gets 400, and an AI gets 403", async () => {
    for (const query of [
      "show=waiting",
      `who=${world.person("bob")}`,
      "state=done",
      "finishedRows=1001",
      "silentRows=-1",
      "conversationId=general",
    ])
      expect({
        query,
        status: (await get(`/v1/work?${query}`)).status,
      }).toEqual({ query, status: 400 });
    for (const path of [
      "/v1/work",
      `/v1/work/request/${requestId}`,
      `/v1/work/chats?with=${world.person("bob")}`,
    ])
      expect({ path, status: (await get(path, aiToken)).status }).toEqual({
        path,
        status: 403,
      });
  });
});
