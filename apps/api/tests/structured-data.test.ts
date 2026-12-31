import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { fixture } from "../../../packages/db/tests/b17-schema-counts.test";
import { record, withConnect } from "./b17-connect-routes.test";
import { rpc } from "./b18-mcp-sessions.test";
import { addAi } from "./message-files.test";
import { complianceApi } from "./b23-doors.test";

test("[control:structured-data-api] reject invalid blocks, find, edit and clear every copy", () =>
  fixture(async (f) => {
    const api = complianceApi(f);
    try {
      const conversationId = f.conv;
      const card = {
        type: "data",
        title: "Furniture",
        schema: "invoice.summary",
        data: { lines: [{ name: "Walnut", total: 1280 }] },
      };
      const send = (blocks: unknown[]) =>
        api.request("/v1/messages", "POST", {
          conversationId,
          blocks,
          idempotencyKey: randomUUID(),
        });
      for (const blocks of [
        Array(9).fill(card),
        [{ ...card, schema: "Bad" }],
        [{ ...card, other: 1 }],
        ...[
          true,
          [],
          null,
          { x: { prototype: true } },
          { x: "a".repeat(16384) },
          { x: [[[[[[]]]]]] },
        ].map((data) => [{ ...card, data }]),
      ]) {
        expect((await send(blocks)).status).toBe(400);
      }
      const sent = await send([card]);
      expect(sent.status).toBe(201);
      const { id: messageId } = await sent.json();
      expect(typeof messageId).toBe("string");
      for (const query of ["Walnut", "Furniture", "invoice.summary"]) {
        const hits = await api.request("/v1/messages/search?query=" + query);
        expect(await hits.text(), query).toContain(messageId);
      }
      const edited = await api.request("/v1/messages", "PATCH", {
        conversationId,
        messageId,
        expectedRevision: 0,
        blocks: [{ ...card, data: { paid: true } }],
      });
      expect(edited.status).toBe(200);
      const history = await api.request(
        "/v1/messages/revisions?conversationId=" +
          conversationId +
          "&messageId=" +
          messageId,
      );
      expect(await history.text()).toContain("Walnut");
      const path = "/v1/messages/" + messageId + "/redact";
      const erased = await api.request(path, "POST", { reason: "other" });
      expect(await erased.text()).toContain('"redactedMessageCount":1');
      const target = new URLSearchParams({ conversationId, messageId });
      const preview = await api.request(`/v1/messages/deletion?${target}`);
      expect(await preview.json()).toEqual({ files: [] });
      const deletion = await api.request(`/v1/messages?${target}`, "DELETE");
      expect(deletion.status).toBe(409);
      expect(await deletion.json()).toMatchObject({
        error: { code: "CONFLICT" },
      });
      const feed = await api.request(
        "/v1/messages?conversationId=" + conversationId,
      );
      expect(await feed.json()).toMatchObject({
        messages: expect.arrayContaining([
          expect.objectContaining({
            id: messageId,
            status: "redacted",
            blocks: [{ type: "redacted", reason: "correlated_redaction" }],
          }),
        ]),
      });
      expect(
        await f.admin`select id from public.message_revisions where message_id=${messageId}`,
      ).toHaveLength(0);
      const second = await (await send([card])).json();
      expect(
        (
          await api.request(
            "/v1/messages?conversationId=" +
              conversationId +
              "&messageId=" +
              second.id,
            "DELETE",
          )
        ).status,
      ).toBe(200);
      expect(
        Array.from(
          await f.admin`select blocks,search_vector::text as words from public.messages where id=${second.id}`,
        ),
      ).toEqual([{ blocks: [{ type: "redacted" }], words: "" }]);
    } finally {
      await api.runtime.dispose();
    }
  }));

test("[control:structured-data-tools] an AI sends, edits and schedules a card with the same tools", () =>
  withConnect(async (f) => {
    const agent = await addAi(f);
    const use = async (name: string, args: Record<string, unknown>) => {
      const body = rpc("tools/call", {
        name,
        arguments: { conversationId: f.channel, ...args },
      });
      const reply = await f.request("/mcp", agent.token, "POST", body);
      const result = record(record(await reply.json()).result);
      expect(result.isError).not.toBe(true);
      return record(result.structuredContent);
    };
    const blocks = [
      {
        type: "data",
        data: { paid: false, total: 120 },
        schema: "invoice.summary",
      },
    ];
    const sent = await use("messages_send", {
      idempotencyKey: randomUUID(),
      blocks,
    });
    expect(sent.id).toBeString();
    const edited = await use("messages_edit", {
      messageId: sent.id,
      blocks: [{ type: "text", text: "Due Friday" }, ...blocks],
    });
    expect(JSON.stringify(edited)).toContain("invoice.summary");
    const scheduled = await use("messages_schedule", {
      idempotencyKey: randomUUID(),
      blocks,
      sendAt: new Date(Date.now() + 3600000).toISOString(),
    });
    expect(scheduled.status).toBe("pending");
  }));
