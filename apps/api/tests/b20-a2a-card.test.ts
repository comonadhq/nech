import { test, expect } from "bun:test";
import { Hono } from "hono";
import { createPgCredentialLookupStore } from "@nech/db";
import { createProcessRuntime, createRlsProcessLayer } from "@nech/runtime";
import { buildAgentCard } from "@nech/protocols";
import { fixture } from "../../../packages/db/tests/b17-schema-counts.test";
import {
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import { mountA2aRoutes } from "../src/a2a";

test("[control:b20-a2a-card] discovery is public and the extended card requires a workspace bearer", () =>
  fixture(async (f) => {
    const app = new Hono();
    const runtime = createProcessRuntime(createRlsProcessLayer(f.db));
    const publicApiOrigin = "https://api.example.org";
    mountA2aRoutes(app, {
      runtime,
      publicApiOrigin,
      lookupStore: createPgCredentialLookupStore(f.db),
      jwtVerifier: createTestHumanJwtVerifier(),
    });
    try {
      const headers = {
        authorization: "Bearer " + signHumanTestJwt(f.user),
        "x-nech-workspace-id": f.ws,
      };
      const card = buildAgentCard(publicApiOrigin);
      for (const request of [{}, { headers }]) {
        const res = await app.request("/.well-known/agent-card.json", request);
        expect(res.status).toBe(200);
        expect(res.headers.get("cache-control")).toBe("public, max-age=300");
        const raw = await res.text();
        expect(JSON.parse(raw)).toEqual(card);
        for (const secret of [f.ws, f.owner, f.conv, f.user, "Ada", "Acme"])
          expect(raw).not.toContain(secret);
      }
      expect(card.protocolVersion).toBe("0.3.0");
      expect(card.securitySchemes.bearer).toEqual({
        type: "http",
        scheme: "bearer",
      });
      expect(card.skills.map((s) => s.id)).toEqual(["messages", "requests"]);
      const rpc = {
        method: "POST",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 7,
          method: "agent/getAuthenticatedExtendedCard",
        }),
      };
      expect((await app.request("/a2a", rpc)).status).toBe(401);
      expect(
        await (await app.request("/a2a", { ...rpc, headers })).json(),
      ).toMatchObject({ id: 7, result: { skills: card.skills } });
    } finally {
      await runtime.dispose();
    }
  }));
