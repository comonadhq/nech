import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateParticipantToken } from "@nech/auth";
import { redactSecrets } from "@nech/runtime";
import { fixture } from "../../../packages/db/tests/b17-schema-counts.test";
import { office } from "../../../packages/db/tests/pending-messages-fixture";
import { signHumanTestJwt } from "../../../packages/db/tests/test-env";
import { runCli } from "../../../packages/sdk/cli/src/cli";
import { adapterApp } from "./b20-adapter-doors.test";

test("[control:sandbox-doors] one conversation, no delegation, immediate revocation", () =>
  fixture(async (f) => {
    const { app, runtime } = adapterApp(f);
    try {
      const o = await office(f),
        bot = await o.ai(o.alice);
      if (bot.principal.kind !== "machine") throw new Error("expected agent");
      const connectionId = bot.principal.connectionId;
      const a = await o.chat(o.alice, bot),
        b = await o.chat(o.alice, bot);
      await f.admin`update public.conversations set kind='public_channel' where id=${b}`;
      await f.admin`update public.channels set group_path='ops/billing' where conversation_id in (${a},${b})`;
      const visible = await f.post(null, a),
        hidden = await f.post(null, b);
      const owner = signHumanTestJwt(f.user),
        parent = generateParticipantToken();
      await f.admin`insert into private.credentials(workspace_id,participant_id,connection_id,principal_kind,token_prefix,token_hash,scopes)
 values(${f.ws},${bot.id},${connectionId},'machine','nech_pat_',${parent.tokenHash},array['messages:read'])`;
      const path = "/v1/connection-credentials/sandbox";
      const request = (
        token: string,
        url: string,
        body?: unknown,
        method = body ? "POST" : "GET",
      ) =>
        app.request(url, {
          method,
          headers: {
            authorization: "Bearer " + token,
            "X-Nech-Workspace-Id": f.ws,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        });
      const base = { allowedConversationIds: [a], scopes: ["messages:read"] };
      const mint = async () => {
        const res = await request(owner, path, {
          ...base,
          connectionId,
          label: "Invoices",
          scopes: [
            "messages:read",
            "messages:send",
            "memory:read",
            "memory:write",
          ],
        });
        expect(res.status).toBe(201);
        const data = await res.json();
        if (
          typeof data.token !== "string" ||
          typeof data.credentialId !== "string"
        )
          throw new Error("Missing one-time result");
        return { token: data.token, credentialId: data.credentialId };
      };
      const { token, credentialId } = await mint();
      expect(token.startsWith("nech_sbx_")).toBe(true);
      expect(redactSecrets(token)).toBe("[REDACTED]");
      const me = "/v1/participants/me";
      expect(await (await request(token, me)).json()).toMatchObject({
        sandbox: { label: "Invoices", allowedConversationIds: [a] },
      });
      expect((await request(token, path, base)).status).toBe(403);
      expect((await request(token, path)).status).toBe(403);
      const revoke = (by: string) =>
        request(by, path + "/" + credentialId, undefined, "DELETE");
      expect((await revoke(token)).status).toBe(403);
      expect((await request(parent.rawToken, path, base)).status).toBe(201);
      expect(
        (
          await request(parent.rawToken, path, {
            ...base,
            scopes: ["messages:send"],
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(parent.rawToken, path, {
            ...base,
            connectionId: randomUUID(),
          })
        ).status,
      ).toBe(403);
      expect(
        (await request(owner, path, { ...base, connectionId, ttlSeconds: 299 }))
          .status,
      ).toBe(400);
      expect(
        (
          await request(owner, path, {
            ...base,
            connectionId,
            scopes: ["channels:write"],
          })
        ).status,
      ).toBe(400);
      const list = await request(owner, path + "?connectionId=" + connectionId);
      expect(list.status).toBe(200);
      const listed = await list.text();
      expect(listed).toContain(credentialId);
      expect(listed.includes(token)).toBe(false);
      expect(listed).not.toMatch(/tokenHash|"token"/);
      const read = (by: string, id: string) =>
        request(by, "/v1/messages?conversationId=" + id);
      expect(await (await read(token, a)).text()).toContain(visible.id);
      expect((await read(token, b)).ok).toBe(false);
      for (const url of [
        "/v1/workspace-shell",
        "/v1/workspace-shell?groupPrefix=ops",
        "/v1/messages/search?query=history&groupPrefix=ops",
        "/v1/inbox?groupPrefix=ops",
        "/v1/inbox/wait?timeoutSeconds=0&afterCursor=0&groupPrefix=ops",
        "/v1/messages/search?query=history",
        "/v1/inbox",
        "/v1/inbox/wait?timeoutSeconds=0&afterCursor=0",
      ]) {
        const response = await request(token, url);
        expect(response.status, url).toBe(200);
        const text = await response.text();
        expect(text).not.toContain(b);
        if (url.includes("workspace-shell?")) expect(text).toContain(a);
        expect(text).not.toContain(hidden.id);
      }
      const body = {
        conversationId: a,
        idempotencyKey: randomUUID(),
        blocks: [
          { type: "text", text: "Check" },
          { type: "data", data: { total: 20 } },
        ],
      };
      expect(
        (
          await request(token, "/v1/messages/scheduled", {
            ...body,
            sendAt: new Date(Date.now() + 600000).toISOString(),
          })
        ).status,
      ).toBe(403);
      expect(
        (await request(token, "/v1/messages", { ...body, conversationId: b }))
          .ok,
      ).toBe(false);
      expect((await request(token, "/v1/messages", body)).status).toBe(201);
      for (let i = 0; i < 2; i++)
        expect((await revoke(parent.rawToken)).status).toBe(200);
      expect((await request(token, me)).ok).toBe(false);
      const expired = await mint();
      await f.admin`update private.credentials set expires_at=now() where id=${expired.credentialId}`;
      expect((await request(expired.token, me)).ok).toBe(false);
      const removed = await mint();
      await f.admin`update public.conversation_members set revoked_at=now() where participant_id=${bot.id} and conversation_id=${a}`;
      expect((await read(removed.token, a)).ok).toBe(false);
      await f.admin`update public.conversation_members set revoked_at=null where participant_id=${bot.id} and conversation_id=${a}`;
      const last = await mint();
      await f.admin`update public.participants set revoked_at=now() where id=${bot.id}`;
      expect((await request(last.token, me)).ok).toBe(false);
      await f.admin`update public.participants set revoked_at=null where id=${bot.id}`;
      await f.admin`update public.connections set status='revoked',revoked_at=now() where id=${connectionId}`;
      expect((await request(last.token, me)).ok).toBe(false);
    } finally {
      await runtime.dispose();
    }
  }));

test("[control:sandbox-group-mint] group mint uses the owned agent's private channels", () =>
  fixture(async (f) => {
    const { app, runtime } = adapterApp(f);
    try {
      const o = await office(f);
      const bot = await o.ai(o.alice);
      if (bot.principal.kind !== "machine") throw new Error("expected agent");
      const aiOnly = await o.chat(bot);
      const humanOnly = await o.chat(o.alice);
      await f.admin`update public.channels set group_path='ops/billing', slug=case when conversation_id=${aiOnly} then 'ai-only' else 'human-only' end where conversation_id in (${aiOnly},${humanOnly})`;
      let submitted: unknown;
      const exit = await runCli(
        [
          "sandbox",
          "mint",
          "--connection",
          bot.principal.connectionId,
          "--channel-prefix",
          "ops",
          "--scope",
          "messages:read",
        ],
        {
          HOME: join(tmpdir(), randomUUID()),
          NECH_TOKEN: signHumanTestJwt(f.user),
          NECH_WORKSPACE_ID: f.ws,
          NECH_API_URL: "https://api.example.test",
        },
        { stdin: async () => "", stdout: () => {}, stderr: () => {} },
        {
          fetch: async (url, init) => {
            if (init.method === "POST")
              submitted = JSON.parse(String(init.body));
            return app.fetch(new Request(url, init));
          },
        },
      );
      expect(submitted).toMatchObject({ allowedConversationIds: [aiOnly] });
      expect(exit).toBe(0);
    } finally {
      await runtime.dispose();
    }
  }));
