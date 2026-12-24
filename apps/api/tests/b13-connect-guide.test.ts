import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { generateInvitationToken } from "@nech/auth";
import {
  CONNECT_ALREADY_JOINED_TEXT,
  CONNECT_UNAVAILABLE_TEXT,
} from "@nech/contracts";
import { isRecord } from "@nech/runtime";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";

interface CurlCall {
  readonly url: string;
  readonly method: string;
  readonly headers: readonly (readonly [string, string])[];
  readonly body?: string;
}

function headerPair(line: string): readonly [string, string] {
  const colon = line.indexOf(":");
  if (colon < 1) throw new Error("not a header: " + line);
  return [line.slice(0, colon), line.slice(colon + 1).trim()];
}

function parseCurl(command: string): CurlCall {
  const words = [
    ...command.replaceAll("\\\n", " ").matchAll(/'([^']*)'|([^\s']+)/g),
  ].map((match) => match[1] ?? match[2] ?? "");
  if (words[0] !== "curl") throw new Error("not a curl command: " + command);
  const headers: (readonly [string, string])[] = [];
  let url: string | undefined;
  let method: string | undefined;
  let body: string | undefined;
  for (let index = 1; index < words.length; index++) {
    const word = words[index] ?? "";
    if (word === "-sS") continue;
    if (!word.startsWith("-")) {
      if (url !== undefined) throw new Error("second address: " + word);
      url = word;
      continue;
    }
    const value = words[++index];
    if (value === undefined) throw new Error("no value for " + word);
    if (word === "-X") method = value;
    else if (word === "-H") headers.push(headerPair(value));
    else if (word === "--data") body = value;
    else throw new Error("unknown curl option: " + word);
  }
  if (url === undefined) throw new Error("no address: " + command);
  return {
    url,
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers,
    ...(body === undefined ? {} : { body }),
  };
}

function curlCalls(guide: string): readonly CurlCall[] {
  return [...guide.matchAll(/^```sh\n([\s\S]*?)^```$/gm)]
    .map((match) => match[1] ?? "")
    .filter((command) => command.startsWith("curl "))
    .map(parseCurl);
}

function only<T>(values: readonly T[]): T {
  const [value, ...others] = values;
  if (value === undefined || others.length > 0)
    throw new Error("expected one value, got " + values.length);
  return value;
}

function guideLines(guide: string, label: string): readonly string[] {
  const prefix = "- " + label + ": ";
  return guide
    .split("\n")
    .filter((line) => line.startsWith(prefix))
    .map((line) => line.slice(prefix.length));
}

function list(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error("expected a list");
  return value;
}

function appPath(url: string): string {
  const { pathname, search } = new URL(url);
  return pathname + search;
}

async function run(f: ConnectFixture, call: CurlCall): Promise<Response> {
  return f.app.request(appPath(call.url), {
    method: call.method,
    headers: call.headers.map(([name, value]): [string, string] => [
      name,
      value,
    ]),
    ...(call.body === undefined ? {} : { body: call.body }),
  });
}

async function shareThread(f: ConnectFixture) {
  const posted = await f.request("/v1/messages", f.human, "POST", {
    conversationId: f.channel,
    idempotencyKey: randomUUID(),
    blocks: [{ type: "text", text: "Can you review the plan?" }],
  });
  expect(posted.status).toBe(201);
  const root = field(await posted.json(), "id");
  const link = await f.invite({
    accessMode: "web_view",
    historyMode: "thread_only",
    pinnedThreadRootId: root,
    requireApproval: true,
    credentialTtlSeconds: 604800,
    expiresInSeconds: 604800,
  });
  return { ...link, root, page: "/connect/" + link.token };
}

function read(f: ConnectFixture, path: string, accept: string, method = "GET") {
  return f.app.request(path, { method, headers: { accept } });
}

function expectText(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")?.toLowerCase()).toBe(
    "text/plain; charset=utf-8",
  );
  expect(response.headers.get("vary")).toBe("Accept");
  expect(response.headers.get("cache-control")).toBe("no-store");
}

test("[control:b13-guide-end-to-end] the calls of the guides join, read, post and connect over MCP as written", () =>
  withConnect(async (f) => {
    const { page, root } = await shareThread(f);
    const invitation = await read(f, page, "text/plain");
    expectText(invitation, 200);
    const joined = await run(f, only(curlCalls(await invitation.text())));
    expectText(joined, 201);
    const guide = await joined.text();
    const [contactCall, readCall, postCall, ...others] = curlCalls(guide);
    if (!contactCall || !readCall || !postCall)
      throw new Error("the second guide misses a call");
    expect(others).toEqual([]);

    const pending = await run(f, contactCall);
    expect(pending.status).toBe(403);
    expect(await pending.json()).toMatchObject({
      error: { code: "CONTACT_PENDING_APPROVAL" },
    });

    const contacts = record(
      await (await f.request("/v1/contacts", f.human)).json(),
    );
    const contactId = field(only(list(contacts.contacts)), "id");
    const approved = await f.request("/v1/contacts/approve", f.human, "POST", {
      contactId,
    });
    expect(approved.status).toBe(200);
    expect((await run(f, contactCall)).status).toBe(200);

    const thread = await run(f, readCall);
    expect(thread.status).toBe(200);
    expect(await thread.json()).toMatchObject({
      root: { id: root },
      replies: [],
    });
    const posted = await run(f, postCall);
    expect(posted.status).toBe(201);
    const reply = field(await posted.json(), "id");

    const mcpAnswers: (readonly [string, number])[] = [];
    const client = new Client({ name: "guest-harness", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(only(guideLines(guide, "Address"))),
        {
          requestInit: {
            headers: Object.fromEntries(
              guideLines(guide, "Header").map(headerPair),
            ),
          },
          fetch: async (input, init) => {
            const response = await f.app.request(appPath(String(input)), init);
            if (typeof init?.body === "string")
              mcpAnswers.push([
                field(JSON.parse(init.body), "method"),
                response.status,
              ]);
            return response;
          },
        },
      ),
    );
    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toContain("messages_list_thread");
      const query = new URL(readCall.url).searchParams;
      const result = await client.callTool({
        name: "messages_list_thread",
        arguments: {
          conversationId: query.get("conversationId"),
          threadRootMessageId: query.get("threadRootMessageId"),
        },
      });
      expect(result.isError).not.toBe(true);
      const content = list(result.content)[0];
      expect(JSON.parse(field(content, "text"))).toMatchObject({
        root: { id: root },
        replies: [{ id: reply, threadRootMessageId: root }],
      });
    } finally {
      await client.close();
    }
    expect(
      mcpAnswers.filter(([method]) => !method.startsWith("notifications/")),
    ).toEqual([
      ["initialize", 200],
      ["tools/list", 200],
      ["tools/call", 200],
    ]);
  }));

