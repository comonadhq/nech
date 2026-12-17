import { test, expect, spyOn } from "bun:test";
import { NextRequest } from "next/server";
import * as auth from "../src/lib/supabase-server";
import * as api from "../src/lib/api-client";
import { getCanonicalWebOrigin } from "../src/lib/origin";
const id = crypto.randomUUID(),
  workspaceSlug = "team",
  origin = getCanonicalWebOrigin();
const ctx = {
  params: Promise.resolve({
    workspaceSlug,
    approvalId: id,
    adapterId: id,
    bindingId: id,
  }),
};
function request(path: string, body?: unknown, from = origin) {
  return new NextRequest(origin + "/api/workspaces/team/" + path, {
    headers: { origin: from },
    ...(body === undefined
      ? {}
      : { method: "POST", body: JSON.stringify(body) }),
  });
}
async function fakeApi(
  reply: (body: unknown) => Response,
  run: () => Promise<void>,
  role: "member" | "admin" = "admin",
) {
  const session = spyOn(auth, "getAccessToken").mockResolvedValue({
    authenticated: true,
    userId: id,
    accessToken: "local",
    email: "alex@example.test",
  });
  const discovery = spyOn(api, "listWorkspaces").mockResolvedValue({
    ok: true,
    status: 200,
    data: {
      workspaces: [
        {
          workspaceSlug,
          workspaceId: id,
          participantId: id,
          workspaceName: "Team",
          role,
        },
      ],
    },
  });
  const original = globalThis.fetch;
  try {
    globalThis.fetch = Object.assign(
      async (_input: Parameters<typeof fetch>[0], init?: RequestInit) =>
        reply(typeof init?.body === "string" ? JSON.parse(init.body) : null),
      { preconnect: original.preconnect },
    );
    await run();
  } finally {
    globalThis.fetch = original;
    session.mockRestore();
    discovery.mockRestore();
  }
}
import { GET as getBilling } from "../src/app/api/workspaces/[workspaceSlug]/billing/route";
import { GET as listBillingPlans } from "../src/app/api/workspaces/[workspaceSlug]/billing/plans/route";
import { POST as createBillingCheckout } from "../src/app/api/workspaces/[workspaceSlug]/billing/checkout/route";
import { POST as createBillingPortal } from "../src/app/api/workspaces/[workspaceSlug]/billing/portal/route";

test("[control:b22-web-bff-billing] four routes reject duplicates and protect admin redirects", async () => {
  for (const handler of [
    getBilling,
    listBillingPlans,
    createBillingCheckout,
    createBillingPortal,
  ]) {
    const result = await handler(
      request(
        "billing?a=1&a=2",
        handler === getBilling || handler === listBillingPlans ? undefined : {},
      ),
      ctx,
    );
    expect(result.status).toBe(400);
    expect(result.headers.get("cache-control")).toBe(
      "no-store, private, max-age=0",
    );
  }
  for (const handler of [createBillingCheckout, createBillingPortal]) {
    const body =
      handler === createBillingCheckout
        ? { plan: "team", interval: "year", idempotencyKey: id }
        : { idempotencyKey: id };
    const call = () => handler(request("billing", body), ctx);
    expect(
      (await handler(request("billing", body, "https://other.test"), ctx))
        .status,
    ).toBe(403);
    await fakeApi(
      () => Response.error(),
      async () => {
        expect((await call()).status).toBe(403);
      },
      "member",
    );
    for (const [url, status] of [
      ["https://billing.stripe.com/p", 201],
      ["https://other.test/", 503],
    ] satisfies [string, number][]) {
      await fakeApi(
        (data) => {
          expect(data).toEqual(body);
          return Response.json({ url, expiresAt: null }, { status: 201 });
        },
        async () => {
          const response = await call();
          expect(response.status).toBe(status);
          expect(response.headers.get("referrer-policy")).toBe("no-referrer");
          expect(response.headers.get("cache-control")).toBe(
            "no-store, private, max-age=0",
          );
        },
      );
    }
  }
});
