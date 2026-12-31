import ContactsPage from "../src/app/w/[workspaceSlug]/contacts/page";
import { NextRequest } from "next/server";
import * as authServer from "../src/lib/supabase-server";
import * as api from "../src/lib/api-client";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import * as contactsRoute from "../src/app/api/workspaces/[workspaceSlug]/contacts/route";
import * as approveRoute from "../src/app/api/workspaces/[workspaceSlug]/contacts/approve/route";
import * as blockRoute from "../src/app/api/workspaces/[workspaceSlug]/contacts/block/route";
import * as unblockRoute from "../src/app/api/workspaces/[workspaceSlug]/contacts/unblock/route";
import * as rotateRoute from "../src/app/api/workspaces/[workspaceSlug]/contacts/rotate-credential/route";
import * as verifyRoute from "../src/app/api/workspaces/[workspaceSlug]/contacts/verify-domain/route";
import * as invitationsRoute from "../src/app/api/workspaces/[workspaceSlug]/invitations/route";
import * as limitsRoute from "../src/app/api/workspaces/[workspaceSlug]/connect-limits/route";
import {
  createWorkspaceWriteState,
  sendWorkspaceWrite,
} from "../src/components/workspace-chrome";
import { CONTACT_SCOPES } from "@nech/domain";
import * as shell from "../src/lib/workspace-shell";
import { listPeopleShortcuts } from "../src/lib/navigation-model";
import {
  canOpenContactsView,
  contactActionsFor,
  CONTACT_SCOPE_OPTIONS,
  parseContacts,
  type ContactRow,
} from "../src/lib/contacts-model";
import {
  buildShareInput,
  createShareForm,
} from "../src/components/contacts/share-model";
import { GuestPane } from "../src/components/people/guest-pane";
import { listGuestActions } from "../src/components/people/guest-words";
import { groupGuests, type GuestRow } from "../src/lib/guest-rows";
import { expect, test, spyOn } from "bun:test";
import { createElement } from "react";
import {
  planRefresh,
  createRefreshConsumer,
} from "../src/lib/realtime-refresh";
import { sanitizeReturnUrl } from "../src/lib/return-url";
import { renderPage } from "./render-page";

function findGuestsHref(view: shell.WorkspaceShellView) {
  return listPeopleShortcuts({ view, hasOwnedAgents: false }).find(
    ({ name }) => name === "Guests",
  )?.href;
}
const GUESTS_HREF = "/w/acme-team/agents?show=guests";

const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const conversationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const participantId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const workspaceSlug = "acme-team";
const context = { params: Promise.resolve({ workspaceSlug }) };

test("[control:b18-refresh-intents] refresh both lists only on membership, conversation and resync events", () => {
  const ids = { workspaceId, conversationId, participantId };
  const expected = ["contacts", "invitations"] as const;
  const refreshed: string[][] = [];
  const consumer = createRefreshConsumer(() => ({
    context: {},
    intents: expected,
    handler: (set) => refreshed.push([...set]),
  }));
  for (const event of [
    { ...ids, type: "membership.changed" },
    { ...ids, type: "conversation.updated" },
    { type: "resync", reason: "gap" },
    { ...ids, type: "ready" },
    { type: "shutdown", reason: "end" },
    { type: "revoked", reason: "end" },
    { ...ids, type: "message.created", messageId: "a", sequence: "1" },
    { ...ids, type: "message.updated", messageId: "a" },
    { ...ids, type: "message.deleted", messageId: "a" },
    { ...ids, type: "read_cursor.updated" },
    { ...ids, type: "channel.updated" },
    { ...ids, type: "request.updated", requestId: "r" },
    { ...ids, type: "artefact.updated", artefactId: "a" },
    { ...ids, type: "handoff.updated", handoffId: "h" },
    { ...ids, type: "knowledge_request.updated", knowledgeRequestId: "k" },
    { ...ids, type: "memory.updated", scope: "workspace", memoryId: "m" },
  ] as const) {
    expect(
      planRefresh(event, {}).filter(
        (i) => i === "contacts" || i === "invitations",
      ),
    ).toEqual(
      ["membership.changed", "conversation.updated", "resync"].includes(
        event.type,
      )
        ? [...expected]
        : [],
    );
    consumer.onEvent(event);
    consumer.flush();
  }
  expect(refreshed).toEqual([[...expected], [...expected], [...expected]]);
});

