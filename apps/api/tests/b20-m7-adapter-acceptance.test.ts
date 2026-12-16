import { parseAdapterBindingId, parseAdapterId } from "@nech/auth";
import { test, expect } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  emailFixture as fixture,
  must,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { signHumanTestJwt } from "../../../packages/db/tests/test-env";
import { runProviderProbes } from "../../../tooling/probe-providers";
import { adapterApp, provision } from "./b20-adapter-doors.test";
test("[control:b20-probe-adapters] provider probes reject untrusted traffic without disclosing sentinels", async () => {
  const report = await runProviderProbes();
  expect(report.adapters).toEqual({ email: true, telegram: true, a2a: true });
  expect(report.leakedSentinels).toEqual([]);
  expect(report.ok).toBe(true);
});
test("[control:b20-m7-adapter-acceptance] the same workspace accepts A2A and protects both adapter endpoints", () =>
  fixture(async (f) => {
    const { app, runtime } = adapterApp(f);
    try {
      const headers = {
        authorization:
          "Bearer " + signHumanTestJwt(f.user, 3600, "ada@example.org"),
        "x-nech-workspace-id": f.ws,
        "content-type": "application/json",
      };
      expect((await app.request("/.well-known/agent-card.json")).status).toBe(
        200,
      );
      const rpc = await app.request("/a2a", {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "message/send",
          params: {
            message: {
              kind: "message",
              role: "user",
              messageId: randomUUID(),
              contextId: f.conv,
              parts: [{ kind: "text", text: "Review release" }],
            },
          },
        }),
      });
      expect(await rpc.json()).toMatchObject({
        id: 1,
        result: { kind: "message", contextId: f.conv },
      });
      for (const kind of ["email", "telegram"] as const) {
        const { adapterId, secret, token, key } = await provision(
          f,
          kind,
          runtime,
        );
        const intake = await app.request(
          "/adapters/" + kind + "/" + adapterId,
          { method: "POST", body: "{}" },
        );
        expect(intake.status).toBe(404);
        const response = await app.request("/v1/adapters", { headers });
        const raw = await response.text();
        expect(raw).toContain(adapterId);
        for (const value of [secret, token, key])
          expect(raw).not.toContain(value);
        const event = {
          adapterId: must(parseAdapterId(adapterId)),
          bindingId: must(parseAdapterBindingId(randomUUID())),
          eventId: randomUUID(),
        };
        const result = await runtime.runPostMessage(
          f.human,
          {
            conversationId: f.conv,
            idempotencyKey: randomUUID(),
            blocks: [{ type: "text", text: "Rejected" }],
          },
          { adapterEvent: event },
        );
        expect(result).toMatchObject({
          ok: false,
          error: { _tag: "Forbidden" },
        });
      }
      expect([
        ...(await f.admin`select blocks from public.messages where workspace_id=${f.ws}`),
      ]).toEqual([{ blocks: [{ type: "text", text: "Review release" }] }]);
    } finally {
      await runtime.dispose();
    }
  }));
