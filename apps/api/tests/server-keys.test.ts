import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import { A2A_ERRORS } from "@nech/protocols";
import { addAi, useTool } from "./ai-tools";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";

const RULE =
  "idempotencyKey has the form of a key that Nech makes for its own messages. Use a new key, such as a UUID";

const message = (f: ConnectFixture, idempotencyKey: string) => ({
  conversationId: f.channel,
  blocks: [{ type: "text", text: "Hello" }],
  idempotencyKey,
});

async function sendByRest(f: ConnectFixture, token: string, key: string) {
  const response = await f.request(
    "/v1/messages",
    token,
    "POST",
    message(f, key),
  );
  const body = record(await response.json());
  return response.ok
    ? "sent"
    : [response.status, field(record(body.error), "message")];
}

async function sendByTool(f: ConnectFixture, token: string, key: string) {
  const sent = await useTool(f, token, "messages_send", message(f, key));
  return sent.isError
    ? [sent.text.includes("INVALID_INPUT"), sent.text.includes(RULE)]
    : "sent";
}

async function sendByA2a(f: ConnectFixture, token: string, messageId: string) {
  const response = await f.request("/a2a", token, "POST", {
    jsonrpc: "2.0",
    id: 1,
    method: "message/send",
    params: {
      message: {
        kind: "message",
        role: "user",
        messageId,
        contextId: f.channel,
        parts: [{ kind: "text", text: "Hello" }],
      },
    },
  });
  const body = record(await response.json());
  return body.error === undefined ? "sent" : record(body.error).code;
}

test("[control:server-key-doors] a person, an AI and a guest cannot choose a key with the form of Nech, and each other key works", () =>
  withConnect(async (f) => {
    const claude = await addAi(f, "Claude", f.owner);
    const guest = await f.join();
    const taken = () => `request-create:${randomUUID()}`;
    const free = () => `request-create:${randomUUID()}:monday`;
    for (const token of [f.human, claude.token, guest.token]) {
      expect(await sendByRest(f, token, taken())).toEqual([400, RULE]);
      expect(await sendByRest(f, token, free())).toBe("sent");
    }
    for (const token of [guest.token, claude.token]) {
      expect(await sendByTool(f, token, taken())).toEqual([true, true]);
      expect(await sendByTool(f, token, free())).toBe("sent");
    }
    expect(await sendByA2a(f, claude.token, taken())).toBe(
      A2A_ERRORS.invalidParams,
    );
    expect(await sendByA2a(f, claude.token, free())).toBe("sent");
    const [stored] = await f.admin<{ count: number }[]>`
      select count(*)::int as count from public.messages
       where workspace_id = ${f.ws} and idempotency_key like 'request-create:%' and idempotency_key not like '%:monday'`;
    expect(stored?.count).toBe(0);
  }));
