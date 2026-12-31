import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { NextRequest } from "next/server";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GET as getWorkspaceShell } from "../src/app/api/workspaces/[workspaceSlug]/shell/route";
import { CreateWorkspaceForm } from "../src/components/auth/create-workspace-form";
import { OnboardingView } from "../src/components/auth/onboarding-view";
import { WorkspaceMenu } from "../src/components/chrome/workspace-menu";
import { submitMessageRedaction } from "../src/components/feed/message-card-api";
import { QuickSwitcher } from "../src/components/quick-switcher";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../src/lib/active-workspace";
import { shouldStopRealtimeReconnect } from "../src/lib/realtime-client";
import {
  bindActiveTabWorkspace,
  fetchWorkspaceApi,
  prepareWorkspaceMove,
  withPageWorkspace,
} from "../src/lib/workspace-fetch";
import { handleRenameWorkspacePatch } from "../src/lib/workspace-rename-route";
import { handleWorkspaceShellGet } from "../src/lib/workspace-shell-route";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";
import { renderPage } from "./render-page";

const TEST_ROUTER: AppRouterInstance = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  push: () => {},
  replace: () => {},
  prefetch: () => {},
  bfcacheId: "test",
};

const WS_A = "11111111-1111-4111-8111-111111111111";
const WS_B = "22222222-2222-4222-8222-222222222222";
const VIEWER_ID = "33333333-3333-4333-8333-333333333333";
const CONV_ID = "44444444-4444-4444-8444-444444444444";

