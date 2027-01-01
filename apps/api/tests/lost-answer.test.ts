import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createPgCredentialLookupStore, createRlsDb } from "@nech/db";
import {
  createMemoryArtefactObjectStore,
  createProcessRuntime,
  createRlsProcessLayer,
} from "@nech/runtime";
import {
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import type { NextStep } from "../src/lost-answer";
import { createApiApp } from "../src/main";
import {
  createAppRouter,
  isMcpProjectedMeta,
  listProjectedDoors,
  nextStepAfterLostAnswer,
} from "../src/router";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";
import { rpc } from "./b18-mcp-sessions.test";

type SavedBy = "commit" | "statement";

function cutAfter(statement: string, savedBy: SavedBy) {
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
                const isAnswerOfStatement =
                  savedBy === "statement" &&
                  state === "in transaction" &&
                  /SELECT \d/.test(new TextDecoder().decode(bytes));
                if (state === "cut" || isAnswerOfStatement) {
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
        else if (
          savedBy === "commit" &&
          state === "in transaction" &&
          /\bcommit\b/i.test(text)
        )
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
  savedBy: SavedBy = "commit",
) {
  await withConnect(async (f) => {
    const wire = cutAfter(statement, savedBy);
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

async function callAsAi(
  request: (path: string, token: string, body: unknown) => Promise<Response>,
  token: string,
  name: string,
  args: Record<string, unknown>,
) {
  return toolError(
    await request("/mcp", token, rpc("tools/call", { name, arguments: args })),
  );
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

test("[control:lost-commit-answer] a tool whose input has two forms with a key gives the advice to repeat", () =>
  withLostCommit("answer_or_replace_in_tx", async (request, f) => {
    const guest = await f.join();
    const asked = await f.request(
      "/v1/knowledge/requests",
      guest.token,
      "POST",
      {
        conversationId: f.channel,
        recipientParticipantId: f.owner,
        question: "When does the export run?",
        purpose: "Plan the release",
        idempotencyKey: randomUUID(),
      },
    );
    const answer = {
      knowledgeRequestId: field(record(await asked.json()).request, "id"),
      outcome: "unknown",
      idempotencyKey: randomUUID(),
    };
    const lost = await callAsAi(
      request,
      f.human,
      "answer_knowledge_request",
      answer,
    );
    expect(lost.message).toBe(
      `${UNKNOWN} Send the same call again with the same idempotencyKey.`,
    );
    const again = await request(
      "/v1/knowledge/requests/answer",
      f.human,
      answer,
    );
    expect(record(await again.json()).replayed).toBe(true);
  }));

test("[control:lost-commit-secret] a lost link tells an AI to end the first one", () =>
  withLostCommit("workspace_invites", async (request, f) => {
    const lost = await callAsAi(request, f.human, "workspaces_create_invite", {
      role: "member",
    });
    expect(lost.message).toBe(
      `${UNKNOWN} The link was only in the lost answer. Read the list, which has the newest entry first. If the newest one is yours and from this moment, end it by its ID. Then call again.`,
    );
  }));

test("[control:lost-commit-workspace] a person whose new Workspace lost its answer reads that the state is unknown", () =>
  withLostCommit("create_workspace_for_human", async (request, f) => {
    const slug = "second-" + randomUUID().slice(0, 8);
    const answer = await request("/v1/me/workspaces", f.human, {
      name: "Second",
      slug,
    });
    expect(answer.status).toBe(503);
    expect(await answer.json()).toEqual({
      error: { code: "STORAGE_UNAVAILABLE", message: UNKNOWN },
    });
    const saved =
      await f.admin`select 1 from public.workspaces where slug = ${slug}`;
    expect(saved).toHaveLength(1);
  }));

test("[control:lost-statement-invite] a person who joined with an invite and lost the answer reads that the state is unknown", () =>
  withLostCommit(
    "redeem_workspace_invite",
    async (request, f) => {
      const invite = record(
        await (
          await f.request("/v1/workspace-invites", f.human, "POST", {
            role: "member",
          })
        ).json(),
      );
      const user = randomUUID();
      const answer = await request(
        "/v1/invites/redeem",
        signHumanTestJwt(user),
        { token: field(invite, "rawToken") },
      );
      expect(answer.status).toBe(503);
      expect(await answer.json()).toEqual({
        error: { code: "STORAGE_UNAVAILABLE", message: UNKNOWN },
      });
      const joined =
        await f.admin`select 1 from public.participants where workspace_id = ${f.ws} and user_id = ${user}`;
      expect(joined).toHaveLength(1);
    },
    "statement",
  ));

test("[control:lost-commit-adapter] a change of an Adapter that lost its answer also says that the state is unknown", () =>
  withLostCommit("set_adapter_in_tx", async (request, f) => {
    const answer = await request("/v1/adapters", f.human, {
      adapterId: null,
      kind: "telegram",
      expectedVersion: 0,
      settings: { displayName: "First", telegramBotUsername: "one_bot" },
    });
    expect(await answer.json()).toEqual({
      error: { code: "STORAGE_UNAVAILABLE", message: UNKNOWN },
    });
  }));

test("[control:lost-read] a read of the events that lost its answer says nothing about a change", () =>
  withLostCommit(
    "get_caller_mcp_event_payload_mode_in_tx",
    async (request, f) => {
      const answer = record(
        await (await request("/mcp", f.human, rpc("events/list"))).json(),
      );
      expect(record(answer.error).message).toBe(
        "storage temporarily unavailable",
      );
    },
  ));

test("[control:lost-upload-ended] an upload that ends while Nech saves the file says that the state is unknown, and the same key gives the saved file", () =>
  withConnect(async (f) => {
    const db = createRlsDb({ connectionString: RUNTIME_URL, max: 2 });
    const store = createMemoryArtefactObjectStore();
    const end = new AbortController();
    const runtime = createProcessRuntime(
      createRlsProcessLayer(db, {
        artefactObjectStore: {
          ...store,
          putObject: (input) => {
            end.abort();
            return store.putObject(input);
          },
        },
      }),
    );
    const app = createApiApp({
      runtime,
      lookupStore: createPgCredentialLookupStore(db),
      jwtVerifier: createTestHumanJwtVerifier(),
    });
    const form = new FormData();
    form.set("conversationId", f.channel);
    form.set("idempotencyKey", randomUUID());
    form.set("title", "Report");
    form.set("file", new File(["hello"], "report.txt", { type: "text/plain" }));
    const upload = (signal?: AbortSignal) =>
      app.request(
        new Request("http://localhost/v1/artefacts/upload", {
          method: "POST",
          headers: {
            authorization: "Bearer " + f.human,
            "x-nech-workspace-id": f.ws,
          },
          body: form,
          ...(signal === undefined ? {} : { signal }),
        }),
      );
    try {
      const ended = await upload(end.signal);
      expect(ended.status).toBe(504);
      expect(ended.headers.get("Retry-After")).toBeNull();
      expect(await ended.json()).toEqual({
        error: { code: "STORAGE_UNAVAILABLE", message: UNKNOWN },
      });

      const again = await upload();
      expect(again.status).toBe(200);
      const version = record(record(await again.json()).version);
      const saved =
        await f.admin`select id, storage_bucket, storage_object_key from public.artefact_versions where workspace_id = ${f.ws}`;
      expect(saved.map(({ id }) => id)).toEqual([version.id]);
      const content = await store.getObject(
        field(saved[0], "storage_bucket"),
        field(saved[0], "storage_object_key"),
        1_000,
      );
      expect(content.ok && new TextDecoder().decode(content.value.bytes)).toBe(
        "hello",
      );
    } finally {
      await runtime.dispose();
      await db.close();
    }
  }));

test("[control:lost-upload-refused] an upload that Nech could not begin names a time for the next try, because nothing was saved", () =>
  withConnect(async (f) => {
    const db = createRlsDb({ connectionString: RUNTIME_URL, max: 2 });
    const runtime = createProcessRuntime(
      createRlsProcessLayer(db, {
        artefactObjectStore: createMemoryArtefactObjectStore(),
      }),
    );
    const app = createApiApp({
      runtime,
      lookupStore: createPgCredentialLookupStore(db),
      jwtVerifier: createTestHumanJwtVerifier(),
    });
    const form = new FormData();
    form.set("conversationId", f.channel);
    form.set("idempotencyKey", randomUUID());
    form.set("title", "Report");
    form.set("file", new File(["hello"], "report.txt", { type: "text/plain" }));
    try {
      await db.close();
      const refused = await app.request("/v1/artefacts/upload", {
        method: "POST",
        headers: {
          authorization: "Bearer " + f.human,
          "x-nech-workspace-id": f.ws,
        },
        body: form,
      });
      expect([refused.status, refused.headers.get("Retry-After")]).toEqual([
        503,
        "5",
      ]);
      const saved =
        await f.admin`select id from public.artefact_versions where workspace_id = ${f.ws}`;
      expect(saved).toHaveLength(0);
    } finally {
      await runtime.dispose();
    }
  }));

test("[control:refused-write] a call that PostgreSQL refuses gives no advice to repeat it", () =>
  withConnect(async (f) => {
    const refused = await callAsAi(
      async (path, token, body) => f.request(path, token, "POST", body),
      f.human,
      "messages_send",
      {
        conversationId: f.channel,
        idempotencyKey: randomUUID(),
        blocks: [{ type: "text", text: "a\u0000b" }],
      },
    );
    expect(refused).toEqual({
      code: "STORAGE_UNAVAILABLE",
      message: "storage temporarily unavailable",
    });
  }));

test.each<[string, NextStep]>([
  ["messages_send", "repeat"],
  ["channels_create", "look"],
  ["approvals_consume", "look"],
  ["set_contact_domain", "look"],
  ["create_share_link", "replace"],
  ["set_contact_webhook", "renew"],
  ["create_upload_address", "again"],
])(
  "[control:lost-next-step] after a lost answer of %s, the advice is to %s",
  (name, step) => {
    const door = listProjectedDoors(createAppRouter()).find(
      ({ meta }) => isMcpProjectedMeta(meta) && meta.mcp.name === name,
    );
    expect(nextStepAfterLostAnswer(door?.meta)).toBe(step);
  },
);
