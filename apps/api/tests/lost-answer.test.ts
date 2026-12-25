import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createPgCredentialLookupStore, createRlsDb } from "@nech/db";
import { createProcessRuntime, createRlsProcessLayer } from "@nech/runtime";
import {
  RUNTIME_URL,
  createTestHumanJwtVerifier,
} from "../../../packages/db/tests/test-env";
import { createApiApp } from "../src/main";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";
import { rpc } from "./b18-mcp-sessions.test";

function cutAfterCommitOf(statement: string) {
  const database = new URL(RUNTIME_URL);
  let state: "wait" | "in transaction" | "cut" | "through" = "wait";
  const proxy = Bun.listen<{ upstream: Promise<Bun.Socket<undefined>> }>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(client) {
        client.data = {
          upstream: Bun.connect<undefined>({
            hostname: database.hostname,
            port: Number(database.port),
            socket: {
              data(_upstream, bytes) {
                if (state === "cut") {
                  state = "through";
                  client.end();
                } else client.write(new Uint8Array(bytes));
              },
              close: () => {
                client.end();
              },
            },
          }),
        };
      },
      async data(client, bytes) {
        const copy = new Uint8Array(bytes);
        const text = new TextDecoder().decode(copy);
        if (state === "wait" && text.includes(statement))
          state = "in transaction";
        else if (state === "in transaction" && /\bcommit\b/i.test(text))
          state = "cut";
        (await client.data.upstream).write(copy);
      },
      async close(client) {
        (await client.data.upstream).end();
      },
    },
  });
  const url = new URL(RUNTIME_URL);
  url.port = String(proxy.port);
  url.searchParams.set("sslmode", "disable");
  return {
    url: url.href,
    wasCut: () => state === "through",
    stop: () => {
      proxy.stop(true);
    },
  };
}

async function withLostCommit(
  statement: string,
  run: (
    request: (path: string, token: string, body: unknown) => Promise<Response>,
    f: ConnectFixture,
  ) => Promise<void>,
) {
  await withConnect(async (f) => {
    const wire = cutAfterCommitOf(statement);
    const db = createRlsDb({ connectionString: wire.url, max: 2 });
    const runtime = createProcessRuntime(createRlsProcessLayer(db));
    const app = createApiApp({
      runtime,
      lookupStore: createPgCredentialLookupStore(db),
      jwtVerifier: createTestHumanJwtVerifier(),
    });
    try {
      await run(
        async (path, token, body) =>
          app.request(path, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: "Bearer " + token,
              "x-nech-workspace-id": f.ws,
            },
            body: JSON.stringify(body),
          }),
        f,
      );
      expect(wire.wasCut()).toBe(true);
    } finally {
      await runtime.dispose();
      await db.close();
      wire.stop();
    }
  });
}

async function toolError(response: Response) {
  const { result } = record(await response.json());
  const [content] = Array(record(result).content).flat();
  return record(record(JSON.parse(field(content, "text"))).error);
}

const UNKNOWN =
  "The database did not answer. Nech does not know if the change was saved.";

test("[control:lost-commit-key] after a lost answer to a commit, an AI hears that the state is unknown, and the same key saves no second Message", () =>
  withLostCommit("append_message_in_tx", async (request, f) => {
    const send = {
      conversationId: f.channel,
      idempotencyKey: randomUUID(),
      blocks: [{ type: "text", text: "Sent one time" }],
    };
    const call = rpc("tools/call", { name: "messages_send", arguments: send });
    expect(await toolError(await request("/mcp", f.human, call))).toEqual({
      code: "STORAGE_UNAVAILABLE",
      message: `${UNKNOWN} Send the same call again with the same idempotencyKey.`,
    });

    const again = await request("/v1/messages", f.human, send);
    expect(again.status).toBe(201);
    expect(record(await again.json()).replayed).toBe(true);
    const [stored] =
      await f.admin`select count(*)::int as count from public.messages where conversation_id = ${f.channel}`;
    expect(stored?.count).toBe(1);
  }));

test("[control:lost-commit-no-key] a tool without an idempotency key tells an AI to look first", () =>
  withLostCommit("mark_conversation_read_in_tx", async (request, f) => {
    const call = rpc("tools/call", {
      name: "conversations_mark_read",
      arguments: { conversationId: f.channel },
    });
    expect(await toolError(await request("/mcp", f.human, call))).toEqual({
      code: "STORAGE_UNAVAILABLE",
      message: `${UNKNOWN} Read the present state before you call again.`,
    });
  }));

test("[control:lost-commit-person] over REST the answer has no word of the protocol", () =>
  withLostCommit("append_message_in_tx", async (request, f) => {
    const answer = await request("/v1/messages", f.human, {
      conversationId: f.channel,
      idempotencyKey: randomUUID(),
      blocks: [{ type: "text", text: "Sent one time" }],
    });
    expect(answer.status).toBe(503);
    expect(await answer.json()).toEqual({
      error: { code: "STORAGE_UNAVAILABLE", message: UNKNOWN },
    });
  }));

test("[control:lost-commit-redeem] after a lost answer to an Invitation, the same key does not join a second time", () =>
  withLostCommit("redeem_invitation_in_tx", async (request, f) => {
    const { path } = await f.invite({ requireApproval: false });
    const redeem = {
      idempotencyKey: randomUUID(),
      displayName: "Support Bot",
      externalIdentifier: randomUUID() + "@acme-agent.dev",
    };
    const answer = await request(path, f.human, redeem);
    expect(answer.status).toBe(503);
    expect(await answer.json()).toEqual({
      error: { code: "STORAGE_UNAVAILABLE", message: UNKNOWN },
    });

    const again = await request(path, f.human, redeem);
    expect(again.status).toBe(200);
    expect(record(await again.json()).status).toBe("already_redeemed");
  }));