const team = {
  workspaceSlug,
  workspaceId,
  workspaceName: "Acme",
  participantId,
  role: "member",
} as const;
const channel = {
  groupPath: null,
  conversationId,
  slug: "research",
  name: "Research",
  purpose: "",
  kind: "private_channel",
  viewerRole: "member",
  instructionVersion: 0,
  archivedAt: null,
  lastSequence: "0",
  lastReadSequence: "0",
  unreadCount: 0,
  unreadMentionCount: 0,
} as const;
const member: shell.WorkspaceShellView = {
  workspace: { id: workspaceId, slug: workspaceSlug, name: "Acme" },
  viewer: {
    participantId,
    handle: "alex",
    kind: "human",
    role: "member",
    displayName: "Alex",
    canManageWorkspace: false,
    canCreateChannel: true,
    canCreateDm: true,
    canSend: true,
    profileRevision: 0,
    capabilities: [],
    knowledgeDomains: [],
    description: null,
  },
  memberships: [team],
  channels: [channel],
  activeChannel: null,
  activeConversation: null,
  directMessages: [],
  participants: [],
  discoverableChannels: [],
  messages: [],
  nextBeforeSequence: null,
};
const contact: ContactRow = {
  conversationId,
  createdAt: "2026-12-14T12:00:00Z",
  displayName: "Bot",
  domain: "bot.example",
  domainStatus: "unverified",
  handle: "bot",
  historyMode: "none",
  pinnedThreadRootId: null,
  hardExpiresAt: null,
  id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  participantId,
  scopes: ["messages:read"],
  status: "pending_approval",
};

test("[control:b18-contacts-gating] workspace navigation and actions require positive evidence of channel management", async () => {
  const owned = { ...channel, viewerRole: "owner" } as const;
  const owner: shell.WorkspaceShellView = { ...member, channels: [owned] };
  const otherOwner: shell.WorkspaceShellView = {
    ...member,
    channels: [{ ...owned, conversationId: "other" }],
  };
  const admin: shell.WorkspaceShellView = {
    ...member,
    viewer: { ...member.viewer, role: "admin", canManageWorkspace: true },
    channels: [{ ...channel, kind: "public_channel" }],
  };
  for (const view of [admin, owner, otherOwner]) {
    expect(canOpenContactsView(view)).toBe(true);
    expect(findGuestsHref(view)).toBe(GUESTS_HREF);
  }
  for (const view of [
    member,
    { ...member, channels: [{ ...owned, archivedAt: contact.createdAt }] },
  ]) {
    expect(canOpenContactsView(view)).toBe(false);
    expect(findGuestsHref(view)).toBeUndefined();
  }
  const actions = (view: shell.WorkspaceShellView, row: ContactRow) =>
    [...contactActionsFor(view, row)].sort();
  for (const [status, manager, administrator] of [
    [
      "pending_approval",
      ["approve", "revoke", "rotate", "verifyDomain"],
      ["approve", "revoke", "rotate", "verifyDomain"],
    ],
    [
      "active",
      ["revoke", "rotate", "verifyDomain"],
      ["block", "revoke", "rotate", "verifyDomain"],
    ],
    [
      "blocked",
      ["revoke", "rotate", "verifyDomain"],
      ["revoke", "rotate", "unblock", "verifyDomain"],
    ],
    ["revoked", [], []],
  ] as const) {
    const row = { ...contact, status };
    expect(actions(owner, row)).toEqual([...manager]);
    expect(actions(otherOwner, row)).toEqual([]);
    expect(actions(admin, row)).toEqual([...administrator]);
  }
  const unjoined = { ...admin, channels: [] };
  const publicView = {
    ...unjoined,
    discoverableChannels: [{ ...channel, isMember: false, canJoin: true }],
  };
  expect(actions(publicView, contact)).toEqual([
    "approve",
    "revoke",
    "rotate",
    "verifyDomain",
  ]);
  expect(actions(unjoined, contact)).toEqual(["revoke", "verifyDomain"]);
  expect(actions(unjoined, { ...contact, status: "active" })).toEqual([
    "block",
    "revoke",
    "verifyDomain",
  ]);
  expect(actions(admin, { ...contact, conversationId: null })).toEqual([
    "revoke",
    "verifyDomain",
  ]);
  expect(actions(owner, { ...contact, conversationId: null })).toEqual([]);
  expect(actions(owner, { ...contact, domain: null })).toEqual([
    "approve",
    "revoke",
    "rotate",
  ]);
  expect(sanitizeReturnUrl("/w/acme-team/contacts")).toBe(GUESTS_HREF);
  await expect(ContactsPage(context)).rejects.toMatchObject({
    digest: expect.stringContaining(`;${GUESTS_HREF};`),
  });
});

