import { test, expect, spyOn } from "bun:test";
import { NextRequest } from "next/server";
import * as auth from "../src/lib/supabase-server";
import * as api from "../src/lib/api-client";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import { GET as listApprovals } from "../src/app/api/workspaces/[workspaceSlug]/approvals/route";
import { GET as readMemory } from "../src/app/api/workspaces/[workspaceSlug]/memories/[memoryId]/route";
import { GET as readQuestion } from "../src/app/api/workspaces/[workspaceSlug]/knowledge/[knowledgeRequestId]/route";
import { GET as listReports } from "../src/app/api/workspaces/[workspaceSlug]/reports/route";
import { GET as getApproval } from "../src/app/api/workspaces/[workspaceSlug]/approvals/[approvalId]/route";
import { POST as decideApproval } from "../src/app/api/workspaces/[workspaceSlug]/approvals/[approvalId]/decide/route";
import { POST as cancelApproval } from "../src/app/api/workspaces/[workspaceSlug]/approvals/[approvalId]/cancel/route";
import { GET as listPolicies } from "../src/app/api/workspaces/[workspaceSlug]/policies/route";
import { POST as setPolicy } from "../src/app/api/workspaces/[workspaceSlug]/policies/route";
import { GET as getEffectivePolicy } from "../src/app/api/workspaces/[workspaceSlug]/policies/effective/route";
import { GET as listHeldWakes } from "../src/app/api/workspaces/[workspaceSlug]/deliveries/held/route";
import { POST as releaseHeldWake } from "../src/app/api/workspaces/[workspaceSlug]/deliveries/held/release/route";
import { GET as listAdapters } from "../src/app/api/workspaces/[workspaceSlug]/adapters/route";
import { POST as setAdapter } from "../src/app/api/workspaces/[workspaceSlug]/adapters/route";
import { POST as setAdapterCredential } from "../src/app/api/workspaces/[workspaceSlug]/adapters/[adapterId]/credentials/route";
import { GET as listAdapterBindings } from "../src/app/api/workspaces/[workspaceSlug]/adapters/[adapterId]/bindings/route";
import { POST as revokeAdapterBinding } from "../src/app/api/workspaces/[workspaceSlug]/adapter-bindings/[bindingId]/revoke/route";
import { GET as listAvailableAdapters } from "../src/app/api/workspaces/[workspaceSlug]/me/adapters/route";
import { GET as listMyAdapterBindings } from "../src/app/api/workspaces/[workspaceSlug]/me/adapter-bindings/route";
import { POST as bindMyEmailAdapter } from "../src/app/api/workspaces/[workspaceSlug]/me/adapters/[adapterId]/email-binding/route";
import { POST as createMyAdapterLinkCode } from "../src/app/api/workspaces/[workspaceSlug]/me/adapters/[adapterId]/link-code/route";
import { POST as revokeMyAdapterBinding } from "../src/app/api/workspaces/[workspaceSlug]/me/adapter-bindings/[bindingId]/revoke/route";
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
const decision = { decision: "approve", idempotencyKey: "retain-this-key" };
function request(path: string, body?: unknown, from = origin) {
  return new NextRequest(origin + "/api/workspaces/team/" + path, {
    headers: { origin: from },
    ...(body === undefined
      ? {}
      : { method: "POST", body: JSON.stringify(body) }),
  });
}
async function fakeApi(
  reply: (body: unknown, url: string) => Response,
  run: () => Promise<void>,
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
          role: "admin",
        },
      ],
    },
  });
  const original = globalThis.fetch;
  try {
    globalThis.fetch = Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
        reply(
          typeof init?.body === "string" ? JSON.parse(init.body) : null,
          input instanceof Request ? input.url : String(input),
        ),
      { preconnect: original.preconnect },
    );
    await run();
  } finally {
    globalThis.fetch = original;
    session.mockRestore();
    discovery.mockRestore();
  }
}
test("[control:b21-web-bff-governance] decisions preserve keys, status and errors", async () => {
  const calls: unknown[] = [];
  await fakeApi(
    (body) => {
      calls.push(body);
      return Response.json(
        { error: { code: "APPROVAL_STALE", message: "stale" } },
        { status: 409 },
      );
    },
    async () => {
      expect(
        (
          await decideApproval(
            request("approvals", decision, "https://other.example"),
            ctx,
          )
        ).status,
      ).toBe(403);
      expect(
        (await listApprovals(request("approvals?limit=1&limit=2"), ctx)).status,
      ).toBe(400);
      for (const idempotencyKey of [undefined, "", "x".repeat(257)])
        expect(
          (
            await decideApproval(
              request("approvals", { ...decision, idempotencyKey }),
              ctx,
            )
          ).status,
        ).toBe(400);
      const response = await decideApproval(
        request("approvals", decision),
        ctx,
      );
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        error: { code: "APPROVAL_STALE" },
      });
      expect(calls).toEqual([{ ...decision, approvalId: id }]);
    },
  );
});
test("[control:b21-web-bff-secrets] all handlers reject unexpected secrets and both sensitive responses disable referrers", async () => {
  const secret = "sentinel-credential";
  const cases = [
    [listApprovals, "approvals", undefined, false],
    [getApproval, "approvals/" + id + "", undefined, false],
    [decideApproval, "approvals/" + id + "/decide", decision, false],
    [cancelApproval, "approvals/" + id + "/cancel", {}, false],
    [listPolicies, "policies", undefined, false],
    [
      setPolicy,
      "policies",
      { target: { scope: "workspace" }, rules: {}, expectedVersion: 0 },
      false,
    ],
    [
      getEffectivePolicy,
      "policies/effective?conversationId=" + id + "",
      undefined,
      false,
    ],
    [listHeldWakes, "deliveries/held", undefined, false],
    [
      releaseHeldWake,
      "deliveries/held/release",
      { connectionId: id, conversationId: id },
      false,
    ],
    [listAdapters, "adapters", undefined, false],
    [
      setAdapter,
      "adapters",
      {
        adapterId: null,
        kind: "telegram",
        expectedVersion: 0,
        settings: { displayName: "Bot" },
      },
      false,
    ],
    [
      setAdapterCredential,
      "adapters/" + id + "/credentials",
      { purpose: "telegram_bot_token", secret },
      true,
    ],
    [listAdapterBindings, "adapters/" + id + "/bindings", undefined, false],
    [revokeAdapterBinding, "adapter-bindings/" + id + "/revoke", {}, false],
    [listAvailableAdapters, "me/adapters", undefined, false],
    [listMyAdapterBindings, "me/adapter-bindings", undefined, false],
    [
      bindMyEmailAdapter,
      "me/adapters/" + id + "/email-binding",
      { email: "member@example.test" },
      false,
    ],
    [createMyAdapterLinkCode, "me/adapters/" + id + "/link-code", {}, true],
    [
      revokeMyAdapterBinding,
      "me/adapter-bindings/" + id + "/revoke",
      {},
      false,
    ],
  ] as const;
  let answer: unknown;
  await fakeApi(
    () => Response.json(answer),
    async () => {
      for (const [handler, path, body, sensitive] of cases) {
        answer =
          handler === setAdapterCredential
            ? { outcome: "saved" }
            : handler === createMyAdapterLinkCode
              ? { code: "once", expiresAt: "2026-12-16T12:00:00Z" }
              : { secret };
        const response = await handler(request(path, body), ctx);
        expect(response.headers.get("cache-control")).toContain("no-store");
        if (sensitive) {
          expect(response.headers.get("referrer-policy")).toBe("no-referrer");
          expect(response.status).toBe(200);
        } else expect(response.status).toBe(503);
        expect(await response.text()).not.toContain(secret);
      }
    },
  );
});

