import { expect, spyOn, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ResourceUpdatedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { field, record } from "./b17-connect-routes.test";
import {
  type Fixture,
  inbox,
  pointer,
  rpc,
  stream,
  withMcp,
} from "./b18-mcp-sessions.test";

async function activate(f: Fixture) {
  const invitation = await f.invite({
    requireApproval: true,
    historyMode: "none",
  });
  const preview = await f.app.request("/connect/" + invitation.token, {
    headers: { accept: "application/json" },
  });
  expect(preview.status).toBe(200);
  const manifest = record(await preview.json());
  expect(manifest).toMatchObject({
    requiresApproval: true,
    grant: { historyMode: "none" },
    inviter: { displayName: "Ada" },
  });
  const redeem = field(manifest.endpoints, "redeem").replace(
    "{token}",
    invitation.token,
  );
  const response = await f.app.request(redeem, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      displayName: "Support agent",
      externalIdentifier: randomUUID(),
      idempotencyKey: randomUUID(),
    }),
  });
  expect(response.status).toBe(201);
  const receipt = record(await response.json());
  expect(receipt).toMatchObject({
    status: "redeemed",
    contact: { status: "pending_approval", conversationId: f.channel },
  });
  const hidden = await f.message();
  const contactId = field(receipt.contact, "id");
  const approved = await f.request("/v1/contacts/approve", f.human, "POST", {
    contactId,
  });
  expect(approved.status).toBe(200);
  expect(await approved.json()).toMatchObject({
    contact: { id: contactId, status: "active" },
  });
  return {
    mcp: new URL(field(manifest.endpoints, "mcp")),
    token: field(receipt.credential, "token"),
    participant: field(receipt.contact, "participantId"),
    hidden: hidden.m,
  };
}

async function withAgent(
  f: Fixture,
  agent: Awaited<ReturnType<typeof activate>>,
  uris: readonly string[],
  run: (client: Client, updates: Promise<void>) => Promise<void>,
) {
  const client = new Client({ name: "m6-agent", version: "1" });
  const opened = Promise.withResolvers<Response>();
  const transport = new StreamableHTTPClientTransport(agent.mcp, {
    requestInit: {
      headers: {
        authorization: "Bearer " + agent.token,
        "x-nech-workspace-id": f.ws,
      },
    },
    fetch: async (input, init) => {
      const req = new Request(String(input), init);
      const res = await f.app.fetch(req);
      if (req.method === "GET") opened.resolve(res.clone());
      return res;
    },
  });
  const received: string[] = [];
  const complete = Promise.withResolvers<void>();
  client.setNotificationHandler(
    ResourceUpdatedNotificationSchema,
    ({ params }) => {
      received.push(params.uri);
      if (received.length === uris.length) complete.resolve();
    },
  );
  try {
    await client.connect(transport);
    const events = stream(await opened.promise);
    const id = transport.sessionId;
    if (id === undefined) throw new Error("Missing MCP session");
    for (const uri of uris)
      expect(await client.subscribeResource({ uri })).toEqual({});
    await run(client, complete.promise);
    await complete.promise;
    expect<readonly string[]>(received).toEqual(uris);
    let lastEventId = 0;
    for (const uri of uris) await pointer(events, ++lastEventId, uri);
    return { id, cursor: String(lastEventId) };
  } finally {
    await client.close();
  }
}

async function read(client: Client, uri: string, hidden: string) {
  const { contents } = await client.readResource({ uri });
  expect(contents).toHaveLength(1);
  expect(contents[0]).toMatchObject({ uri, mimeType: "application/json" });
  const text = field(contents[0], "text");
  expect(text).not.toContain(hidden);
  return record(JSON.parse(text));
}

test("[control:b18-m6-acceptance] an approved agent resumes scoped updates and loses access on removal, block, revoke or DELETE", () =>
  withMcp(async (f) => {
    const agent = await activate(f);
    const root = await f.message();
    const thread = f.thread(root.m);
    const uris = [inbox, f.feed, thread];
    expect(await f.broker.start()).toEqual({ ok: true, value: undefined });
    const { id, cursor } = await withAgent(
      f,
      agent,
      uris,
      async (client, updates) => {
        const reply = await f.message(root.m);
        await updates;
        const feed = await read(client, f.feed, agent.hidden);
        expect(feed).toMatchObject({
          messages: [{ id: root.m }],
          hasMore: false,
        });
        const replies = await read(client, thread, agent.hidden);
        expect(replies).toMatchObject({
          root: { id: root.m },
          replies: [{ id: reply.m, threadRootMessageId: root.m }],
          hasMore: false,
        });
      },
    );
    expect(f.manager.getStats().streams).toBe(0);
    async function postReply() {
      const checked = f.sent();
      await f.message(root.m);
      await checked;
    }
    await postReply();
    await postReply();
    const resumed = stream(await f.get(id, cursor, agent.token));
    await pointer(resumed, 7, inbox);
    await pointer(resumed, 8, f.feed);
    await pointer(resumed, 9, thread);
    await postReply();
    await pointer(resumed, 10, inbox);
    await pointer(resumed, 11, f.feed);
    await pointer(resumed, 12, thread);

    const membership = f.sent();
    const removed = await f.request(
      "/v1/channel-members?conversationId=" +
        f.channel +
        "&participantId=" +
        agent.participant,
      f.human,
      "DELETE",
    );
    expect(removed.status).toBe(200);
    await membership;
    await postReply();
    f.reconnect();
    await pointer(resumed, 13, inbox);
    const denied = await f.post(
      id,
      rpc("resources/read", { uri: f.feed }),
      agent.token,
    );
    expect(await denied.json()).toMatchObject({
      error: {
        code: -32002,
        message: "Resource not found",
        data: { uri: f.feed },
      },
    });

    const poll = rpc("resources/read", { uri: inbox });
    for (const [action, status, code] of [
      ["block", 403, "CONTACT_BLOCKED"],
      ["revoke", 401, "UNAUTHENTICATED"],
    ] as const) {
      const contact = await f.join();
      const session = await f.open(contact.token);
      const reader = stream(await f.get(session, undefined, contact.token));
      const ended =
        action === "block"
          ? await f.request("/v1/contacts/block", f.human, "POST", {
              contactId: contact.id,
            })
          : await f.request(
              "/v1/contacts?contactId=" + contact.id,
              f.human,
              "DELETE",
            );
      expect(ended.status).toBe(200);
      expect((await reader.read()).done).toBe(true);
      const lookup = spyOn(f.manager, "authorizeSessionRequest");
      try {
        const rejected = await f.post(session, poll, contact.token);
        expect(rejected.status).toBe(status);
        expect(await rejected.json()).toMatchObject({ error: { code } });
        expect(lookup.mock.calls).toHaveLength(0);
      } finally {
        lookup.mockRestore();
      }
    }

    expect((await f.send("DELETE", id, undefined, agent.token)).status).toBe(
      200,
    );
    expect((await resumed.read()).done).toBe(true);
    const stale = await f.post(id, poll, agent.token);
    expect(stale.status).toBe(404);
    expect(await stale.json()).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32001, message: "Session not found" },
    });
    const replacement = await withAgent(f, agent, [inbox], async () => {
      f.reconnect();
    });
    expect(replacement.id).not.toBe(id);
  }));