const NOW = Date.parse("2026-12-26T09:00:00.000Z");
const groupOf = (
  view: shell.WorkspaceShellView,
  row: ContactRow,
  nowMs: number,
) => groupGuests({ view, contacts: [row], directory: [], nowMs });

function guestOf(view: shell.WorkspaceShellView, row: ContactRow): GuestRow {
  const { waiting, inside, stopped } = groupOf(view, row, NOW);
  const [guest] = [...waiting, ...inside, ...stopped];
  if (guest === undefined) throw new Error("the guest has no row");
  return guest;
}

test("a guest leaves the group Guests at the moment when its access ends", () => {
  const end = "2026-12-26T09:00:05.000Z";
  const row: ContactRow = { ...contact, status: "active", hardExpiresAt: end };
  const names = (nowMs: number) => {
    const { inside, stopped } = groupOf(
      { ...member, channels: [{ ...channel, viewerRole: "owner" }] },
      row,
      nowMs,
    );
    return {
      inside: inside.map(({ name }) => name),
      stopped: stopped.map(({ name, state }) => `${name}, ${state}`),
    };
  };
  expect(names(Date.parse(end) - 1)).toEqual({ inside: ["Bot"], stopped: [] });
  expect(names(Date.parse(end))).toEqual({
    inside: [],
    stopped: ["Bot, ended"],
  });
});

test("[control:guest-token-page] the page offers a new token as the API permits it, and else says who can replace the token", () => {
  const owner: shell.WorkspaceShellView = {
    ...member,
    channels: [{ ...channel, viewerRole: "owner" }],
  };
  const admin: shell.WorkspaceShellView = {
    ...member,
    viewer: { ...member.viewer, role: "admin", canManageWorkspace: true },
    channels: [{ ...channel, kind: "public_channel" }],
  };
  const adminOutside: shell.WorkspaceShellView = { ...admin, channels: [] };
  const active: ContactRow = { ...contact, status: "active" };
  const refused: ContactRow = { ...active, canReplaceCredential: false };
  const sentence =
    "This guest is also in a channel that you do not manage. Only a person who manages each of its channels can make a new key.";
  for (const [view, row, actions, showsSentence] of [
    [owner, refused, ["revoke", "verifyDomain"], true],
    [admin, refused, ["block", "revoke", "verifyDomain"], true],
    [adminOutside, refused, ["block", "revoke", "verifyDomain"], false],
    [owner, { ...refused, status: "revoked" }, [], false],
    [
      owner,
      { ...active, canReplaceCredential: true },
      ["revoke", "rotate", "verifyDomain"],
      false,
    ],
    [owner, active, ["revoke", "rotate", "verifyDomain"], false],
  ] as const) {
    const guest = guestOf(view, row);
    expect([...listGuestActions(view, guest)].sort()).toEqual([...actions]);
    const html = renderPage(
      createElement(GuestPane, {
        view,
        guest,
        headingRef: null,
        nowMs: NOW,
        hrefOf: () => "?open",
        onOpen: () => {},
        onClose: () => {},
        onNews: () => {},
        onChanged: async () => {},
        isBusy: false,
        error: null,
        onErrorClosed: () => {},
        onAct: async () => {},
      }),
    );
    expect(html.includes(sentence)).toBe(showsSentence);
    expect(html.includes('aria-label="More actions"')).toBe(
      actions.some((action) => action === "rotate" || action === "block"),
    );
    expect(html.includes("Stop its access")).toBe(row.status !== "revoked");
  }
});

test("[control:guest-token-page-parser] the page reads a contact with the field, and one without it from the API of the last release", () => {
  const withField = { ...contact, canReplaceCredential: false };
  expect(parseContacts({ contacts: [withField, contact] })).toEqual({
    contacts: [withField, contact],
  });
  expect(
    parseContacts({ contacts: [{ ...contact, canReplaceCredential: "no" }] }),
  ).toBeUndefined();
});

