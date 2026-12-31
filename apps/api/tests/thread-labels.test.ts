import { test, expect } from "bun:test";
import { fixture } from "../../../packages/db/tests/b17-schema-counts.test";
import { signHumanTestJwt } from "../../../packages/db/tests/test-env";
import { adapterApp } from "./b20-adapter-doors.test";

test("[control:label-cas] one claim wins, stale writes conflict and labels leave delivery and history alone", () =>
  fixture(async (f) => {
    const { runtime, app } = adapterApp(f);
    try {
      const { id } = await f.post();
      const reply = await f.post(id);
      await f.post();
      const headers = {
        "X-Nech-Workspace-Id": f.ws,
        authorization: "Bearer " + signHumanTestJwt(f.user),
        "content-type": "application/json",
      };
      const path = "/v1/messages/" + id + "/labels";
      const set = (
        value: string,
        extra: Record<string, unknown> = {},
        target = path,
      ) =>
        app.request(target, {
          method: "PUT",
          headers,
          body: JSON.stringify({ key: "invoice", value, ...extra }),
        });
      const remove = (expectedValue?: string) =>
        app.request(
          path +
            "?key=invoice" +
            (expectedValue ? "&expectedValue=" + expectedValue : ""),
          { method: "DELETE", headers },
        );
      const quiet = () =>
        f.admin`select revision_count,edited_at,(select count(*) from public.inbox_items where workspace_id=${f.ws}) as inbox,(select count(*) from public.outbox_events where workspace_id=${f.ws}) as outbox from public.messages where id=${id}`;
      const before = await quiet();
      const claims = await Promise.all([
        set("pending", { ifUnset: true }),
        set("pending", { ifUnset: true }),
      ]);
      expect(claims.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(
        (await set("paid", { expectedValue: "pending", ifUnset: true })).status,
      ).toBe(400);
      expect((await set("paid", {}, path.replace(id, reply.id))).status).toBe(
        400,
      );
      for (const value of ["", " trimmed", "new\nline", "x".repeat(65)])
        expect((await set(value)).status).toBe(400);
      expect((await set("paid", { key: "nech.state" })).status).toBe(400);
      const updates = await Promise.all([
        set("paid", { expectedValue: "pending" }),
        set("paid", { expectedValue: "pending" }),
      ]);
      expect(updates.map((r) => r.status).sort()).toEqual([200, 409]);
      await set("may=1", { key: "date" });
      const labels = [
        { key: "date", value: "may=1" },
        { key: "invoice", value: "paid" },
      ];
      expect(await (await set("paid")).json()).toEqual({
        messageId: id,
        key: "invoice",
        value: "paid",
        changed: false,
        labels,
      });
      const get = async (path: string) =>
        (await app.request(path, { headers })).json();
      expect(
        await get(
          "/v1/conversations/" +
            f.conv +
            "/messages?label=date%3Dmay%3D1&limit=1",
        ),
      ).toMatchObject({ messages: [{ id, labels }], hasMore: false });
      expect(
        await get(
          "/v1/messages/thread?conversationId=" +
            f.conv +
            "&threadRootMessageId=" +
            id,
        ),
      ).toMatchObject({ root: { id, labels }, replies: [{ labels: [] }] });
      expect((await remove("pending")).status).toBe(409);
      expect(await (await remove("paid")).json()).toEqual({
        messageId: id,
        key: "invoice",
        removed: true,
        labels: [labels[0]],
      });
      expect((await remove("paid")).status).toBe(409);
      expect((await set("paid", { expectedValue: "pending" })).status).toBe(
        409,
      );
      expect(await (await remove()).json()).toMatchObject({ removed: false });
      for (let i = 1; i < 20; i++)
        expect((await set("done", { key: String(i) })).status).toBe(200);
      expect((await set("paid")).status).toBe(409);
      expect((await set("new", { key: "date" })).status).toBe(200);
      expect(await quiet()).toEqual(before);
    } finally {
      await runtime.dispose();
    }
  }));

test("[control:label-inbox] poll and wait filter roots and replies before pagination and keep a missed cursor", () =>
  fixture(async (f) => {
    const { runtime, app } = adapterApp(f);
    try {
      const guest = await f.joinContact();
      const headers = {
        "X-Nech-Workspace-Id": f.ws,
        authorization: "Bearer " + guest.token,
      };
      const owner = {
        "X-Nech-Workspace-Id": f.ws,
        authorization: "Bearer " + signHumanTestJwt(f.user),
        "content-type": "application/json",
      };
      const wait = (query: string) =>
        app.request("/v1/inbox/wait?" + query, { headers });

      const { nextCursor } = await (await wait("timeoutSeconds=0")).json();
      const query =
        "afterCursor=" + String(nextCursor) + "&label=invoice%3Dpaid";
      await f.post();
      const { id } = await f.post();
      const { id: reply } = await f.post(id);
      const path = "/v1/messages/" + id + "/labels";
      const label = { key: "invoice", value: "paid" };
      expect(
        (
          await app.request(path, {
            method: "PUT",
            headers: owner,
            body: JSON.stringify(label),
          })
        ).status,
      ).toBe(200);
      const items = [
        { message: { id, labels: [label] } },
        { message: { id: reply, labels: [] } },
      ];
      const poll = await (
        await app.request("/v1/inbox?" + query, { headers })
      ).json();
      expect(poll).toMatchObject({ items });
      expect(
        await (await wait(query + "&timeoutSeconds=0")).json(),
      ).toMatchObject({ items, nextCursor: poll.nextCursor });
      expect(
        await (await wait(query + "&timeoutSeconds=0&limit=1")).json(),
      ).toMatchObject({ hasMore: true, items: [items[0]] });
      expect(
        (
          await app.request(path + "?key=invoice", {
            method: "DELETE",
            headers: owner,
          })
        ).status,
      ).toBe(200);
      expect(
        await (await wait(query + "&timeoutSeconds=0")).json(),
      ).toMatchObject({ items: [], nextCursor, changed: false });
      for (const label of ["bad", "a=", "A=b", "nech.a=b", "a=%20b", "a=b%0A"])
        expect((await wait("timeoutSeconds=0&label=" + label)).status).toBe(
          400,
        );
    } finally {
      await runtime.dispose();
    }
  }));