test("[control:b05-older-api] after a rollback of only the API, Home still gets the tasks", async () => {
  const tasks = {
    observedAt: "2026-12-25T09:00:00.000Z",
    reports: [],
    counts: { needs_you: 0, in_progress: 0, quiet: 0, finished: 0 },
    ais: [],
    conversations: [],
    hasOlderReports: false,
    nextCursor: null,
  };
  const refuse = (status: number, code: string) =>
    Response.json({ error: { code, message: "no" } }, { status });
  const read = async (reply: (query: URLSearchParams) => Response) => {
    const queries: string[] = [];
    let answer: { readonly status: number; readonly body: unknown } = {
      status: 0,
      body: null,
    };
    await fakeApi(
      (_body, url) => {
        const { searchParams } = new URL(url);
        queries.push(String(searchParams));
        return reply(searchParams);
      },
      async () => {
        const response = await listReports(
          request(
            "reports?audience=mine&includeWaiting=true&includeHeld=true&includeSteps=true",
          ),
          ctx,
        );
        answer = { status: response.status, body: await response.json() };
      },
    );
    return { ...answer, queries };
  };

  expect(
    await read((query) =>
      query.has("includeHeld")
        ? refuse(400, "INVALID_INPUT")
        : Response.json(tasks),
    ),
  ).toEqual({
    status: 200,
    body: tasks,
    queries: [
      "audience=mine&includeWaiting=true&includeHeld=true&includeSteps=true",
      "audience=mine&includeWaiting=true&includeSteps=true",
    ],
  });
  expect(
    (
      await read((query) =>
        query.has("includeSteps")
          ? refuse(400, "INVALID_INPUT")
          : Response.json(tasks),
      )
    ).queries,
  ).toEqual([
    "audience=mine&includeWaiting=true&includeHeld=true&includeSteps=true",
    "audience=mine&includeWaiting=true&includeSteps=true",
    "audience=mine&includeWaiting=true",
  ]);
  for (const [status, code] of [
    [403, "FORBIDDEN"],
    [503, "STORAGE_UNAVAILABLE"],
  ] as const) {
    const { queries, status: got } = await read(() => refuse(status, code));
    expect(got).toBe(status);
    expect(new Set(queries)).toEqual(
      new Set([
        "audience=mine&includeWaiting=true&includeHeld=true&includeSteps=true",
      ]),
    );
  }
});