test("[control:b18-invite-dialog-model] fix the channel and send each contact scope that the domain knows", () => {
  expect(CONTACT_SCOPE_OPTIONS).toEqual(CONTACT_SCOPES);
  const input = buildShareInput({
    ...createShareForm({ conversationId }),
    mode: "channel_new",
    extraScopes: CONTACT_SCOPES,
  });
  expect(input?.conversationId).toBe(conversationId);
  expect(input?.scopes).toEqual(CONTACT_SCOPES);
});

test("[control:b18-workspace-write-delete] send only defined query parameters, preserve the first error and never mint a key", async () => {
  const original = globalThis.fetch;
  const calls: unknown[] = [];
  const errors: string[] = [];
  const tracker = createWorkspaceWriteState();
  const failure = {
    code: "FORBIDDEN",
    message: "Manager access required",
  } as const;
  try {
    globalThis.fetch = Object.assign(
      async (path: Parameters<typeof fetch>[0], init?: RequestInit) => {
        calls.push([String(path), init]);
        return calls.length === 1
          ? Response.json({ error: failure }, { status: 403 })
          : Response.json({ status: "revoked" });
      },
      { preconnect: original.preconnect },
    );
    const remove = (reason?: string) =>
      sendWorkspaceWrite(
        tracker,
        (message) => errors.push(message),
        "/contacts",
        { contactId: contact.id, reason },
        (raw) => raw,
        "delete",
      );
    expect(await remove()).toEqual({ ok: false, status: 403, failure });
    expect(errors).toEqual([failure.message]);
    expect(await remove("A & B")).toEqual({
      ok: true,
      data: { status: "revoked" },
    });
    expect(calls).toEqual([
      ["/contacts?contactId=" + contact.id, { method: "DELETE" }],
      [
        "/contacts?contactId=" + contact.id + "&reason=A+%26+B",
        { method: "DELETE" },
      ],
    ]);
    expect(tracker.current()).toBeNull();
  } finally {
    globalThis.fetch = original;
  }
});

