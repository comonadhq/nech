import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { StorageUnavailable } from "@nech/domain";
import { record, field } from "./b17-connect-routes.test";
import {
  inbox,
  withMcp,
  withClient,
  stream,
  pointer,
  rpc,
  member,
} from "./b18-mcp-sessions.test";

test("[control:b18-mcp-read] SDK discovery and resource pages match the authorized REST doors", () =>
  withMcp(async (f) => {
    const hidden = await f.message();
    const { token } = await f.join({ historyMode: "none" });
    const root = await f.message();
    const reply = await f.message(root.m);
    const resources = [
      {
        name: "inbox",
        uri: inbox,
        title: "Inbox",
        mimeType: "application/json",
      },
    ];
    const templates = [
      {
        name: "conversation-messages",
        title: "Conversation messages",
        uriTemplate:
          "nech://conversations/{conversationId}/messages{?beforeSequence,limit}",
        mimeType: "application/json",
      },
      {
        name: "thread-messages",
        title: "Thread messages",
        uriTemplate:
          "nech://conversations/{conversationId}/threads/{rootMessageId}{?afterSequence,limit}",
        mimeType: "application/json",
      },
    ];
    for (const stateful of [false, true]) {
      await withClient(f, stateful, async (client) => {
        expect(await client.listResources()).toEqual({ resources });
        expect(await client.listResourceTemplates()).toEqual({
          resourceTemplates: templates,
        });
      });
      for (const principal of [f.human, token]) {
        const id = stateful ? await f.open(principal) : undefined;
        const read = (uri: string) =>
          f.post(id, rpc("resources/read", { uri }), principal);
        for (const [uri, path] of [
          [
            inbox + "?afterCursor=0&limit=2&unreadOnly=false",
            "/v1/inbox?afterCursor=0&limit=2&unreadOnly=false",
          ],
          [
            f.feed + "?limit=9",
            "/v1/messages?conversationId=" + f.channel + "&limit=9",
          ],
          [
            f.thread(root.m) + "?afterSequence=0",
            "/v1/messages/thread?conversationId=" +
              f.channel +
              "&threadRootMessageId=" +
              root.m +
              "&afterSequence=0&limit=50",
          ],
        ] as const) {
          const rest = await f.request(path, principal);
          expect(rest.status).toBe(200);
          const body = record(await (await read(uri)).json());
          const contents = record(body.result).contents;
          if (!Array.isArray(contents)) throw new Error("missing resources");
          expect(contents).toHaveLength(1);
          expect(contents[0]).toMatchObject({
            uri,
            mimeType: "application/json",
          });
          const text = field(contents[0], "text");
          expect(JSON.parse(text)).toEqual(await rest.json());
          if (uri.startsWith(f.feed)) {
            expect(text).toContain(root.m);
            expect(text.includes(hidden.m)).toBe(principal === f.human);
          }
        }
        for (const uri of [
          f.feed + "?beforeSequence=9223372036854775808",
          f.thread(reply.m),
        ]) {
          expect(await (await read(uri)).json()).toMatchObject({
            error: { code: -32602, message: "Invalid resource URI" },
          });
        }
      }
    }
    const id = await f.open();
    f.hooks.read = async () => ({
      ok: false,
      error: new StorageUnavailable({ reason: "test" }),
    });
    for (const method of ["resources/read", "resources/subscribe"]) {
      expect(
        await (await f.post(id, rpc(method, { uri: inbox }))).json(),
      ).toMatchObject({
        error: { code: -32603, data: { code: "STORAGE_UNAVAILABLE" } },
      });
    }
  }));

