import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createPgCredentialLookupStore } from "@nech/db";
import { createProcessRuntime, createRlsProcessLayer } from "@nech/runtime";
import {
  fixture,
  type Fixture,
} from "../../../packages/db/tests/b17-schema-counts.test";
import {
  signHumanTestJwt,
  createTestHumanJwtVerifier,
} from "../../../packages/db/tests/test-env";
import { createApiApp } from "../src/main";
import { extractApiErrorSpec } from "../src/errors";
import { TRPCError } from "@trpc/server";
function setup(f: Fixture) {
  const runtime = createProcessRuntime(
    createRlsProcessLayer(f.db, {
      billing: {
        provider: "offline",
        mode: "paid",
        webOrigin: "http://localhost:3700",
      },
    }),
  );
  const app = createApiApp({
    runtime,
    lookupStore: createPgCredentialLookupStore(f.db),
    jwtVerifier: createTestHumanJwtVerifier(),
  });
  const headers = (user: string = f.user) => ({
    authorization: "Bearer " + signHumanTestJwt(user),
    "x-nech-workspace-id": f.ws,
    "content-type": "application/json",
  });
  return { runtime, app, headers };
}
async function member(f: Fixture) {
  const id = randomUUID();
  await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values(${randomUUID()},${f.ws},'human','member',${id},'Member')`;
  return id;
}
async function lock(f: Fixture) {
  await f.admin`update public.billing_subscriptions set plan='personal',status='trialing',trial_ends_at=now()-interval '1 second' where workspace_id=${f.ws}`;
}
test("[control:b22-billing-doors] locked workspaces retain billing reads and admin payment links", () =>
  fixture(async (f) => {
    const { runtime, app, headers } = setup(f);
    try {
      const other = await member(f);
      await lock(f);
      for (const path of ["/v1/billing", "/v1/billing/plans"]) {
        const response = await app.request(path, { headers: headers(other) });
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toContain("no-store");
      }
      for (const action of ["checkout", "portal"]) {
        const request = (user: string) =>
          app.request("/v1/billing/" + action, {
            method: "POST",
            headers: headers(user),
            body: JSON.stringify({
              idempotencyKey: randomUUID(),
              ...(action === "checkout"
                ? { plan: "team", interval: "month" }
                : {}),
            }),
          });
        expect((await request(other)).status).toBe(403);
        const response = await request(f.user);
        expect(response.status).toBe(201);
        expect(response.headers.get("cache-control")).toContain("no-store");
        expect(response.headers.get("referrer-policy")).toBe("no-referrer");
        expect(await response.json()).toMatchObject({
          url: expect.stringContaining("http://localhost:3700/w/"),
          expiresAt: null,
        });
      }
    } finally {
      await runtime.dispose();
    }
  }));
test("[control:b22-agent-revoke-door] members cannot revoke and only agent targets can change", () =>
  fixture(async (f) => {
    const { app, runtime, headers } = setup(f);
    try {
      const agent = randomUUID(),
        other = await member(f);
      await f.admin`insert into public.participants(id,workspace_id,kind,role,display_name) values(${agent},${f.ws},'agent','member','Agent')`;
      await lock(f);
      const revoke = (id: string, user = f.user) =>
        app.request("/v1/participants/agents?participantId=" + id, {
          method: "DELETE",
          headers: headers(user),
        });
      expect((await revoke(agent, other)).status).toBe(403);
      expect((await revoke(f.human.participantId)).status).toBe(403);
      expect((await revoke(randomUUID())).status).toBe(404);
      for (const outcome of ["revoked", "already_revoked"]) {
        const response = await revoke(agent);
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
          outcome,
          participantId: agent,
        });
      }
    } finally {
      await runtime.dispose();
    }
  }));
test("[control:b22-quota-402] quota refusals keep the same code in REST and tRPC", () =>
  fixture(async (f) => {
    const { app, runtime, headers } = setup(f);
    try {
      await lock(f);
      const body = JSON.stringify({
        conversationId: f.conv,
        idempotencyKey: randomUUID(),
        blocks: [{ type: "text", text: "locked" }],
      });
      for (const path of ["/v1/messages", "/trpc/messages.send"]) {
        const response = await app.request(path, {
          method: "POST",
          headers: headers(),
          body,
        });
        expect(response.status).toBe(402);
        expect(await response.text()).toContain("QUOTA_EXCEEDED");
      }
      expect(
        extractApiErrorSpec(new TRPCError({ code: "PAYMENT_REQUIRED" })),
      ).toMatchObject({ httpStatus: 402, code: "QUOTA_EXCEEDED" });
    } finally {
      await runtime.dispose();
    }
  }));
test("checkout rejects workspaces with a live Stripe subscription and reopens after cancellation", () =>
  fixture(async (f) => {
    const { app, runtime, headers } = setup(f);
    try {
      const suffix = f.ws.replaceAll("-", "");
      const post = () =>
        app.request("/v1/billing/checkout", {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            plan: "business",
            interval: "month",
            idempotencyKey: randomUUID(),
          }),
        });
      for (const status of ["active", "trialing", "past_due", "expired"]) {
        await f.admin`update public.billing_subscriptions set plan='team',status=${status},stripe_customer_id=${"cus_" + suffix},stripe_subscription_id=${"sub_" + suffix},stripe_subscription_created=now(),trial_ends_at=${status === "trialing" ? new Date(Date.now() + 86400_000) : null},grace_ends_at=${status === "past_due" ? new Date(Date.now() + 86400_000) : null},expired_at=${status === "expired" ? new Date() : null},canceled_at=null where workspace_id=${f.ws}`;
        expect(
          await (
            await app.request("/v1/billing", { headers: headers() })
          ).json(),
        ).toMatchObject({ hasLiveSubscription: true });
        expect((await post()).status).toBe(409);
      }
      await f.admin`update public.billing_subscriptions set status='canceled',grace_ends_at=null,expired_at=null,canceled_at=now() where workspace_id=${f.ws}`;
      expect(
        await (await app.request("/v1/billing", { headers: headers() })).json(),
      ).toMatchObject({ hasLiveSubscription: false });
      expect((await post()).status).toBe(201);
    } finally {
      await runtime.dispose();
    }
  }));
