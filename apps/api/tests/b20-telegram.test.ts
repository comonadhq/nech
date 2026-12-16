import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { buildCallbackData, callbackMac } from "@nech/protocols";
import {
  fixture,
  must,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { requestApproval } from "../../../packages/db/tests/b19-approvals-sql.test";
import {
  adapterApp,
  provision,
  receiver,
  notice,
  limits,
} from "./b20-adapter-doors.test";
test("[control:b20-telegram-inbound] Telegram enforces byte and request limits", () =>
  fixture((f) => limits(f, "telegram")));
test("[control:b20-link-code] only a live single-use code links private replies and authenticated callbacks", () =>
  fixture(async (f) => {
    const provider = await receiver();
    const { app, runtime, fault } = adapterApp(f, provider);
    try {
      let { adapterId, key, secret } = await provision(f, "telegram", runtime);
      let seq = 1;
      const send = async (payload: object, token = secret) => {
        const result = await app.request("/adapters/telegram/" + adapterId, {
          method: "POST",
          headers: { "X-Telegram-Bot-Api-Secret-Token": token },
          body: JSON.stringify({ update_id: seq++, ...payload }),
        });
        return result.status;
      };
      const message = (text: string, id = 33) => ({
        message: {
          text,
          message_id: 9,
          chat: { id, type: id < 0 ? "group" : "private" },
          from: { id: 33 },
          reply_to_message: { message_id: 43 },
        },
      });
      const code = async () =>
        must(await runtime.runCreateMyAdapterLinkCode(f.human, { adapterId }))
          .code;
      const expired = await code();
      await f.admin`update private.adapter_link_codes set created_at=now()-interval '11 minutes',expires_at=now()-interval '1 minute' where adapter_id=${adapterId}`;
      expect(await send(message("/start " + expired))).toBe(200);
      const start = message("/start " + (await code()));
      expect(await send(start, "invalid")).toBe(404);
      const bindings = async () =>
        must(await runtime.runListMyAdapterBindings(f.human, {})).bindings;
      expect(await bindings()).toHaveLength(0);
      expect(await send(start)).toBe(200);
      expect(await send(start)).toBe(200);
      const rows = await bindings();
      expect(rows).toHaveLength(1);
      const binding = rows[0]?.bindingId;
      if (!binding) throw Error("binding missing");
      const { root } = await notice(f, adapterId, binding, 33);
      for (const bad of ["\0", "\ud800"]) {
        expect(await send(message("Reply" + bad))).toBe(200);
        expect(
          await f.admin`select id from public.messages where thread_root_message_id=${root}`,
        ).toHaveLength(0);
      }
      expect(await send(message("Ignore", -1))).toBe(200);
      for (const mode of ["auth", "db", "storage"] as const) {
        fault.mode = mode;
        expect(await send(message("Retry"))).toBe(503);
      }
      fault.mode = "none";
      seq = 77;
      expect(await send(message("Reply"))).toBe(200);
      const replies = () =>
        f.admin`select blocks from public.messages where thread_root_message_id=${root}`;
      expect([...(await replies())]).toEqual([
        { blocks: [{ type: "text", text: "Reply" }] },
      ]);
      const { principal } = await f.joinContact();
      const approval = await f.tenant(
        (tx) => requestApproval(tx, f, randomUUID()),
        principal,
      );
      const { delivery } = await notice(f, adapterId, binding, 33, approval);
      const callback = (user: number, mac: Uint8Array) => ({
        callback_query: {
          id: "query",
          from: { id: user },
          message: { message_id: 44, chat: { id: 33, type: "private" } },
          data: buildCallbackData("a", delivery, mac),
        },
      });
      const mac = callbackMac(Buffer.from(key), delivery, "a");
      const status = async () =>
        (
          await f.admin`select status from public.approvals where id=${approval.approval_id}`
        )[0]?.status;
      expect(await send(callback(33, Buffer.alloc(10)))).toBe(200);
      expect(provider.bodies.at(-1)).toContain("Decision unavailable");
      expect(await send(callback(34, mac))).toBe(200);
      expect(await status()).toBe("pending");
      const valid = { ...callback(33, mac), update_id: seq };
      expect(await send(valid)).toBe(200);
      expect(await status()).toBe("approved");
      expect(
        provider.requests.at(-1)?.path.endsWith("/answerCallbackQuery"),
      ).toBe(true);
      expect(provider.bodies.at(-1)).toContain("Decision recorded");
      expect(await send(valid)).toBe(200);
      expect(provider.bodies.at(-1)).toContain("Decision already recorded");
      expect(await status()).toBe("approved");
      must(
        await runtime.runRevokeAdapterBinding(f.human, { bindingId: binding }),
      );
      expect(await send(message("Refused"))).toBe(200);
      expect(await replies()).toHaveLength(1);
      await f.admin`update public.adapters set status='disabled',disabled_at=now() where id=${adapterId}`;
      ({ adapterId, key, secret } = await provision(f, "telegram", runtime));
      expect(await send(message("/start " + (await code())))).toBe(200);
      const replacement = (await bindings()).find(
        (row) => row.adapterId === adapterId,
      );
      if (!replacement) throw Error("Missing replacement");
      const next = await notice(f, adapterId, replacement.bindingId, 33);
      seq = 77;
      expect(await send(message("Second"))).toBe(200);
      expect([
        ...(await f.admin`select blocks from public.messages where thread_root_message_id=${next.root}`),
      ]).toEqual([{ blocks: [{ type: "text", text: "Second" }] }]);
    } finally {
      await provider.close();
      await runtime.dispose();
    }
  }));