test("[control:b18-mcp-subscribe] hidden and missing resources are indistinguishable and each contact request is charged", () =>
  withMcp(async (f) => {
    const hidden = await f.message();
    const { token, id: contact } = await f.join();
    const id = await f.open(token);
    const other = randomUUID();
    await f.admin`insert into public.conversations(id,workspace_id,kind) values (${other},${f.ws},'private_channel')`;
    const subscribe = (uri: string) => rpc("resources/subscribe", { uri });
    for (const uri of [
      f.thread(hidden.m),
      f.thread(randomUUID()),
      f.feed.replace(f.channel, other),
      f.feed.replace(f.channel, randomUUID()),
    ]) {
      const res = await f.post(id, subscribe(uri), token);
      expect(await res.json()).toEqual({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32002, message: "Resource not found", data: { uri } },
      });
    }
    for (const uri of ["invalid", inbox + "?limit=1"]) {
      expect(
        await (await f.post(id, subscribe(uri), token)).json(),
      ).toMatchObject({ error: { code: -32602 } });
    }
    expect(
      await (await f.post(undefined, subscribe(inbox), token)).json(),
    ).toMatchObject({ error: { code: -32601 } });
    await f.subscribe(id, [inbox, inbox], token);
    expect(f.manager.getStats().subscriptions).toBe(1);
    expect(
      await (
        await f.post(id, rpc("resources/unsubscribe", { uri: inbox }), token)
      ).json(),
    ).toMatchObject({ result: {} });
    expect(f.manager.getStats().subscriptions).toBe(0);
    expect([
      ...(await f.admin`select tat from private.contact_rate_limits where bucket='request' and contact_id=${contact}`),
    ]).toEqual([{ tat: new Date(f.clock.ms + 11000) }]);
  }));

test("[control:b18-mcp-notify] one check sends one URI-only update per resource in a burst", () =>
  withMcp(async (f) => {
    const root = await f.message();
    const user = await member(f);
    const id = await f.open(user.token);
    await f.subscribe(id, [f.thread(root.m), f.feed, inbox], user.token);
    const reader = stream(await f.get(id, undefined, user.token));
    const burst = Array.from({ length: 10 }, () => ({
      t: "message.created",
      ...root,
    }));
    await f.burst(...burst);
    expect(f.hooks.checks).toBe(1);
    await pointer(reader, 1, f.thread(root.m));
    await pointer(reader, 2, f.feed);
    await pointer(reader, 3, inbox);
    await user.remove();
    await f.burst(...burst);
    await f.burst({ t: "read_cursor.updated", p: user.participant });
    await pointer(reader, 4, inbox);
    await reader.cancel();
  }));

test("[control:b18-mcp-window] evaluate each message and its root before coalescing contact updates", () =>
  withMcp(async (f) => {
    const old = await f.message();
    const contact = await f.join({ historyMode: "none" });
    const visible = await f.message();
    const reply = await f.message(old.m);
    const id = await f.open(contact.token);
    await f.subscribe(id, [f.feed, f.thread(visible.m)], contact.token);
    const reader = stream(await f.get(id, undefined, contact.token));
    const hidden = { t: "message.created", ...reply };
    const allowed = { t: "message.created", ...visible };
    await f.burst(
      hidden,
      { ...hidden, m: visible.m },
      { ...hidden, r: visible.m },
    );
    await f.burst(hidden, allowed);
    await pointer(reader, 1, f.feed);
    await pointer(reader, 2, f.thread(visible.m));
    await f.burst(allowed);
    await pointer(reader, 3, f.feed);
    await pointer(reader, 4, f.thread(visible.m));
    const verify = f.hooks.verify;
    f.hooks.verify = async (...args) => {
      const result = await verify(...args);
      if (!result.ok) return result;
      const access = result.value;
      return {
        ok: true,
        value: {
          ...access,
          visible: {
            ...access.visible,
            messageIds: access.visible.messageIds.filter(
              (id) => id !== visible.m,
            ),
          },
        },
      };
    };
    const checked = f.sent();
    f.reconnect();
    await checked;
    await pointer(reader, 5, f.feed);
    await f.burst();
    await pointer(reader, 6, f.feed);
    await reader.cancel();
    await f.send("DELETE", id, undefined, contact.token);
    f.hooks.verify = verify;
    const selected = await f.join({
      historyMode: "selected",
      selectedRootMessageIds: [old.m],
    });
    const selectedId = await f.open(selected.token);
    await f.subscribe(selectedId, [f.thread(old.m)], selected.token);
    const selectedReader = stream(
      await f.get(selectedId, undefined, selected.token),
    );
    await f.burst(hidden);
    await pointer(selectedReader, 1, f.thread(old.m));
    await selectedReader.cancel();
  }));
