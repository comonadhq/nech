import { test, expect } from "bun:test";
import { randomUUID } from "node:crypto";
import { fixture } from "../../../packages/db/tests/b17-schema-counts.test";
import { signHumanTestJwt } from "../../../packages/db/tests/test-env";
import { adapterApp } from "./b20-adapter-doors.test";

test("[control:guarded-send] guarded replies serialize, replay and ignore unrelated threads", () =>
  fixture(async (f) => {
    const { runtime, app } = adapterApp(f);
    try {
      const root = await f.post();
      const second = await f.post();
      await f.post(second.id);
      const headers = {
        "X-Nech-Workspace-Id": f.ws,
        authorization: "Bearer " + signHumanTestJwt(f.user),
        "content-type": "application/json",
      };
      const send = (
        key: string,
        expectedLatestMessageId: string,
        threadRootMessageId?: string,
      ) =>
        app.request("/v1/messages", {
          method: "POST",
          headers,
          body: JSON.stringify({
            conversationId: f.conv,
            blocks: [{ type: "text", text: "On it" }],
            threadRootMessageId,
            expectedLatestMessageId,
            idempotencyKey: key,
          }),
        });
      const keys = [randomUUID(), randomUUID()];
      const results = await Promise.all(
        keys.map((key) => send(key, root.id, root.id)),
      );
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const winner = results.find((r) => r.status === 201);
      const receipt = await winner?.json();
      expect(await results.find((r) => r.status === 409)?.text()).toContain(
        receipt.id,
      );
      const replay = await send(
        keys[results.findIndex((r) => r === winner)] ?? "",
        root.id,
        root.id,
      );
      expect(await replay.json()).toMatchObject({
        id: receipt.id,
        replayed: true,
      });
      expect((await send(randomUUID(), root.id)).status).toBe(409);
      expect((await send(randomUUID(), second.id)).status).toBe(201);
    } finally {
      await runtime.dispose();
    }
  }));

test("[control:quiet-reactions] reactions are idempotent, bounded and leave message, inbox and outbox untouched", () =>
  fixture(async (f) => {
    const { runtime, app } = adapterApp(f);
    try {
      const { id } = await f.post();
      const headers = {
        "X-Nech-Workspace-Id": f.ws,
        authorization: "Bearer " + signHumanTestJwt(f.user),
        "content-type": "application/json",
      };
      const path = "/v1/messages/" + id + "/reactions";
      const add = (reaction: string) =>
        app.request(path, {
          method: "POST",
          headers,
          body: JSON.stringify({ reaction }),
        });
      const remove = () =>
        app.request(path + "?reaction=" + encodeURIComponent("👍"), {
          method: "DELETE",
          headers,
        });
      const quiet = () =>
        f.admin`select revision_count,edited_at,(select count(*) from public.inbox_items where workspace_id=${f.ws}) as inbox,(select count(*) from public.outbox_events where workspace_id=${f.ws}) as outbox from public.messages where id=${id}`;
      const before = await quiet();
      expect((await add("bad value")).status).toBe(400);
      const reactions = [{ reaction: "👍", count: 1, reactedByMe: true }];
      for (const added of [true, false])
        expect(await (await add("👍")).json()).toEqual({
          messageId: id,
          reaction: "👍",
          added,
          reactions,
        });
      expect(
        await (
          await app.request("/v1/messages?conversationId=" + f.conv, {
            headers,
          })
        ).json(),
      ).toMatchObject({ messages: [{ id, reactions }] });
      expect(
        await (
          await app.request(
            "/v1/messages/thread?conversationId=" +
              f.conv +
              "&threadRootMessageId=" +
              id,
            { headers },
          )
        ).json(),
      ).toMatchObject({ root: { id, reactions } });
      for (const removed of [true, false])
        expect(await (await remove()).json()).toEqual({
          messageId: id,
          reaction: "👍",
          removed,
          reactions: [],
        });
      for (let i = 0; i < 20; i++)
        expect((await add(String(i))).status).toBe(200);
      expect((await add("0")).status).toBe(200);
      expect((await add("21")).status).toBe(409);
      expect(await quiet()).toEqual(before);
    } finally {
      await runtime.dispose();
    }
  }));