test("[control:kept-answer-older-api] a memory and a question open also when the API does not know the parts of a fact", async () => {
  const id = "30000000-0000-4000-8000-000000000001";
  const queriesOf = async (
    open: (url: string) => Promise<Response>,
    name: string,
  ) => {
    const queries: string[] = [];
    await fakeApi(
      (_body, url) => {
        const { searchParams } = new URL(url);
        queries.push(String(searchParams));
        return Response.json(
          { error: { code: "INVALID_INPUT", message: "no" } },
          { status: searchParams.has("includeFact") ? 400 : 404 },
        );
      },
      async () => {
        const response = await open(`${name}/${id}?includeFact=true`);
        expect(response.status).toBe(404);
      },
    );
    return queries;
  };
  expect(
    await queriesOf(
      (url) =>
        readMemory(request(url), {
          params: Promise.resolve({ workspaceSlug, memoryId: id }),
        }),
      "memories",
    ),
  ).toEqual([`includeFact=true&memoryId=${id}`, `memoryId=${id}`]);
  expect(
    await queriesOf(
      (url) =>
        readQuestion(request(url), {
          params: Promise.resolve({
            workspaceSlug,
            knowledgeRequestId: id,
          }),
        }),
      "knowledge",
    ),
  ).toEqual([
    `includeFact=true&knowledgeRequestId=${id}`,
    `knowledgeRequestId=${id}`,
  ]);
});

test("[control:reply-answer-older-api] a question keeps its facts when the API knows them and not the sign of a later reply", async () => {
  const id = "30000000-0000-4000-8000-000000000001";
  const open = (query: string) =>
    readQuestion(request(`knowledge/${id}?${query}`), {
      params: Promise.resolve({ workspaceSlug, knowledgeRequestId: id }),
    });
  const queries: string[] = [];
  await fakeApi(
    (_body, url) => {
      const { searchParams } = new URL(url);
      queries.push(String(searchParams));
      return Response.json(
        { error: { code: "INVALID_INPUT", message: "no" } },
        { status: searchParams.has("includeLaterReply") ? 400 : 404 },
      );
    },
    async () => {
      const both = await open("includeFact=true&includeLaterReply=true");
      expect(both.status).toBe(404);
      for (const wrong of ["includeLaterReply=1", "includeFact=true&other=1"])
        expect((await open(wrong)).status).toBe(400);
    },
  );
  expect(queries).toEqual([
    `includeFact=true&includeLaterReply=true&knowledgeRequestId=${id}`,
    `includeFact=true&knowledgeRequestId=${id}`,
  ]);
});