function makeView(role: "owner" | "admin" | "member"): WorkspaceShellView {
  return {
    workspace: { id: WS_A, slug: "make-test", name: "Make Test" },
    viewer: {
      participantId: VIEWER_ID,
      displayName: "Alex Mercer",
      handle: "alex",
      kind: "human",
      role,
      canCreateChannel: true,
      canCreateDm: true,
      canManageWorkspace: role !== "member",
      canSend: true,
      capabilities: [],
      description: null,
      knowledgeDomains: [],
      profileRevision: 1,
    },
    memberships: [
      {
        workspaceId: WS_A,
        workspaceSlug: "make-test",
        workspaceName: "Make Test",
        participantId: VIEWER_ID,
        role,
      },
      {
        workspaceId: WS_B,
        workspaceSlug: "ops-lab",
        workspaceName: "Ops Lab",
        participantId: VIEWER_ID,
        role: "member",
      },
    ],
    channels: [
      {
        groupPath: null,
        conversationId: CONV_ID,
        slug: "general",
        name: "General",
        purpose: "Main channel",
        kind: "public_channel",
        archivedAt: null,
        lastSequence: "1",
        lastReadSequence: "1",
        unreadCount: 0,
        unreadMentionCount: 0,
        viewerRole: role === "owner" ? "owner" : "member",
        instructionVersion: 0,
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

function renderWithAppContext(element: React.ReactElement): string {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderToStaticMarkup(
    React.createElement(
      AppRouterContext.Provider,
      { value: TEST_ROUTER },
      React.createElement(
        PathnameContext.Provider,
        { value: "/w/make-test/channels/general" },
        React.createElement(QueryClientProvider, { client }, element),
      ),
    ),
  );
}

test("[control:address-refresh-header] the current page and a single move name the Workspace", async () => {
  const here = new URL("https://app.nech.ai/w/team/channels/general");
  const calls: RequestInit[] = [];
  const send = withPageWorkspace(
    Object.assign(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        calls.push(init ?? {});
        return new Response();
      },
      { preconnect: () => {} },
    ),
    here,
  );
  const headers = { rsc: "1", "next-router-state-tree": "tree" };
  const url = new URL("?_rsc=refresh", here);
  const unbind = bindActiveTabWorkspace(WS_A, "team");
  try {
    await send(url, { headers });
    const current = calls.shift();
    expect(
      new Headers(current?.headers).get(EXPECTED_WORKSPACE_ID_HEADER),
    ).toBe(WS_A);
    expect(current?.mode).toBe("same-origin");
    const target = new URL("/w/studio/channels/general?view=tasks#item", here);
    const from = new URL("?view=tasks#item", here).href;
    expect(prepareWorkspaceMove(from, WS_B, "studio")).toBeNull();
    expect(prepareWorkspaceMove(from, WS_A, "studio")).toBe(target.href);
    await send(target, {
      headers: { ...headers, "next-router-prefetch": "1" },
    });
    await send(new URL(target.pathname, "https://other.example"), { headers });
    await send(target, { headers });
    expect(
      new Headers(calls.pop()?.headers).get(EXPECTED_WORKSPACE_ID_HEADER),
    ).toBe(WS_A);
    await send(target, { headers });
    await send(new URL(here.pathname, "https://other.example"), { headers });
    await send(new URL("/w/team/work", here), { headers });
    await send(url, { headers: { ...headers, "next-router-prefetch": "1" } });
    await send(url, { method: "POST", headers });
    await send(url, { headers: { rsc: "1" } });
    await send(url);
  } finally {
    unbind();
  }
  await send(url, { headers });
  expect(calls).toHaveLength(10);
  for (const call of calls)
    expect(new Headers(call.headers).has(EXPECTED_WORKSPACE_ID_HEADER)).toBe(
      false,
    );
});

describe("WorkspaceMenu, QuickSwitcher Workspaces, forms, and rename BFF route", () => {
  test("[control:workspace-menu-and-previews] renders app.nech.ai/w/<slug> previews, removes UTF-16 maxLength on name, and lists Workspaces in QuickSwitcher", () => {
    const headerHtml = renderWithAppContext(
      React.createElement(WorkspaceMenu, {
        view: makeView("owner"),
        variant: "header",
      }),
    );
    expect(headerHtml).toContain('data-testid="workspace-menu-trigger"');
    expect(headerHtml).toContain("Make Test");
    expect(headerHtml).toContain("app.nech.ai/w/make-test");

    const railHtml = renderWithAppContext(
      React.createElement(WorkspaceMenu, {
        view: makeView("member"),
        variant: "rail",
      }),
    );
    expect(railHtml).toContain('data-testid="rail-workspace-menu-trigger"');

    const createHtml = renderWithAppContext(
      React.createElement(CreateWorkspaceForm, { idPrefix: "test-ws" }),
    );
    expect(createHtml).toContain("app.nech.ai/w/acme-robotics");
    expect(createHtml).not.toContain(
      'id="test-ws-name" name="name" required="" maxLength="120"',
    );
    expect(createHtml).not.toContain('name="name" maxLength="120"');

    const onboardingHtml = renderPage(
      React.createElement(OnboardingView, {
        email: "alex@nech.ai",
        workspaces: makeView("owner").memberships,
        discoveryError: null,
      }),
    );
    expect(onboardingHtml).toContain("app.nech.ai/w/make-test");
    expect(onboardingHtml).toContain("app.nech.ai/w/ops-lab");

    const quickHtml = renderWithAppContext(
      React.createElement(QuickSwitcher, {
        open: true,
        onOpenChange: () => {},
        view: makeView("owner"),
      }),
    );
    expect(quickHtml).toContain("Workspaces");
    expect(quickHtml).toContain("Make Test (/w/make-test)");
    expect(quickHtml).toContain("Ops Lab (/w/ops-lab)");

    expect(
      shouldStopRealtimeReconnect({ kind: "ticket_http", status: 409 }),
    ).toBe(true);
  });

  test("[control:workspace-rename-bff] enforces same-origin, owner-only access, expectedWorkspaceId conflict, and clean API relay", async () => {
    const crossOrigin = await handleRenameWorkspacePatch(
      new NextRequest("http://localhost:3700/api/workspaces/make-test", {
        method: "PATCH",
        headers: { origin: "https://evil.example" },
        body: JSON.stringify({ slug: "alex", name: "Alex" }),
      }),
      "make-test",
    );
    expect(crossOrigin.status).toBe(403);

    const emptyBody = await handleRenameWorkspacePatch(
      new NextRequest("http://localhost:3700/api/workspaces/make-test", {
        method: "PATCH",
        headers: { origin: "http://localhost:3700" },
        body: JSON.stringify({}),
      }),
      "make-test",
    );
    expect(emptyBody.status).toBe(400);

    const excessField = await handleRenameWorkspacePatch(
      new NextRequest("http://localhost:3700/api/workspaces/make-test", {
        method: "PATCH",
        headers: { origin: "http://localhost:3700" },
        body: JSON.stringify({ slug: "alex", extra: true }),
      }),
      "make-test",
    );
    expect(excessField.status).toBe(400);

    let renameCalls = 0;
    const adminDenied = await handleRenameWorkspacePatch(
      new NextRequest("http://localhost:3700/api/workspaces/make-test", {
        method: "PATCH",
        headers: {
          origin: "http://localhost:3700",
          [EXPECTED_WORKSPACE_ID_HEADER]: WS_A,
        },
        body: JSON.stringify({ slug: "alex", name: "Alex" }),
      }),
      "make-test",
      {
        resolveContext: async () => ({
          ok: true,
          accessToken: "jwt",
          workspaceId: WS_A,
          participantId: VIEWER_ID,
          role: "admin",
          canManageWorkspace: true,
        }),
        rename: async () => {
          renameCalls += 1;
          return {
            ok: true,
            status: 200,
            data: {
              workspaceId: WS_A,
              workspaceSlug: "alex",
              workspaceName: "Alex",
              unchanged: false,
            },
          };
        },
      },
    );
    expect(adminDenied.status).toBe(403);
    expect(renameCalls).toBe(0);

    let receivedExpected: string | null | undefined;
    const ownerSuccess = await handleRenameWorkspacePatch(
      new NextRequest("http://localhost:3700/api/workspaces/make-test", {
        method: "PATCH",
        headers: {
          origin: "http://localhost:3700",
          [EXPECTED_WORKSPACE_ID_HEADER]: WS_A,
        },
        body: JSON.stringify({ slug: "alex", name: "Alex" }),
      }),
      "make-test",
      {
        resolveContext: async (_slug, _signal, _extra, expected) => {
          receivedExpected = expected;
          return {
            ok: true,
            accessToken: "jwt",
            workspaceId: WS_A,
            participantId: VIEWER_ID,
            role: "owner",
            canManageWorkspace: true,
          };
        },
        rename: async (_token, workspaceId, input) => {
          renameCalls += 1;
          expect(workspaceId).toBe(WS_A);
          expect(input).toEqual({ slug: "alex", name: "Alex" });
          return {
            ok: true,
            status: 200,
            data: {
              workspaceId: WS_A,
              workspaceSlug: "alex",
              workspaceName: "Alex",
              unchanged: false,
            },
          };
        },
      },
    );
    expect(receivedExpected).toBe(WS_A);
    expect(ownerSuccess.status).toBe(200);
    expect(ownerSuccess.headers.get("x-nech-new-workspace-slug")).toBe("alex");
    expect(renameCalls).toBe(1);
    expect(await ownerSuccess.json()).toEqual({
      workspaceId: WS_A,
      workspaceSlug: "alex",
      workspaceName: "Alex",
      unchanged: false,
    });
  });

  test("F1 regression: workspace-shell, oversight, and feature query caches key by workspaceId instead of mutable workspaceSlug", () => {
    const root = resolve(import.meta.dir, "..", "src", "components");

    const shellSource = readFileSync(
      join(root, "workspace-shell-client.tsx"),
      "utf8",
    );
    expect(shellSource).not.toContain('["workspace-shell", workspaceSlug]');

    const oversightSource = readFileSync(
      join(root, "oversight", "oversight-conversation-client.tsx"),
      "utf8",
    );
    expect(oversightSource).not.toContain('["oversight", workspaceSlug');
    expect(oversightSource).toContain("useOptionalWorkspaceId()");

    const commsSource = readFileSync(
      join(root, "oversight", "use-communications-list.ts"),
      "utf8",
    );
    expect(commsSource).not.toContain('"oversight",\n      workspaceSlug');
    expect(commsSource).toContain("useOptionalWorkspaceId()");

    const renameAgentSource = readFileSync(
      join(root, "agents", "rename-agent.tsx"),
      "utf8",
    );
    expect(renameAgentSource).not.toContain(
      "query.queryKey[1] === workspaceSlug",
    );
    expect(renameAgentSource).toContain("useOptionalWorkspaceId()");

    const providersSource = readFileSync(join(root, "providers.tsx"), "utf8");
    expect(providersSource).not.toContain(
      "getPending: (workspaceSlug: string)",
    );
    expect(providersSource).toContain(
      "const key = `thread:${workspaceId}:${conversationId}:${threadRootMessageId}`;",
    );
    const memorySource = readFileSync(
      join(root, "..", "lib", "chat-memory.ts"),
      "utf8",
    );
    expect(memorySource).toContain(
      'return `${scope.workspaceId}:${scope.participantId}:${scope.conversationId}:${scope.threadRootMessageId ?? ""}`;',
    );
  });

  test("F2 regression: /shell route and workspace BFF clients enforce x-nech-expected-workspace-id", async () => {
    const badHeaderRes = await getWorkspaceShell(
      new NextRequest("http://localhost:3700/api/workspaces/make-test/shell", {
        headers: { [EXPECTED_WORKSPACE_ID_HEADER]: "not-a-uuid" },
      }),
      { params: Promise.resolve({ workspaceSlug: "make-test" }) },
    );
    expect(badHeaderRes.status).toBe(400);

    const shellRouteSource = readFileSync(
      resolve(import.meta.dir, "..", "src", "lib", "workspace-shell-route.ts"),
      "utf8",
    );
    expect(shellRouteSource).toContain("checkExpectedWorkspaceId");

    const mismatchShellRes = await handleWorkspaceShellGet(
      new NextRequest("http://localhost:3700/api/workspaces/make-test/shell", {
        headers: { [EXPECTED_WORKSPACE_ID_HEADER]: WS_B },
      }),
      "make-test",
      {
        loadShell: async () => ({
          kind: "ok",
          view: makeView("owner"),
        }),
      },
    );
    expect(mismatchShellRes.status).toBe(409);

    const matchingShellRes = await handleWorkspaceShellGet(
      new NextRequest("http://localhost:3700/api/workspaces/make-test/shell", {
        headers: { [EXPECTED_WORKSPACE_ID_HEADER]: WS_A },
      }),
      "make-test",
      {
        loadShell: async () => ({
          kind: "ok",
          view: makeView("owner"),
        }),
      },
    );
    expect(matchingShellRes.status).toBe(200);

    const realtimeSource = readFileSync(
      resolve(import.meta.dir, "..", "src", "lib", "realtime-client.ts"),
      "utf8",
    );
    expect(realtimeSource).toContain("EXPECTED_WORKSPACE_ID_HEADER");
    expect(realtimeSource).not.toContain('"x-nech-expected-workspace-id"');

    const originalFetch = globalThis.fetch;
    const capturedHeaders: (string | null)[] = [];
    const stubFetch: typeof fetch = Object.assign(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        capturedHeaders.push(headers.get(EXPECTED_WORKSPACE_ID_HEADER));
        return new Response(
          JSON.stringify({
            messageId: VIEWER_ID,
            kind: "message",
            entityType: "message",
            entityId: VIEWER_ID,
            alreadyRedacted: false,
            redactedAt: "2026-12-22T00:00:00.000Z",
            redactedMessageCount: 1,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
      { preconnect: originalFetch.preconnect },
    );
    globalThis.fetch = stubFetch;
    try {
      const redacted = await submitMessageRedaction({
        workspaceSlug: "make-test",
        expectedWorkspaceId: WS_A,
        messageId: VIEWER_ID,
        reason: "confidential",
      });
      expect(redacted.ok).toBe(true);
      expect(capturedHeaders.at(-1)).toBe(WS_A);

      const unbind = bindActiveTabWorkspace(WS_A, "shared-slug");
      try {
        await fetchWorkspaceApi(
          "/api/workspaces/shared-slug/billing/checkout",
          {
            method: "POST",
          },
        );
        expect(capturedHeaders.at(-1)).toBe(WS_A);

        await fetchWorkspaceApi("/api/workspaces/other-slug/billing/checkout", {
          method: "POST",
        });
        expect(capturedHeaders.at(-1)).toBeNull();
      } finally {
        unbind();
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