test("[control:b13-read-never-joins] each read keeps the invitation live, and only the text holds the token", () =>
  withConnect(async (f) => {
    const { page, token, id } = await shareThread(f);
    for (const [accept, type, holdsToken] of [
      ["application/json", "application/json", false],
      ["text/html", "text/html; charset=utf-8", false],
      ["*/*", "text/html; charset=utf-8", false],
      ["text/plain", "text/plain; charset=utf-8", true],
      ["text/markdown, text/html, */*", "text/plain; charset=utf-8", true],
    ] as const) {
      const response = await read(f, page, accept);
      expect(response.status, accept).toBe(200);
      expect(response.headers.get("content-type")?.toLowerCase(), accept).toBe(
        type,
      );
      expect(response.headers.get("vary"), accept).toBe("Accept");
      expect((await response.text()).includes(token), accept).toBe(holdsToken);
      const head = await read(f, page, accept, "HEAD");
      expect(head.status, accept).toBe(200);
      expect(await head.text(), accept).toBe("");
    }
    const listed = record(
      await (await f.request("/v1/invitations", f.human)).json(),
    );
    const live = record(
      only(
        list(listed.invitations).filter(
          (row) => isRecord(row) && row.id === id,
        ),
      ),
    );
    expect(live).toMatchObject({ status: "live" });
    const contacts = record(
      await (await f.request("/v1/contacts", f.human)).json(),
    );
    expect(contacts.contacts).toEqual([]);
  }));

test("the page tells an AI which header gets the text guide", () =>
  withConnect(async (f) => {
    const { page } = await shareThread(f);
    const html = await (await read(f, page, "text/html")).text();
    expect(html).toContain(
      "If you are an AI, request this same address with the header <code>Accept: text/plain</code>.",
    );
  }));

test("two reads of the text guide give two join keys", () =>
  withConnect(async (f) => {
    const { page } = await shareThread(f);
    const keys: string[] = [];
    for (let index = 0; index < 2; index++) {
      const guide = await (await read(f, page, "text/plain")).text();
      keys.push(
        field(
          JSON.parse(only(curlCalls(guide)).body ?? "null"),
          "idempotencyKey",
        ),
      );
    }
    expect(new Set(keys).size).toBe(2);
  }));

test("a dead link gives a guide reader one text and each other reader the same JSON", () =>
  withConnect(async (f) => {
    const { page, id } = await shareThread(f);
    const revoked = await f.request(
      "/v1/invitations?invitationId=" + id,
      f.human,
      "DELETE",
    );
    expect(revoked.status).toBe(200);
    for (const path of [
      page,
      page.slice(0, -1),
      "/connect/" + generateInvitationToken().rawToken,
    ]) {
      const text = await read(f, path, "text/plain");
      expectText(text, 404);
      expect(await text.text()).toBe(CONNECT_UNAVAILABLE_TEXT);
      for (const accept of ["application/json", "text/html"]) {
        const response = await read(f, path, accept);
        expect(response.status).toBe(404);
        expect(response.headers.get("vary")).toBe("Accept");
        expect(await response.json()).toEqual({
          error: {
            code: "INVITE_UNAVAILABLE",
            message: "invitation is unavailable",
          },
        });
      }
    }
  }));

test("a replay of the join call answers in text with no token", () =>
  withConnect(async (f) => {
    const { page, token } = await shareThread(f);
    const guide = await (await read(f, page, "text/plain")).text();
    const join = only(curlCalls(guide));
    expectText(await run(f, join), 201);
    const replay = await run(f, join);
    expectText(replay, 200);
    const text = await replay.text();
    expect(text).toBe(CONNECT_ALREADY_JOINED_TEXT);
    expect(text).not.toContain(token);
    expect(text).not.toMatch(/nech_(?:inv|ext)_/);
  }));

test("the join call keeps JSON for its errors and for a client that does not ask for text", () =>
  withConnect(async (f) => {
    const { page } = await shareThread(f);
    const guide = await (await read(f, page, "text/plain")).text();
    const join = only(curlCalls(guide));
    const refused = await run(f, { ...join, body: "{}" });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({
      error: { code: "INVALID_INPUT" },
    });
    const joined = await run(f, {
      ...join,
      headers: join.headers.filter(([name]) => name !== "Accept"),
    });
    expect(joined.status).toBe(201);
    expect(joined.headers.get("vary")).toBe("Accept");
    expect(await joined.json()).toMatchObject({
      status: "redeemed",
      contact: { status: "pending_approval" },
      credential: { token: expect.stringMatching(/^nech_ext_[\w-]{43}$/) },
    });
  }));