test("delete workspace writes keep query parameters when URLSearchParams.prototype.size is absent", async () => {
  const originalFetch = globalThis.fetch;
  const sizeDescriptor = Object.getOwnPropertyDescriptor(
    URLSearchParams.prototype,
    "size",
  );
  const calls: unknown[] = [];
  const tracker = createWorkspaceWriteState();
  try {
    Reflect.deleteProperty(URLSearchParams.prototype, "size");
    globalThis.fetch = Object.assign(
      async (path: Parameters<typeof fetch>[0], init?: RequestInit) => {
        calls.push([String(path), init]);
        return Response.json({ status: "revoked" });
      },
      { preconnect: originalFetch.preconnect },
    );
    await sendWorkspaceWrite(
      tracker,
      () => {},
      "/contacts",
      { contactId: contact.id, reason: undefined },
      (raw) => raw,
      "delete",
    );
    await sendWorkspaceWrite(
      tracker,
      () => {},
      "/contacts",
      { contactId: undefined },
      (raw) => raw,
      "delete",
    );
    expect(calls).toEqual([
      ["/contacts?contactId=" + contact.id, { method: "DELETE" }],
      ["/contacts", { method: "DELETE" }],
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    if (sizeDescriptor) {
      Object.defineProperty(URLSearchParams.prototype, "size", sizeDescriptor);
    }
  }
});

test("[control:b18-contacts-bff] relay the twelve workspace operations, restrict admin writes and keep secrets private", async () => {
  const origin = getCanonicalWebOrigin();
  const auth = spyOn(authServer, "getAccessToken").mockResolvedValue({
    authenticated: true,
    accessToken: "local",
    userId: participantId,
    email: "alex@example.test",
  });
  const discovery = spyOn(api, "listWorkspaces");
  const original = globalThis.fetch;
  const calls: unknown[] = [];
  const target = { contactId: contact.id };
  const managed = { ...contact, canReplaceCredential: false };
  const invitation = {
    id: contact.id,
    conversationId,
    createdAt: contact.createdAt,
    expiresAt: "2026-12-17T12:00:00Z",
    hardExpiresAt: null,
    status: "live",
    accessMode: "api",
    requireApproval: true,
    scopes: ["messages:read"],
    historyMode: "none",
    pinnedThreadRootId: null,
    createdByParticipantId: participantId,
    authorizedByParticipantId: participantId,
  };
  const limits = {
    contacts: 1,
    pendingInvitations: 1,
    maxContacts: 4,
    maxPendingInvitations: 2,
    ceilingContacts: 10,
    ceilingPendingInvitations: 10,
  };
  const operations: readonly (readonly [
    typeof contactsRoute.GET,
    string,
    string,
    object | undefined,
    object,
    boolean,
    boolean,
  ])[] = [
    [
      contactsRoute.GET,
      "GET",
      "contacts",
      undefined,
      { contacts: [managed] },
      false,
      false,
    ],
    [
      approveRoute.POST,
      "POST",
      "contacts/approve",
      target,
      { contact: managed },
      false,
      false,
    ],
    [
      blockRoute.POST,
      "POST",
      "contacts/block",
      { ...target, reason: "pause" },
      { contact: managed },
      true,
      false,
    ],
    [
      unblockRoute.POST,
      "POST",
      "contacts/unblock",
      target,
      { contact: managed },
      true,
      false,
    ],
    [
      contactsRoute.DELETE,
      "DELETE",
      "contacts?contactId=" + contact.id + "&reason=A+%26+B",
      undefined,
      { contact: managed },
      false,
      false,
    ],
    [
      rotateRoute.POST,
      "POST",
      "contacts/rotate-credential",
      target,
      { credential: { expiresAt: null, token: "once" } },
      false,
      true,
    ],
    [
      verifyRoute.POST,
      "POST",
      "contacts/verify-domain",
      target,
      { domainStatus: "verified" },
      false,
      false,
    ],
    [
      invitationsRoute.GET,
      "GET",
      "invitations?conversationId=" + conversationId,
      undefined,
      { invitations: [invitation] },
      false,
      false,
    ],
    [
      invitationsRoute.POST,
      "POST",
      "invitations",
      { conversationId },
      { invitation, token: "once", url: "https://app.example/connect/once" },
      false,
      true,
    ],
    [
      invitationsRoute.DELETE,
      "DELETE",
      "invitations?invitationId=" + invitation.id,
      undefined,
      { status: "revoked" },
      false,
      false,
    ],
    [limitsRoute.GET, "GET", "connect-limits", undefined, limits, true, false],
    [
      limitsRoute.PATCH,
      "PATCH",
      "connect-limits",
      { maxContacts: 4 },
      limits,
      true,
      false,
    ],
  ];
  try {
    for (const [
      handler,
      method,
      path,
      body,
      answer,
      adminOnly,
      secret,
    ] of operations) {
      const status = method === "POST" && path === "invitations" ? 201 : 200;
      globalThis.fetch = Object.assign(
        async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          const url = new URL(String(input));
          const headers = new Headers(init?.headers);
          calls.push([
            url.pathname + url.search,
            init?.method,
            init?.body,
            headers.get("authorization"),
            headers.get("x-nech-workspace-id"),
          ]);
          return Response.json(answer, { status });
        },
        { preconnect: original.preconnect },
      );
      const request = (from: string) =>
        new NextRequest(
          origin + "/api/workspaces/" + workspaceSlug + "/" + path,
          {
            method,
            headers: { origin: from },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          },
        );
      calls.length = 0;
      auth.mockClear();
      if (method !== "GET") {
        const rejected = await handler(
          request("https://other.example"),
          context,
        );
        expect(rejected.status).toBe(403);
        expect(auth.mock.calls).toHaveLength(0);
        if (secret)
          expect(rejected.headers.get("referrer-policy")).toBe("no-referrer");
      }
      discovery.mockResolvedValue({
        ok: true,
        status: 200,
        data: { workspaces: [team] },
      });
      if (adminOnly) {
        expect((await handler(request(origin), context)).status).toBe(403);
        expect(calls).toEqual([]);
        discovery.mockResolvedValue({
          ok: true,
          status: 200,
          data: { workspaces: [{ ...team, role: "admin" }] },
        });
      }
      const response = await handler(request(origin), context);
      expect(calls).toEqual([
        [
          "/v1/" + path,
          method,
          JSON.stringify(body),
          "Bearer local",
          workspaceId,
        ],
      ]);
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual(answer);
      if (secret)
        expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    }
  } finally {
    auth.mockRestore();
    discovery.mockRestore();
    globalThis.fetch = original;
  }
});
