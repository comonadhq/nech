import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type {
  ConnectionSummaryDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { toast } from "@nech/ui";
import { QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import * as React from "react";
import { ChatMemoryProvider } from "../src/components/chat-memory-provider";
import { DecisionStoresProvider } from "../src/components/home/decision-store";
import { PeopleClient } from "../src/components/people/people-client";
import {
  createAppQueryClient,
  WorkspaceIdentityProvider,
} from "../src/components/providers";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import type { ContactRow, InvitationRow } from "../src/lib/contacts-model";
import { READY_AFTER_MS } from "../src/lib/decision-guard";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";
import {
  DomNode,
  listNodes,
  makeEvent,
  startSmallDom,
} from "./support/small-dom";
import { act } from "./support/watched-step";

const openRoot = startSmallDom();
const realFetch = globalThis.fetch;

function put(target: object, name: string, value: unknown): () => void {
  const before = Object.getOwnPropertyDescriptor(target, name);
  Object.defineProperty(target, name, { value, configurable: true });
  return () =>
    void (before === undefined
      ? Reflect.deleteProperty(target, name)
      : Object.defineProperty(target, name, before));
}

let isHeld = false;
let putBack: readonly (() => void)[] = [];
beforeEach(() => {
  isHeld = false;
  putBack = [
    put(globalThis, "CSS", { escape: (text: string) => text }),
    put(DomNode.prototype, "checkVisibility", () => true),
  ];
});
afterEach(() => {
  for (const undo of putBack) undo();
});

const id = (part: number) =>
  `60000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const [ALICE, OSCAR, CLAUDE] = [id(1), id(2), id(3)];
const [HARBOUR, REED] = [id(6), id(7)];
const [OFFICE, SALES, WORKSPACE] = [id(20), id(21), id(90)];
const LATER = "2099-12-28T17:55:00.000Z";

const channel = (
  conversationId: string,
  slug: string,
  viewerRole: "owner" | "member",
): WorkspaceShellView["channels"][number] => ({
  groupPath: null,
  conversationId,
  slug,
  name: slug,
  purpose: "",
  kind: "public_channel",
  viewerRole,
  instructionVersion: 1,
  archivedAt: null,
  unreadCount: 0,
  unreadMentionCount: 0,
  lastSequence: "0",
  lastReadSequence: "0",
});

const NO_FACTS = {
  ownerParticipantId: null,
  ownerDisplayName: null,
  description: null,
  capabilities: [],
  knowledgeDomains: [],
  providers: [],
  lastMessageAt: null,
  openRequestCount: 0,
  guest: null,
} as const;

const person = (
  participantId: string,
  displayName: string,
): WorkspaceShellParticipantDto => ({
  participantId,
  displayName,
  handle: displayName.slice(0, 5).toLowerCase(),
  kind: "human",
  role: "member",
  primaryProvider: null,
  directory: NO_FACTS,
});
const guestInDirectory = (
  participantId: string,
  displayName: string,
): WorkspaceShellParticipantDto => ({
  ...person(participantId, displayName),
  kind: "external_contact",
  role: "contact",
  directory: {
    ...NO_FACTS,
    guest: {
      status: "active",
      invitedByParticipantId: OSCAR,
      invitedByDisplayName: "Oscar Lind",
      accessEndsAt: null,
    },
  },
});
const claudeOf = (
  ownerParticipantId: string,
  ownerDisplayName: string,
): WorkspaceShellParticipantDto => ({
  ...person(CLAUDE, "Claude"),
  kind: "agent",
  primaryProvider: "claude",
  directory: {
    ...NO_FACTS,
    ownerParticipantId,
    ownerDisplayName,
    providers: ["claude"],
  },
});

const ADMIN: WorkspaceShellView = {
  workspace: { id: WORKSPACE, slug: "northwind", name: "Northwind Studio" },
  viewer: {
    participantId: ALICE,
    handle: "alice",
    displayName: "Alice Morgan",
    kind: "human",
    role: "admin",
    description: null,
    capabilities: [],
    knowledgeDomains: [],
    profileRevision: 0,
    canSend: true,
    canCreateChannel: true,
    canCreateDm: true,
    canManageWorkspace: true,
  },
  channels: [
    channel(OFFICE, "office", "owner"),
    channel(SALES, "sales", "member"),
  ],
  discoverableChannels: [],
  directMessages: [],
  participants: [],
  activeChannel: null,
  activeConversation: null,
  messages: [],
  nextBeforeSequence: null,
  memberships: [],
};
const OWNER_OF_OFFICE: WorkspaceShellView = {
  ...ADMIN,
  viewer: { ...ADMIN.viewer, role: "member", canManageWorkspace: false },
};
const MEMBER: WorkspaceShellView = {
  ...OWNER_OF_OFFICE,
  channels: [
    channel(OFFICE, "office", "member"),
    channel(SALES, "sales", "member"),
  ],
};

const contact = (part: number, over: Partial<ContactRow> = {}): ContactRow => ({
  id: id(part),
  participantId: HARBOUR,
  conversationId: OFFICE,
  scopes: ["messages:read", "messages:send"],
  createdAt: "2026-12-20T09:00:00.000Z",
  status: "active",
  historyMode: "none",
  pinnedThreadRootId: null,
  hardExpiresAt: LATER,
  domain: "harbour.example",
  domainStatus: "unverified",
  handle: "harbour",
  displayName: "Harbour orders",
  canReplaceCredential: true,
  ...over,
});
const harbour = contact(60);
const reed = contact(61, {
  participantId: REED,
  conversationId: SALES,
  domain: "reed.example",
  handle: "reed",
  displayName: "Reed bills",
});

const link = (part: number, conversationId: string): InvitationRow => ({
  id: id(part),
  conversationId,
  accessMode: "web_view",
  authorizedByParticipantId: ALICE,
  createdByParticipantId: ALICE,
  createdAt: "2026-12-20T09:00:00.000Z",
  expiresAt: LATER,
  hardExpiresAt: null,
  historyMode: "none",
  pinnedThreadRootId: null,
  requireApproval: true,
  scopes: ["messages:read", "messages:send"],
  status: "live",
});

const connection: ConnectionSummaryDto = {
  connectionId: id(30),
  workspaceId: WORKSPACE,
  participantId: CLAUDE,
  participantDisplayName: "Claude",
  participantKind: "agent",
  ownerParticipantId: ALICE,
  transport: "mcp",
  provider: "claude",
  status: "active",
  destinationUrl: null,
  revokedAt: null,
  revokeReason: null,
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
  activeInboundSecretCount: 0,
  activeOutboundSecretCount: 0,
};

type Answer = Response | Promise<Response>;

interface Stored {
  readonly calls: string[];
  contacts: readonly ContactRow[];
  links: readonly InvitationRow[];
  connections: readonly ConnectionSummaryDto[];
  claude: ReturnType<typeof claudeOf>;
  answer: (name: string) => Answer | null;
}

function startServer() {
  const calls: string[] = [];
  const server: Stored = {
    calls,
    contacts: [harbour, reed],
    links: [],
    connections: [connection],
    claude: claudeOf(ALICE, "Alice Morgan"),
    answer: () => null,
  };
  const readStored = (name: string): Response => {
    switch (name) {
      case "GET /contacts":
        return Response.json({ contacts: server.contacts });
      case "GET /invitations":
        return Response.json({ invitations: server.links });
      case "GET /connections":
        return Response.json({ connections: server.connections });
      case "GET /shell":
        return Response.json({
          ...ADMIN,
          participants: [
            person(ALICE, "Alice Morgan"),
            person(OSCAR, "Oscar Lind"),
            server.claude,
            guestInDirectory(HARBOUR, "Harbour orders"),
            guestInDirectory(REED, "Reed bills"),
          ],
        });
      case `GET /participants/${CLAUDE}`:
        return Response.json({
          participant: {
            participantId: CLAUDE,
            handle: "claude",
            displayName: "Claude",
            kind: "agent",
            role: "member",
            ownerParticipantId: server.claude.directory?.ownerParticipantId,
            description: null,
            capabilities: [],
            knowledgeDomains: [],
            profileRevision: 0,
            primaryProvider: "claude",
            active: true,
          },
        });
      default:
        return new Response("{}", { status: 503 });
    }
  };
  const serve = async (input: string | URL | Request, init?: RequestInit) => {
    const { pathname } = new URL(
      input instanceof Request ? input.url : input,
      "http://nech.test",
    );
    const path = pathname.replace("/api/workspaces/northwind", "");
    const name = `${init?.method ?? "GET"} ${path}`;
    calls.push(name);
    return server.answer(name) ?? readStored(name);
  };
  globalThis.fetch = Object.assign(serve, { preconnect: realFetch.preconnect });
  return server;
}

const visited: string[] = [];
const ROUTER = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  push: (href: string) => void visited.push(href),
  replace: () => {},
  prefetch: () => {},
  bfcacheId: "test",
};

interface Shown {
  readonly view: WorkspaceShellView;
  readonly address: string;
}
const guestAddress = (participantId: string) =>
  `?participantId=${participantId}`;
const LIST = "";

async function openApp(first: Shown) {
  const client = createAppQueryClient();
  const listeners = new Set<never>();
  const build = (shown: Shown | null) => {
    const view = shown?.view ?? first.view;
    return (
      <AppRouterContext.Provider value={ROUTER}>
        <NuqsTestingAdapter hasMemory searchParams={shown?.address ?? LIST}>
          <QueryClientProvider client={client}>
            <ChatMemoryProvider>
              <DecisionStoresProvider>
                <WorkspaceIdentityProvider value={WORKSPACE}>
                  <WorkspaceChromeProvider
                    value={{
                      status: "ready",
                      workspaceSlug: "northwind",
                      viewer: view.viewer,
                      workspace: view.workspace,
                      sidebar: view,
                      viewerRole: "member",
                      realtimeStatus: "connected",
                      refreshSidebar: async () => {},
                      listeners,
                    }}
                  >
                    {shown === null ? (
                      <p>Home</p>
                    ) : (
                      <PeopleClient
                        view={view}
                        aiSetupLinks={{
                          guideUrl: "http://nech.test/guide",
                          docsUrl: "http://nech.test/docs",
                          mcpUrl: "http://nech.test/mcp",
                        }}
                      />
                    )}
                  </WorkspaceChromeProvider>
                </WorkspaceIdentityProvider>
              </DecisionStoresProvider>
            </ChatMemoryProvider>
          </QueryClientProvider>
        </NuqsTestingAdapter>
      </AppRouterContext.Provider>
    );
  };
  const app = await openRoot(
    build(first),
    () => !isHeld && client.isFetching() > 0,
  );
  return {
    ...app,
    show: (shown: Shown | null) => app.show(build(shown)),
    confirm: async (name: string) => {
      await act(() => Bun.sleep(READY_AFTER_MS + 50));
      await app.press(name);
    },
    choose: async (name: string) => {
      await app.press("More actions");
      const root = app.get("More actions").document;
      const item = (root === null ? [] : listNodes(root)).find(
        (node) =>
          node.getAttribute("role") === "menuitem" && node.textContent === name,
      );
      if (item === undefined) throw new Error(`There is no "${name}"`);
      await act(async () => {
        item.dispatchEvent(makeEvent("click"));
      });
      await app.settle();
    },
  };
}
type App = Awaited<ReturnType<typeof openApp>>;

function waitForAnswer() {
  const { promise, resolve } = Promise.withResolvers<Response>();
  return {
    promise,
    end: async (app: App, answer: Response) => {
      resolve(answer);
      await app.settle();
    },
  };
}
const refuse = (message: string) =>
  Response.json({ error: { code: "FORBIDDEN", message } }, { status: 403 });

const listNotDecided = (
  calls: readonly Parameters<typeof toast.error>[],
): readonly Parameters<typeof toast.error>[] =>
  calls.filter(([, options]) => options?.id?.startsWith("not-decided:"));

const spyOnToasts = () => {
  const shown = spyOn(toast, "error");
  shown.mockClear();
  return {
    texts: () => listNotDecided(shown.mock.calls).map(([text]) => text),
    open: () => {
      const [, options] = listNotDecided(shown.mock.calls).at(-1) ?? [];
      expect(options?.action?.label).toBe("Open");
      options?.action?.onAction?.(undefined, { source: "mouse" });
      return visited.at(-1);
    },
  };
};

const STOP = "Stop its access";
const guestCall = `DELETE /contacts`;

describe("a result about the access of a guest", () => {
  test("[control:people-result-guest-left] a refusal that comes after the person closed the pane stays in a notice, and Open leads to the reason", async () => {
    const late = waitForAnswer();
    const server = startServer();
    server.answer = (name) => (name === guestCall ? late.promise : null);
    const toasts = spyOnToasts();
    const app = await openApp({ view: ADMIN, address: guestAddress(HARBOUR) });
    await app.press(STOP);
    await app.confirm(STOP);
    await app.show({ view: ADMIN, address: LIST });
    await late.end(app, refuse("You cannot stop this guest."));
    expect(toasts.texts()).toEqual([
      "Not done yet. You cannot stop this guest. (Stop the access of Harbour orders)",
    ]);
    expect(toasts.open()).toBe(`/w/northwind/agents?participantId=${HARBOUR}`);
    await app.show(null);
    await app.show({ view: ADMIN, address: guestAddress(HARBOUR) });
    expect(app.textOf("guest-pane")).toContain("You cannot stop this guest.");
  });

  test("[control:people-result-guest-done] a lost answer is no failure when the guest is already in the wanted state", async () => {
    const server = startServer();
    server.answer = (name) => {
      if (name !== guestCall) return null;
      server.contacts = [{ ...harbour, status: "revoked" }, reed];
      return new Response("{}", { status: 503 });
    };
    const toasts = spyOnToasts();
    const app = await openApp({ view: ADMIN, address: guestAddress(HARBOUR) });
    await app.press(STOP);
    await app.confirm(STOP);
    expect(app.textOf("guest-pane")).not.toContain("The result is unknown");
    expect(app.text()).toContain("Harbour orders has no access any more.");
    expect(toasts.texts()).toEqual([]);
  });

  test("[control:people-result-guest-left-first] a press that comes after the guest left says that the guest left", async () => {
    const server = startServer();
    const waiting = { ...harbour, status: "pending_approval" as const };
    server.contacts = [waiting, reed];
    server.answer = (name) => {
      if (name !== "POST /contacts/approve") return null;
      server.contacts = [
        {
          ...harbour,
          status: "revoked",
          leftAt: "2026-12-26T21:05:00.000Z",
        },
        reed,
      ];
      return Response.json(
        { error: { code: "CONFLICT", message: "not_pending" } },
        { status: 409 },
      );
    };
    const app = await openApp({ view: ADMIN, address: guestAddress(HARBOUR) });
    await app.press("Let it in");
    const pane = app.textOf("guest-pane");
    expect(pane).toContain(
      "Harbour orders left the chat. To let them in again, make a new link.",
    );
    expect(pane).not.toContain("(Let Harbour orders in)");
    expect(pane).not.toContain("not_pending");
    expect(pane).toContain("26 Dec 2026, 21:05 UTC");
  });

  const LEFT = {
    status: "revoked",
    leftAt: "2026-12-26T21:05:00.000Z",
  } as const;
  const LATE = {
    left: "Harbour orders left the chat. To let them in again, make a new link.",
    stopped:
      "Harbour orders has no access any more. To let them in again, make a new link.",
    blocked: "Harbour orders is blocked now, so nothing changed.",
    over: "The time of Harbour orders is over. To let them in again, make a new link.",
    changed:
      "The access of Harbour orders changed at the same moment. Look at it, and then try again.",
    address:
      "Nech could not check the address of Harbour orders now. Try again later.",
    unknown:
      "The result is unknown. Look here again before you try it a second time.",
    noRight:
      "You cannot do this for Harbour orders any more. Ask a person who manages the channel.",
    archived: "The channel is archived, so nobody can come in.",
    noAddress:
      "Harbour orders has no address any more, so there is nothing to check.",
  } as const;
  const STATUS_OF: Readonly<Record<string, number>> = {
    forbidden: 403,
    conversation_unavailable: 404,
  };
  type Late = readonly [
    what: string,
    before: ContactRow["status"],
    action: string,
    call: string,
    code: string,
    after: Partial<ContactRow> | "gone" | null,
    words: string,
  ];
  const LATE_PRESSES: readonly Late[] = [
    [
      "a colleague stopped the guest",
      "pending_approval",
      "Let it in",
      "approve",
      "not_pending",
      { status: "revoked" },
      LATE.stopped,
    ],
    [
      "a colleague blocked the guest",
      "pending_approval",
      "Let it in",
      "approve",
      "not_pending",
      { status: "blocked" },
      LATE.blocked,
    ],
    [
      "the guest left before the block",
      "active",
      "Block it",
      "block",
      "invalid_transition",
      LEFT,
      LATE.left,
    ],
    [
      "the guest left before the new key",
      "active",
      "Make a new key",
      "rotate-credential",
      "contact_revoked",
      LEFT,
      LATE.left,
    ],
    [
      "the time of the guest ended before the new key",
      "active",
      "Make a new key",
      "rotate-credential",
      "hard_expired",
      { hardExpiresAt: "2026-12-26T21:05:00.000Z" },
      LATE.over,
    ],
    [
      "a colleague renewed the access",
      "active",
      "Block it",
      "block",
      "invalid_transition",
      {},
      LATE.changed,
    ],
    [
      "the guest left before the check of the address",
      "active",
      "Check the address",
      "verify-domain",
      "contact_revoked",
      LEFT,
      LATE.left,
    ],
    [
      "the check of the address is busy",
      "active",
      "Check the address",
      "verify-domain",
      "throttled",
      {},
      LATE.address,
    ],
    [
      "the guest removed the address",
      "active",
      "Check the address",
      "verify-domain",
      "no_domain",
      { domain: null },
      LATE.noAddress,
    ],
    [
      "the time of a blocked guest ended before the new key",
      "blocked",
      "Make a new key",
      "rotate-credential",
      "hard_expired",
      { hardExpiresAt: "2026-12-26T21:05:00.000Z" },
      LATE.over,
    ],
    [
      "the clock of the browser is late",
      "active",
      "Make a new key",
      "rotate-credential",
      "hard_expired",
      {},
      LATE.over,
    ],
    [
      "a colleague archived the channel",
      "pending_approval",
      "Let it in",
      "approve",
      "conversation_unavailable",
      {},
      LATE.archived,
    ],
    [
      "a colleague took the right away",
      "pending_approval",
      "Let it in",
      "approve",
      "forbidden",
      "gone",
      LATE.noRight,
    ],
    [
      "nobody can read the guests again",
      "pending_approval",
      "Let it in",
      "approve",
      "not_pending",
      null,
      LATE.unknown,
    ],
  ];
  test.each(LATE_PRESSES)(
    "[control:people-result-late-press] %s, and the pane says it with no code",
    async (_, before, action, call, code, after, words) => {
      const server = startServer();
      server.contacts = [{ ...harbour, status: before }, reed];
      let isLate = false;
      server.answer = (name) => {
        if (isLate && after === null && name === "GET /contacts")
          return new Response("{}", { status: 503 });
        if (name !== `POST /contacts/${call}`) return null;
        isLate = true;
        server.contacts =
          after === "gone"
            ? [reed]
            : [{ ...harbour, status: before, ...after }, reed];
        return Response.json(
          { error: { code: "REFUSED", message: code } },
          { status: STATUS_OF[code] ?? 409 },
        );
      };
      const app = await openApp({
        view: ADMIN,
        address: guestAddress(HARBOUR),
      });
      if (app.has(action)) await app.press(action);
      else await app.choose(action);
      if (action === "Block it" || action === "Make a new key")
        await app.confirm(action);
      expect(app.text()).toContain(words);
      expect(app.text()).not.toContain(code);
    },
  );

  test("[control:people-result-guest-stopped-first] a stop that comes after the guest left is no failure", async () => {
    const server = startServer();
    server.answer = (name) => {
      if (name !== guestCall) return null;
      server.contacts = [
        {
          ...harbour,
          status: "revoked",
          leftAt: "2026-12-26T21:05:00.000Z",
        },
        reed,
      ];
      return Response.json(
        { error: { code: "CONFLICT", message: "already_revoked" } },
        { status: 409 },
      );
    };
    const app = await openApp({ view: ADMIN, address: guestAddress(HARBOUR) });
    await app.press(STOP);
    await app.confirm(STOP);
    expect(app.text()).toContain("Harbour orders has no access any more.");
    expect(app.text()).not.toContain("already_revoked");
  });

  test("[control:people-result-guest-second-read] after a lost answer the buttons stay closed until Nech looked at the guest again", async () => {
    const late = waitForAnswer();
    const server = startServer();
    let hasStopped = false;
    server.answer = (name) => {
      if (name === "GET /contacts" && hasStopped) return late.promise;
      if (name !== guestCall) return null;
      hasStopped = true;
      return new Response("{}", { status: 503 });
    };
    const app = await openApp({ view: ADMIN, address: guestAddress(HARBOUR) });
    await app.press(STOP);
    await app.confirm(STOP);
    expect(app.isOff(STOP)).toBe(true);
    await late.end(app, Response.json({ contacts: [harbour, reed] }));
    expect(app.isOff(STOP)).toBe(false);
    expect(app.textOf("guest-pane")).toContain("The result is unknown.");
  });

  test("[control:people-result-guest-dismiss] the reason goes away when the person has read it", async () => {
    const server = startServer();
    server.answer = (name) =>
      name === guestCall ? refuse("You cannot stop this guest.") : null;
    const app = await openApp({ view: ADMIN, address: guestAddress(HARBOUR) });
    await app.press(STOP);
    await app.confirm(STOP);
    expect(app.textOf("guest-pane")).toContain("You cannot stop this guest.");
    await app.press("Dismiss");
    await app.show(null);
    await app.show({ view: ADMIN, address: guestAddress(HARBOUR) });
    expect(app.textOf("guest-pane")).not.toContain("You cannot stop");
  });

  test("[control:people-result-guest-each] an action on a second guest does not take away the reason of the first one, and a new try does", async () => {
    const server = startServer();
    server.contacts = [harbour, reed].map((one) => ({
      ...one,
      status: "pending_approval" as const,
    }));
    server.answer = (name) =>
      name === "POST /contacts/approve" ? refuse("Not now.") : null;
    const toasts = spyOnToasts();
    const app = await openApp({ view: ADMIN, address: guestAddress(HARBOUR) });
    await app.press("Let it in");
    expect(app.text()).toContain("Not now.");
    expect(toasts.texts()).toEqual([]);
    await app.show({ view: ADMIN, address: guestAddress(REED) });
    expect(app.text()).not.toContain("Not now.");
    server.answer = () => null;
    await app.press("Let it in");
    await app.show({ view: ADMIN, address: guestAddress(HARBOUR) });
    expect(app.text()).toContain("Not now.");
    const late = waitForAnswer();
    server.answer = (name) =>
      name === "POST /contacts/approve" ? late.promise : null;
    await app.press("Let it in");
    expect(app.text()).not.toContain("Not now.");
    await late.end(app, new Response("{}", { status: 503 }));
    expect(app.text()).toContain("The result is unknown.");
  });

  test("[control:people-result-new-key] a new key that comes after the person left the page is not lost in silence", async () => {
    const late = waitForAnswer();
    const server = startServer();
    server.answer = (name) =>
      name === "POST /contacts/rotate-credential" ? late.promise : null;
    const toasts = spyOnToasts();
    const app = await openApp({ view: ADMIN, address: guestAddress(HARBOUR) });
    await app.choose("Make a new key");
    await app.confirm("Make a new key");
    await app.show(null);
    await late.end(
      app,
      Response.json({ credential: { token: "nech_ext_1", expiresAt: null } }),
    );
    expect(toasts.texts()).toEqual([
      "Not done yet. Nech made a new key, but nobody saw it. The old key does not work any more. Make a new key again. (Make a new key for Harbour orders)",
    ]);
    expect(app.text()).not.toContain("nech_ext_1");
  });
});

describe("a result about an invite link", () => {
  const STOP_OFFICE = "Stop link to #office, made 20 Dec 2026, 09:00 UTC";
  const STOP_SALES = "Stop link to #sales, made 20 Dec 2026, 09:00 UTC";
  const LINKS = { view: ADMIN, address: "?panel=links" };

  test("[control:people-result-link] each link that did not stop keeps its own reason, in the pane and in a notice", async () => {
    const server = startServer();
    server.links = [link(70, OFFICE), link(71, SALES)];
    server.answer = (name) =>
      name === "DELETE /invitations" ? refuse("Not yours.") : null;
    const toasts = spyOnToasts();
    const app = await openApp(LINKS);
    await app.press(STOP_OFFICE);
    await app.confirm("Stop link");
    expect(app.textOf("links-pane")).toContain(`Not yours. (${STOP_OFFICE})`);
    expect(toasts.texts()).toEqual([]);

    const late = waitForAnswer();
    server.answer = (name) =>
      name === "DELETE /invitations" ? late.promise : null;
    await app.press(STOP_SALES);
    await app.confirm("Stop link");
    await app.show(null);
    await late.end(app, new Response("{}", { status: 503 }));
    expect(toasts.texts()).toEqual([
      `The result is unknown. Open it, and try again. (${STOP_SALES})`,
    ]);
    expect(toasts.open()).toBe("/w/northwind/agents?panel=links");
    await app.show(LINKS);
    for (const [reason, name] of [
      ["Not yours.", STOP_OFFICE],
      ["The result is unknown.", STOP_SALES],
    ])
      expect(app.textOf("links-pane")).toMatch(
        new RegExp(`${reason}[^(]*\\(${name}\\)`),
      );
    await app.press(`Dismiss, ${STOP_OFFICE}`);
    expect(app.textOf("links-pane")).not.toContain("Not yours.");
    expect(app.textOf("links-pane")).toContain("The result is unknown.");
  });

  test("[control:people-links-no-right] a person who manages no guests reads who can see the links, also when the right goes away on the open pane", async () => {
    const server = startServer();
    server.links = [link(70, OFFICE)];
    const app = await openApp(LINKS);
    expect(app.has(STOP_OFFICE)).toBe(true);
    for (const view of [MEMBER, ADMIN, MEMBER]) {
      await app.show({ ...LINKS, view });
      const pane = app.textOf("links-pane");
      expect(pane).not.toContain("Loading");
      if (view === MEMBER)
        expect(pane).toBe(
          "Only a person who manages a channel can see invite links.",
        );
      else expect(app.has(STOP_OFFICE)).toBe(true);
    }
  });
});

describe("a guest while Nech reads the guests", () => {
  const MANAGER_SEES_MORE = "The person who manages its channel sees more.";

  test("[control:people-guest-not-read] a manager reads that Nech reads the guest or could not read it, and can try again", async () => {
    const late = waitForAnswer();
    const server = startServer();
    let isDown = true;
    server.answer = (name) => {
      if (name !== "GET /contacts") return null;
      return isDown ? late.promise : null;
    };
    isHeld = true;
    const app = await openApp({ view: ADMIN, address: guestAddress(HARBOUR) });
    expect(app.textOf("guest-pane")).toBe("Loading the guest");
    await late.end(app, new Response("{}", { status: 503 }));
    expect(app.textOf("guest-pane")).toContain(
      "Nech could not read this guest.",
    );
    expect(app.text()).not.toContain(MANAGER_SEES_MORE);
    isDown = false;
    await app.press("Try again");
    expect(app.textOf("guest-pane")).toContain("says harbour.example");
    expect(app.has(STOP)).toBe(true);
  });

  test("[control:people-guest-other-manager] a guest of a different channel still says that its manager sees more", async () => {
    const server = startServer();
    server.contacts = [harbour];
    const app = await openApp({
      view: OWNER_OF_OFFICE,
      address: guestAddress(REED),
    });
    expect(app.textOf("guest-pane")).toBe(MANAGER_SEES_MORE);
  });
});

describe("a smaller role on the open page", () => {
  const REED_PANE = guestAddress(REED);
  const readsOf = (server: ReturnType<typeof startServer>) =>
    server.calls.filter((call) => call === "GET /contacts").length;

  test("[control:people-guest-smaller-role] the company, the rights and the end of a guest of a different channel go away at once, also when the new read fails", async () => {
    const server = startServer();
    server.links = [link(70, OFFICE), link(71, SALES)];
    const app = await openApp({ view: ADMIN, address: REED_PANE });
    for (const fact of ["reed.example", "2 open links"])
      expect(app.text()).toContain(fact);
    await app.show({ view: { ...ADMIN }, address: REED_PANE });
    expect(readsOf(server)).toBe(1);

    const newest = waitForAnswer();
    server.answer = (name) =>
      name === "GET /contacts" ? newest.promise : null;
    isHeld = true;
    await app.show({ view: OWNER_OF_OFFICE, address: REED_PANE });
    for (const fact of [
      "reed.example",
      "harbour.example",
      "until 28 Dec",
      "2 open links",
    ])
      expect(app.text()).not.toContain(fact);
    expect(app.text()).toContain("1 open link");
    expect(readsOf(server)).toBe(2);
    await newest.end(app, new Response("{}", { status: 503 }));
    expect(app.text()).not.toContain("reed.example");
    expect(app.textOf("guest-pane")).toContain(
      "Nech could not read this guest.",
    );
  });

  test("[control:people-guest-old-read] a read from before the change of the role brings nothing back when it ends later", async () => {
    const [old, newest] = [waitForAnswer(), waitForAnswer()];
    const server = startServer();
    server.answer = (name) =>
      name !== "GET /contacts"
        ? null
        : readsOf(server) === 1
          ? old.promise
          : newest.promise;
    isHeld = true;
    const app = await openApp({ view: ADMIN, address: REED_PANE });
    await app.show({ view: OWNER_OF_OFFICE, address: REED_PANE });
    await old.end(app, Response.json({ contacts: [harbour, reed] }));
    expect(app.text()).not.toContain("harbour.example");
    await newest.end(
      app,
      Response.json({ contacts: [{ ...harbour, domain: "new.example" }] }),
    );
    expect(app.text()).toContain("new.example");
    expect(app.text()).not.toContain("harbour.example");
  });
});

describe("a result about the access of an own AI", () => {
  const CLAUDE_PANE = { view: ADMIN, address: guestAddress(CLAUDE) };
  const endCall = `DELETE /connections/${connection.connectionId}`;

  test("[control:people-result-stop-back] a stop that failed after the person went back stays in a notice, and its pane has the reason", async () => {
    const late = waitForAnswer();
    const server = startServer();
    server.answer = (name) => (name === endCall ? late.promise : null);
    const toasts = spyOnToasts();
    const app = await openApp(CLAUDE_PANE);
    await app.press(STOP);
    await app.confirm("Stop access");
    await app.show(null);
    await late.end(app, new Response("{}", { status: 403 }));
    const reason =
      "Nech did not stop all of it. Claude can still read and write here through Claude.";
    expect(toasts.texts()).toEqual([
      `Not done yet. ${reason} (Stop the access of Claude)`,
    ]);
    expect(toasts.open()).toBe(`/w/northwind/agents?participantId=${CLAUDE}`);
    await app.show(CLAUDE_PANE);
    expect(app.textOf("participant-pane")).toContain(reason);
    await app.press("Dismiss");
    expect(app.text()).not.toContain(reason);
  });

  test.each(["with the question", "with the answer"])(
    "[control:people-result-stop-new-person] the text about a new person stays when the pane changes to the pane of an AI of somebody else, until the person closes it, %s",
    async (moment) => {
      const server = startServer();
      const giveToOscar = () => {
        server.claude = claudeOf(OSCAR, "Oscar Lind");
        server.connections = [];
      };
      const toasts = spyOnToasts();
      const app = await openApp({
        view: OWNER_OF_OFFICE,
        address: guestAddress(CLAUDE),
      });
      if (moment === "with the question") giveToOscar();
      await app.press(STOP);
      server.answer = (name) => {
        if (name !== endCall) return null;
        giveToOscar();
        return new Response("{}", { status: 403 });
      };
      if (moment === "with the answer") await app.confirm("Stop access");
      expect(app.text()).toContain("Claude, Oscar Lind");
      expect(app.has("Stop access")).toBe(false);
      const reason =
        "Nech does not know if the access through Claude ended. Claude can have a new person now.";
      expect(app.textOf("participant-pane")).toContain(reason);
      expect(toasts.texts()).toEqual([]);
      await app.press("Dismiss");
      expect(app.text()).not.toContain(reason);
    },
  );
});
