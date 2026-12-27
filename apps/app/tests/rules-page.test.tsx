import { expect, spyOn, test } from "bun:test";
import type { PolicyLayerRulesDto } from "@nech/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type * as React from "react";
import Page from "../src/app/w/[workspaceSlug]/governance/page";
import { GovernanceClient } from "../src/components/governance/governance-view";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";
import * as shell from "../src/lib/workspace-shell";
import { makeEvent, startSmallDom } from "./support/small-dom";
import { act } from "./support/watched-step";

const openRoot = startSmallDom();
const id = (part: number) =>
  `80000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const [CHAT, REQUEST, ME] = [id(1), id(2), id(3)];
const NOT_NOW = "Nech could not read this now.";
const GONE = "Nech cannot find this request.";
const NO_RIGHT =
  "Only a person who manages this Channel can change this Policy.";
let refreshes = 0;
const ROUTER = {
  back: () => {},
  forward: () => {},
  refresh: () => {
    refreshes++;
  },
  push: () => {},
  replace: () => {},
  prefetch: () => {},
  bfcacheId: "test",
};

function view(
  role: "admin" | "member",
  chatRole: "owner" | "member",
): WorkspaceShellView {
  return {
    workspace: { id: id(4), slug: "northwind", name: "Northwind Studio" },
    viewer: {
      participantId: ME,
      handle: "bob",
      kind: "human",
      role,
      displayName: "Bob",
      canManageWorkspace: role === "admin",
      canCreateChannel: true,
      canCreateDm: true,
      canSend: true,
      profileRevision: 0,
      capabilities: [],
      knowledgeDomains: [],
      description: null,
    },
    memberships: [],
    channels: [
      {
        conversationId: CHAT,
        slug: "orders",
        name: "orders",
        kind: "private_channel",
        purpose: "",
        instructionVersion: 1,
        archivedAt: null,
        viewerRole: chatRole,
        unreadCount: 0,
        unreadMentionCount: 0,
        lastReadSequence: "0",
        lastSequence: "0",
      },
    ],
    discoverableChannels: [],
    directMessages: [],
    participants: [],
    activeChannel: null,
    activeConversation: null,
    messages: [],
    nextBeforeSequence: null,
  };
}

interface Read {
  readonly role?: "admin" | "member";
  readonly chatRole?: "owner" | "member";
  readonly gone?: string;
  readonly problem?: string;
  readonly stored?: PolicyLayerRulesDto;
}

const client = new QueryClient();
function page(read: Read, content?: React.ReactElement): React.ReactElement {
  const role = read.role ?? "member";
  const sidebar = view(role, read.chatRole ?? "owner");
  const isRead = read.gone === undefined && read.problem === undefined;
  return (
    <AppRouterContext.Provider value={ROUTER}>
      <NuqsTestingAdapter>
        <QueryClientProvider client={client}>
          <WorkspaceChromeProvider
            value={{
              status: "ready",
              workspaceSlug: "northwind",
              viewer: sidebar.viewer,
              workspace: sidebar.workspace,
              sidebar,
              viewerRole: role,
              realtimeStatus: "connected",
              refreshSidebar: async () => {},
              listeners: new Set(),
            }}
          >
            {content ?? (
              <GovernanceClient
                workspaceSlug="northwind"
                query={`scope=request&requestId=${REQUEST}`}
                role={role}
                channels={sidebar.channels}
                direct={[]}
                participants={[]}
                policies={
                  read.stored === undefined
                    ? []
                    : [
                        {
                          policyId: id(9),
                          target: { scope: "request", requestId: REQUEST },
                          version: 1,
                          rules: read.stored,
                        },
                      ]
                }
                conversationId={isRead ? CHAT : null}
                gone={read.gone ?? null}
                problem={read.problem ?? null}
                effective={null}
                effectiveProblem={null}
              />
            )}
          </WorkspaceChromeProvider>
        </QueryClientProvider>
      </NuqsTestingAdapter>
    </AppRouterContext.Provider>
  );
}

const isReading = () => client.isMutating() > 0;
async function openDraft(read: Read = {}) {
  const app = await openRoot(page(read), isReading);
  await app.press("Edit policy");
  await app.type("maxHopDepth", "2");
  return app;
}
const typed = (app: Awaited<ReturnType<typeof openDraft>>) => ({
  value: Reflect.get(app.get("maxHopDepth"), "value"),
  isOff: app.isOff("Save"),
});

test("[control:rules-unread-draft] retrying a failed read keeps the draft without sending it", async () => {
  const app = await openDraft();
  await app.show(page({ problem: NOT_NOW }));
  expect(typed(app)).toEqual({ value: "2", isOff: true });
  expect(app.text()).toContain(NOT_NOW);
  const before = refreshes;
  await app.press("Try again");
  expect(refreshes).toBe(before + 1);
  await app.show(page({}));
  expect(typed(app)).toEqual({ value: "2", isOff: false });
  expect(app.has("Try again")).toBe(false);
  await app.show(page({ problem: NOT_NOW }));
  await app.press("Discard");
  expect(app.has("Edit policy")).toBe(false);
  expect(app.has("Try again")).toBe(true);
});

test("[control:rules-request-text] changing the request ID hides the previous target until the next request loads", async () => {
  const app = await openRoot(page({}), isReading);
  await app.type("Request ID", id(77));
  expect(app.has("Edit policy")).toBe(false);
  await app.type("Request ID", REQUEST);
  expect(app.has("Edit policy")).toBe(true);
});

test.each(["member", "admin"] as const)(
  "[control:rules-gone-draft] when a %s cannot read the request any more, the draft stays with the reason",
  async (role) => {
    const app = await openDraft({ role });
    await app.show(page({ role, gone: GONE }));
    expect(typed(app)).toEqual({ value: "2", isOff: true });
    expect(app.text()).toContain(GONE);
    expect(app.isOff("Discard")).toBe(false);
  },
);

test.each([true, false])(
  "[control:rules-right-back] a refusal locks the draft until a new read, with an intermediate denial: %s",
  async (denied) => {
    globalThis.fetch = Object.assign(
      async () => Response.json({ error: {} }, { status: 403 }),
      { preconnect: () => {} },
    );
    const app = await openDraft();
    await app.press("Save");
    expect(app.text()).toContain(NO_RIGHT);
    expect(typed(app)).toEqual({ value: "2", isOff: true });
    if (denied) {
      await app.show(page({ chatRole: "member" }));
      expect(typed(app)).toEqual({ value: "2", isOff: true });
      expect(app.text()).toContain(NO_RIGHT);
    }
    await app.show(page({ stored: { maxHopDepth: 1 } }));
    expect(typed(app)).toEqual({ value: "2", isOff: false });
    expect(app.text()).not.toContain(NO_RIGHT);
  },
);

test("[control:rules-conflict-retry] reading a newer version again sends no second save", async () => {
  const calls: string[] = [];
  globalThis.fetch = Object.assign(
    async (_url: RequestInfo | URL, init?: RequestInit) => {
      calls.push(init?.method ?? "GET");
      if (calls.length === 1) return Response.json({}, { status: 409 });
      if (calls.length === 2) return Response.json({}, { status: 503 });
      return Response.json({
        items: [
          {
            policyId: id(9),
            target: { scope: "request", requestId: REQUEST },
            version: 2,
            rules: { maxHopDepth: 1 },
          },
        ],
        nextCursor: null,
      });
    },
    { preconnect: () => {} },
  );
  const app = await openDraft();
  await app.press("Save");
  expect(calls).toEqual(["POST", "GET"]);
  expect(app.has("Try again")).toBe(true);
  expect(typed(app)).toEqual({ value: "2", isOff: true });
  const retry = app.get("Try again");
  await act(() => {
    retry.dispatchEvent(makeEvent("click"));
    retry.dispatchEvent(makeEvent("click"));
  });
  await app.settle();
  expect(calls).toEqual(["POST", "GET", "GET"]);
  expect(app.text()).toContain(
    "For each rule, select “Keep” for the saved value or “Use” for yours. Apply your choices to review the draft before saving.",
  );
  expect(app.has("Use 2")).toBe(true);
  expect(app.has("Keep 1")).toBe(true);
});

async function readRules(scope: string, status: number) {
  const viewForAdmin = view("admin", "owner");
  const load = spyOn(shell, "loadWorkspaceChrome").mockResolvedValue({
    kind: "ok",
    accessToken: "test",
    viewerRole: "admin",
    view: { ...viewForAdmin, participants: [viewForAdmin.viewer] },
  });
  const calls: string[] = [];
  globalThis.fetch = Object.assign(
    async (url: RequestInfo | URL) => {
      const path = new URL(String(url)).pathname;
      calls.push(path);
      if (path === "/v1/policies")
        return Response.json({ items: [], nextCursor: null });
      if (path === "/v1/requests/status")
        return Response.json({
          request: {
            id: REQUEST,
            conversationId: CHAT,
            requesterParticipantId: ME,
            assigneeParticipantId: id(6),
            claimable: false,
            requiredCapabilities: [],
            title: "Check the order",
            body: "Check the amount",
            status: "requested",
            requiresReview: false,
            overdue: false,
            lease: null,
            awaiting: null,
            correlationId: id(7),
            transitionCount: 1,
            terminalAt: null,
            input: {},
            createdAt: "2026-12-18T00:00:00.000Z",
            updatedAt: "2026-12-18T00:00:00.000Z",
            expiresAt: "2027-01-09T00:00:00.000Z",
          },
          responses: [],
          transitions: [],
          historyTruncated: false,
        });
      return Response.json({}, { status });
    },
    { preconnect: () => {} },
  );
  try {
    const result = await Page({
      params: Promise.resolve({ workspaceSlug: "northwind" }),
      searchParams: Promise.resolve({
        scope,
        conversationId: CHAT,
        requestId: REQUEST,
        participantId: ME,
      }),
    });
    expect(calls).toContain("/v1/policies/effective");
    return page({ role: "admin" }, result.props.children);
  } finally {
    load.mockRestore();
  }
}

test.each(["channel", "request", "workspace", "participant"])(
  "[control:rules-late-denial] access to the chat ends after loading the target for %s",
  async (scope) => {
    const app = await openRoot(await readRules(scope, 404), isReading);
    const unrelated = scope === "workspace" || scope === "participant";
    expect(app.has("Edit policy")).toBe(unrelated);
    if (!unrelated) expect(app.text()).toContain("or you cannot read it.");
    await app.show(await readRules(scope, 403));
    expect(app.has("Edit policy")).toBe(unrelated);
  },
);

test("[control:rules-retry-result] a failed preview can be read again while the draft stays open", async () => {
  const app = await openRoot(await readRules("channel", 503), isReading);
  await app.press("Edit policy");
  await app.type("maxHopDepth", "2");
  const before = refreshes;
  await app.press("Try again");
  expect(refreshes).toBe(before + 1);
  expect(typed(app).value).toBe("2");
});

test("[control:rules-refusal-latest] a read that arrived before a refused write cannot unlock the form", async () => {
  const refused = Promise.withResolvers<Response>();
  globalThis.fetch = Object.assign(() => refused.promise, {
    preconnect: () => {},
  });
  const app = await openRoot(page({}), () => false);
  await app.press("Edit policy");
  await app.type("maxHopDepth", "2");
  await app.press("Save");
  await app.show(page({ stored: { maxHopDepth: 1 } }));
  await act(async () => {
    refused.resolve(Response.json({}, { status: 403 }));
    await refused.promise;
  });
  await app.settle();
  expect(typed(app)).toEqual({ value: "2", isOff: true });
  expect(app.text()).toContain(NO_RIGHT);
  await app.show(page({ stored: { maxHopDepth: 1 } }));
  expect(typed(app)).toEqual({ value: "2", isOff: false });
});

test("[control:rules-refused-again] each refusal waits for its own read and a failed retry keeps the draft", async () => {
  let writes = 0;
  globalThis.fetch = Object.assign(
    async () => {
      writes++;
      return Response.json({}, { status: 403 });
    },
    { preconnect: () => {} },
  );
  const reads: PromiseWithResolvers<void>[] = [];
  const refresh = spyOn(ROUTER, "refresh").mockImplementation(() => {
    const read = Promise.withResolvers<void>();
    reads.push(read);
    return read.promise;
  });
  const app = await openDraft();
  const finish = async (index: number, read: Read) => {
    await app.show(page(read));
    expect(reads).toHaveLength(index + 1);
    await act(() => reads[index]?.resolve());
    await app.settle();
  };
  try {
    for (const index of [0, 1]) {
      await app.press("Save");
      await app.show(page({}));
      expect(typed(app)).toEqual({ value: "2", isOff: true });
      expect(app.text()).toContain(NO_RIGHT);
      await finish(index, index === 0 ? {} : { problem: NOT_NOW });
      expect(typed(app)).toEqual({ value: "2", isOff: index === 1 });
    }
    await app.press("Try again");
    await finish(2, { problem: NOT_NOW });
    expect(typed(app)).toEqual({ value: "2", isOff: true });
    expect(app.isOff("Discard")).toBe(false);
    await app.press("Try again");
    await finish(3, {});
    expect(typed(app)).toEqual({ value: "2", isOff: false });
    expect(writes).toBe(2);
  } finally {
    refresh.mockRestore();
  }
});
