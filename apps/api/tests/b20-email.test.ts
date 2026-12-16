import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  buildReplyAddress,
  replyTokenMac,
  signStandardWebhook,
} from "@nech/protocols";
import {
  emailFixture as fixture,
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
test("[control:b20-email-inbound] email enforces the byte cap and the request limit", () =>
  fixture((f) => limits(f, "email")));
test("[control:b20-replay-once] signed email needs DMARC, a valid token and a live binding for one reply", () =>
  fixture(async (f) => {
    const provider = await receiver();
    const { app, runtime, fault } = adapterApp(f, provider);
    try {
      const { adapterId, key, secret } = await provision(f, "email", runtime);
      const { bindingId } = must(
        await runtime.runBindMyEmailAdapter(f.human, {
          adapterId,
          email: "ada@example.org",
        }),
      );
      const { delivery, root } = await notice(f, adapterId, bindingId);
      const address = (id: string) =>
        buildReplyAddress(
          id,
          replyTokenMac(Buffer.from(key), id),
          "example.org",
        );
      const body = JSON.stringify({
        type: "email.received",
        data: { email_id: "inbound" },
      });
      const send = async (
        eventId: string = randomUUID(),
        signature = secret,
      ) => {
        const timestamp = Math.floor(Date.now() / 1000);
        const response = await app.request("/adapters/email/" + adapterId, {
          method: "POST",
          body,
          headers: {
            "svix-id": eventId,
            "svix-timestamp": String(timestamp),
            "svix-signature": signStandardWebhook(
              signature,
              eventId,
              timestamp,
              body,
            ),
          },
        });
        expect(response.headers.get("cache-control")).toBe("no-store");
        return response.status;
      };
      expect(await send(randomUUID(), randomUUID())).toBe(404);
      expect(provider.requests).toHaveLength(0);
      provider.reply.status = 500;
      expect(await send()).toBe(503);
      provider.reply.status = 200;
      const inbox = (
        dmarc: string | null,
        to = address(delivery),
        text = "Reply\n> history",
        from = "ada@example.org",
      ) => {
        provider.reply.body = JSON.stringify({
          authentication: { dmarc },
          text,
          to: [to],
          from,
        });
      };
      const replies = () =>
        f.admin`select blocks from public.messages where thread_root_message_id=${root}`;
      for (const bad of ["\0", "\ud800"]) {
        inbox("pass", address(delivery), "Reply" + bad);
        expect(await send()).toBe(200);
        expect(await replies()).toHaveLength(0);
      }
      for (const verdict of ["fail", null]) {
        inbox(verdict);
        expect(await send()).toBe(200);
      }
      inbox(
        "pass",
        buildReplyAddress(delivery, Buffer.alloc(10), "example.org"),
      );
      expect(await send()).toBe(200);
      inbox("pass", address(delivery), "Reply", "someone@example.org");
      expect(await send()).toBe(200);
      expect(await replies()).toHaveLength(0);
      inbox("pass");
      for (const mode of ["auth", "db", "storage"] as const) {
        fault.mode = mode;
        expect(await send()).toBe(503);
      }
      fault.mode = "none";
      const event = randomUUID();
      expect(await send(event)).toBe(200);
      expect(await send(event)).toBe(200);
      expect([...(await replies())]).toEqual([
        { blocks: [{ type: "text", text: "Reply" }] },
      ]);
      const longEvent = "a".repeat(240);
      inbox("pass", address(delivery), "Long event");
      expect(await send(longEvent)).toBe(200);
      expect(await send(longEvent)).toBe(200);
      expect([...(await replies())]).toContainEqual({
        blocks: [{ type: "text", text: "Long event" }],
      });
      expect(await replies()).toHaveLength(2);
      expect(provider.requests[0]?.path).toBe(
        "/emails/receiving/inbound?html_format=cid",
      );
      const { principal } = await f.joinContact();
      for (const [verb, status] of Object.entries({
        APPROVE: "approved",
        DECLINE: "declined",
        CLARIFY: "clarification_requested",
      })) {
        const approval = await f.tenant(
          (tx) => requestApproval(tx, f, randomUUID()),
          principal,
        );
        const target = await notice(f, adapterId, bindingId, null, approval);
        inbox("pass", address(target.delivery), verb + "\nPlease review");
        expect(await send()).toBe(200);
        expect(
          (
            await f.admin`select status from public.approvals where id=${approval.approval_id}`
          )[0]?.status,
        ).toBe(status);
      }
      must(await runtime.runRevokeMyAdapterBinding(f.human, { bindingId }));
      inbox("pass");
      expect(await send()).toBe(200);
      expect(await replies()).toHaveLength(2);
    } finally {
      await provider.close();
      await runtime.dispose();
    }
  }));

test("Active unreadable email credentials return 503 and disabled or missing adapters match", () =>
  fixture(async (f) => {
    const { app, runtime } = adapterApp(f);
    try {
      const { adapterId } = await provision(f, "email", runtime);
      await f.admin`update private.adapter_credentials set key_id='k1' where adapter_id=${adapterId} and purpose='resend_api_key'`;
      const post = async (id: string) => {
        const response = await app.request("/adapters/email/" + id, {
          method: "POST",
          body: "{}",
        });
        return [
          response.status,
          response.headers.get("cache-control"),
          await response.text(),
        ];
      };
      expect(await post(adapterId)).toEqual([503, "no-store", ""]);
      const missing = await post(randomUUID());
      expect(missing).toEqual([
        404,
        "no-store",
        JSON.stringify({
          error: {
            code: "ADAPTER_UNAVAILABLE",
            message: "adapter unavailable",
          },
        }),
      ]);
      await f.admin`update public.adapters set status='disabled',disabled_at=now() where id=${adapterId}`;
      expect(await post(adapterId)).toEqual(missing);
    } finally {
      await runtime.dispose();
    }
  }));

test("Resend inbound retrieval accepts replies up to 512 KiB and acknowledges permanently oversized emails", () =>
  fixture(async (f) => {
    const provider = await receiver();
    const { app, runtime } = adapterApp(f, provider);
    try {
      const { adapterId, key, secret } = await provision(f, "email", runtime);
      const { bindingId } = must(
        await runtime.runBindMyEmailAdapter(f.human, {
          adapterId,
          email: "ada@example.org",
        }),
      );
      const { delivery, root } = await notice(f, adapterId, bindingId);
      const toAddress = buildReplyAddress(
        delivery,
        replyTokenMac(Buffer.from(key), delivery),
        "example.org",
      );
      const body = JSON.stringify({
        type: "email.received",
        data: { email_id: "large-inbound" },
      });
      const send = async () => {
        const eventId = randomUUID();
        const timestamp = Math.floor(Date.now() / 1000);
        const response = await app.request("/adapters/email/" + adapterId, {
          method: "POST",
          body,
          headers: {
            "svix-id": eventId,
            "svix-timestamp": String(timestamp),
            "svix-signature": signStandardWebhook(
              secret,
              eventId,
              timestamp,
              body,
            ),
          },
        });
        expect(response.headers.get("cache-control")).toBe("no-store");
        return response.status;
      };
      const replies = () =>
        f.admin`select blocks from public.messages where thread_root_message_id=${root}`;
      provider.reply.status = 200;
      provider.reply.body = JSON.stringify({
        authentication: { dmarc: "pass" },
        text: "Large reply\n> history",
        html: "<p>" + "x".repeat(90000) + "</p>",
        to: [toAddress],
        from: "ada@example.org",
      });
      expect(await send()).toBe(200);
      expect([...(await replies())]).toEqual([
        { blocks: [{ type: "text", text: "Large reply" }] },
      ]);
      provider.reply.body = JSON.stringify({
        authentication: { dmarc: "pass" },
        text: "Too large reply",
        html: "y".repeat(530000),
        to: [toAddress],
        from: "ada@example.org",
      });
      expect(await send()).toBe(200);
      expect(await replies()).toHaveLength(1);
      provider.reply.status = 500;
      provider.reply.body = "{}";
      expect(await send()).toBe(503);
    } finally {
      await provider.close();
      await runtime.dispose();
    }
  }));
