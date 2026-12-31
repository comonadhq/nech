import { describe, expect, test } from "bun:test";
import type { GetConnectLimitsResponseDto } from "@nech/contracts";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createElement } from "react";
import { GuestLimitsCard } from "../src/components/governance/guest-limits-card";
import {
  describeLimitsSave,
  readChangedLimits,
  showLimits,
} from "../src/components/governance/use-guest-limits";
import { GuestPane } from "../src/components/people/guest-pane";
import { describeGuestNote } from "../src/components/people/people-row-parts";
import {
  askBefore,
  describeReading,
  describeRights,
  listGuestActions,
} from "../src/components/people/guest-words";
import { LinksPane } from "../src/components/people/links-pane";
import {
  describeLink,
  describeLinkTimes,
  groupLinks,
} from "../src/components/people/links-words";
import type {
  GuestPaneProps,
  LinksPaneProps,
} from "../src/components/people/pane-props";
import {
  WorkspaceChromeProvider,
  type WorkspaceChromeValue,
} from "../src/components/workspace-chrome";
import { forgetGuestFacts } from "../src/components/people/use-guests";
import type { ContactRow, InvitationRow } from "../src/lib/contacts-model";
import { groupGuests, type GuestRow } from "../src/lib/guest-rows";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";
import { renderPage } from "./render-page";

const NOW = Date.parse("2026-12-26T09:00:00.000Z");
const LATER = "2026-12-28T17:55:00.000Z";
const EARLIER = "2026-12-25T17:55:00.000Z";
const id = (part: number) =>
  `30000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const [ALICE, GUEST, OFFICE, WAGES, ROOT] = [
  id(1),
  id(6),
  id(20),
  id(21),
  id(22),
];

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
  kind: "private_channel",
  viewerRole,
  instructionVersion: 1,
  archivedAt: null,
  unreadCount: 0,
  unreadMentionCount: 0,
  lastSequence: "0",
  lastReadSequence: "0",
});

const MEMBER: WorkspaceShellView = {
  workspace: { id: id(90), slug: "northwind", name: "Northwind Studio" },
  viewer: {
    participantId: ALICE,
    handle: "alice",
    displayName: "Alice Morgan",
    kind: "human",
    role: "member",
    description: null,
    capabilities: [],
    knowledgeDomains: [],
    profileRevision: 1,
    canSend: true,
    canCreateChannel: true,
    canCreateDm: true,
    canManageWorkspace: false,
  },
  channels: [],
  discoverableChannels: [],
  directMessages: [],
  participants: [],
  activeChannel: null,
  activeConversation: null,
  memberships: [],
  messages: [],
  nextBeforeSequence: null,
};
const MANAGER: WorkspaceShellView = {
  ...MEMBER,
  channels: [channel(OFFICE, "office", "owner")],
};
const ADMIN: WorkspaceShellView = {
  ...MEMBER,
  viewer: { ...MEMBER.viewer, role: "admin", canManageWorkspace: true },
};

const contact = (over: Partial<ContactRow> = {}): ContactRow => ({
  id: id(60),
  participantId: GUEST,
  conversationId: OFFICE,
  scopes: ["messages:read", "messages:send", "artefacts:write"],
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

function guestOf(
  view: WorkspaceShellView,
  over: Partial<ContactRow> = {},
): GuestRow {
  const { waiting, inside, stopped } = groupGuests({
    view,
    contacts: [contact(over)],
    directory: [],
    nowMs: NOW,
  });
  const [guest] = [...waiting, ...inside, ...stopped];
  if (guest === undefined) throw new Error("the guest has no row");
  return guest;
}

const PAGE = {
  headingRef: null,
  nowMs: NOW,
  hrefOf: () => "/w/northwind/agents",
  onOpen: () => {},
  onClose: () => {},
  onNews: () => {},
  onChanged: async () => {},
  onErrorClosed: () => {},
  isBusy: false,
} as const;

const showGuest = (
  view: WorkspaceShellView,
  guest: GuestRow,
  over: Partial<GuestPaneProps> = {},
) =>
  renderPage(
    createElement(GuestPane, {
      ...PAGE,
      view,
      guest,
      error: null,
      onAct: async () => {},
      ...over,
    }),
  );

const buttons = (html: string): readonly string[] =>
  [...html.matchAll(/<button[^>]*>(.*?)<\/button>/gs)].map(([, inside]) =>
    (inside ?? "").replaceAll(/<[^>]*>/g, ""),
  );

describe("the pane of a guest", () => {
  test("[control:people-guest-pane] a guest who waits shows its access, and the two answers stand in the foot", () => {
    const html = showGuest(
      MANAGER,
      guestOf(MANAGER, {
        status: "pending_approval",
        historyMode: "thread_only",
        pinnedThreadRootId: ROOT,
      }),
    );
    expect(html).toContain("Waits for you");
    expect(html).toContain('data-state-mark="need"');
    expect(html).toContain("one thread in #office");
    expect(html).toContain("read messages, send messages and send files");
    expect(html).toContain("28 Dec 2026, 17:55 UTC");
    expect(html).toContain("says harbour.example, not checked");
    expect(html).toContain(
      "It reads nothing before you let it in. Then it reads one thread, with its earlier messages.",
    );
    expect(html).toContain(`/w/northwind/channels/office?thread=${ROOT}`);
    const foot = html.slice(html.indexOf("side-pane-foot"));
    expect(buttons(foot)).toEqual(["Let it in", "Do not let it in"]);
    expect(buttons(html)).not.toContain("Stop its access");
  });

  test("[control:people-guest-pane-member] a person who does not manage the guest sees no company, no end and no action", () => {
    const guest: GuestRow = {
      ...guestOf(MANAGER),
      contact: null,
      address: null,
      place: null,
      endsAt: null,
      invitedByName: "Bob Chen",
    };
    const html = showGuest(MEMBER, guest);
    expect(html).toContain("invited by Bob Chen");
    expect(html).toContain("The person who manages its channel sees more.");
    for (const secret of ["harbour.example", "Access", "Open in chat"])
      expect(html).not.toContain(secret);
    expect(buttons(html)).toEqual(["Back", ""]);
  });

  test("[control:people-guest-pane-private] an admin who is not in a private channel gets no name, no way in and no main button", () => {
    const guest = guestOf(ADMIN, {
      conversationId: WAGES,
      status: "pending_approval",
    });
    const html = showGuest(ADMIN, guest);
    expect(html).toContain("a private channel");
    expect(html).toContain("Waits for its manager");
    expect(html).toContain(
      "It reads nothing before a person who manages its channel lets it in.",
    );
    expect(html).not.toContain("Open in chat");
    expect(html).not.toContain("side-pane-foot");
    expect(buttons(html)).toContain("Do not let it in");
    expect(buttons(html)).not.toContain("Let it in");
  });

  test("[control:people-guest-pane-ended] the pane keeps an ended guest, and a revoked one has no action", () => {
    const stopped = guestOf(MANAGER, { status: "revoked" });
    const html = showGuest(MANAGER, stopped, {
      error: "The result is unknown.",
    });
    expect(html).toContain("No access any more");
    expect(html).toContain("It has no access any more.");
    expect(html).toContain("The result is unknown.");
    expect(html).not.toContain("28 Dec 2026");
    expect([...listGuestActions(MANAGER, stopped)]).toEqual([]);

    const left = guestOf(MANAGER, {
      status: "revoked",
      leftAt: "2026-12-26T21:05:00.000Z",
    });
    const leftPane = showGuest(MANAGER, left);
    expect(leftPane).toContain("Left the chat");
    expect(leftPane).toContain("26 Dec 2026, 21:05 UTC");
    expect(leftPane).toContain(
      "Harbour orders left the chat and has no access. To let them in again, make a new link.",
    );
    expect(leftPane).not.toContain("any more");
    expect(describeGuestNote(left)).toBe("left the chat");
    expect(describeGuestNote(stopped)).toBe("no access any more");
    expect([...listGuestActions(MANAGER, left)]).toEqual([]);

    const over = guestOf(MANAGER, { hardExpiresAt: EARLIER });
    expect([...listGuestActions(MANAGER, over)]).toEqual([
      "revoke",
      "verifyDomain",
    ]);
    expect(showGuest(MANAGER, over)).toContain("25 Dec 2026, 17:55 UTC");
    expect(askBefore("revoke", over).text).toContain("does not count");
  });

  test("[control:people-guest-pane-busy] no button works while an action runs, and the error stands before the buttons", () => {
    const html = showGuest(MANAGER, guestOf(MANAGER), {
      isBusy: true,
      error: "Try again.",
    });
    for (const name of ["Check the address", "Stop its access"])
      expect(html).toMatch(
        new RegExp(`<button[^>]* disabled=""[^>]*>${name}<`),
      );
    expect(html.indexOf("Try again.")).toBeLessThan(
      html.indexOf("Stop its access"),
    );
  });

  test("[control:people-guest-pane-key] the page says who can make a new key", () => {
    const guest = guestOf(MANAGER, { canReplaceCredential: false });
    expect(showGuest(MANAGER, guest)).toContain(
      "Only a person who manages each of its channels can make a new key.",
    );
    expect(listGuestActions(MANAGER, guest).has("rotate")).toBe(false);
  });

  test("[control:people-guest-words] each history mode has its exact sentence, and rights are one sentence", () => {
    const read = (historyMode: ContactRow["historyMode"]) =>
      describeReading(
        { name: "Harbour orders", state: "in", mayLetIn: false, leftAt: null },
        { historyMode, status: "active" },
      );
    expect(read("none")).toBe(
      "It reads only the threads that start after it came in.",
    );
    expect(read("selected")).toBe(
      "It reads the selected threads, and each thread that starts after it came in.",
    );
    expect(read("authorised")).toBe(
      "It reads the full channel, with its earlier messages.",
    );
    expect(
      describeRights(["approvals:write", "requests:write", "messages:read"]),
    ).toBe("read messages, work on requests and ask for an approval");
  });
});

describe("the question before an action on a guest", () => {
  const ask = (
    action: Parameters<typeof askBefore>[0],
    over: Partial<ContactRow>,
  ) => askBefore(action, guestOf(ADMIN, over)).text;

  test("[control:people-guest-question-unblock] Unblock says when the access ends, and that a guest whose time is over stays out", () => {
    const unblock = (hardExpiresAt: string | null) =>
      ask("unblock", { status: "blocked", hardExpiresAt });
    expect(unblock(LATER)).toBe(
      "After this, it has its access again. The access ends 28 Dec 2026, 17:55 UTC.",
    );
    expect(unblock(null)).toBe(
      "After this, it has its access again, with no end date.",
    );
    expect(unblock(EARLIER)).toBe(
      "Its time is over. After this, it is not blocked any more, but it still cannot read or write here. To let it in again, make a new link.",
    );
  });

  test("[control:people-guest-question-key] a new key lets in no guest who is blocked or who still waits, and the question says so", () => {
    const makeKey = (status: ContactRow["status"]) => ask("rotate", { status });
    expect(makeKey("active")).toBe(
      "After this, the old key does not work. The guest is out until it gets the new key. Nech shows the new key one time.",
    );
    expect(makeKey("blocked")).toContain(
      "The guest stays blocked, also with the new key.",
    );
    expect(makeKey("pending_approval")).toContain(
      "The guest still waits, also with the new key.",
    );
  });

  test("[control:people-guest-question-result] each question says the result as something that comes after the press", () => {
    for (const [action, over, result] of [
      ["revoke", {}, "After this, it cannot read or write here."],
      ["revoke", {}, "The open questions from it and to it end."],
      ["revoke", { status: "pending_approval" }, "After this, it cannot come"],
      ["revoke", { status: "blocked" }, "After this, nobody can unblock it."],
      ["revoke", { hardExpiresAt: EARLIER }, "After this, it does not count"],
      ["block", {}, "After this, it reads and writes nothing until"],
      ["block", { hardExpiresAt: EARLIER }, "Its time is over already"],
    ] as const)
      expect(ask(action, over)).toContain(result);
  });

  test("[control:people-guest-blocked-over] a blocked guest whose time is over has no access, an end in the past and no new key", () => {
    const guest = guestOf(ADMIN, { status: "blocked", hardExpiresAt: EARLIER });
    const html = showGuest(ADMIN, guest);
    expect(html).toContain("No access any more");
    expect(html).toContain(">Ended<");
    expect(html).toContain(
      "Its time is over, so it has no access any more. It is also blocked.",
    );
    expect(listGuestActions(ADMIN, guest).has("rotate")).toBe(false);
    expect(listGuestActions(ADMIN, guest).has("unblock")).toBe(true);
  });
});

const link = (
  part: number,
  over: Partial<InvitationRow> = {},
): InvitationRow => ({
  id: id(part),
  conversationId: OFFICE,
  accessMode: "web_view",
  authorizedByParticipantId: ALICE,
  createdByParticipantId: ALICE,
  createdAt: `2026-12-2${part % 10}T09:00:00.000Z`,
  expiresAt: LATER,
  hardExpiresAt: null,
  historyMode: "none",
  pinnedThreadRootId: null,
  requireApproval: true,
  scopes: ["messages:read", "messages:send"],
  status: "live",
  ...over,
});

const showLinks = (over: Partial<LinksPaneProps> = {}) =>
  renderPage(
    createElement(LinksPane, {
      ...PAGE,
      view: MANAGER,
      mayManage: true,
      links: [],
      hasReadFailed: false,
      onRetry: () => {},
      onInvite: () => {},
      managed: new Set([OFFICE]),
      failures: [],
      onFailureClosed: () => {},
      onStop: async () => {},
      ...over,
    }),
  );

describe("the stored facts of the guests", () => {
  test("[control:people-guest-forget] a person who manages no guests any more has no guest in the memory of the browser, also when an old read ends later", async () => {
    const queryClient = new QueryClient();
    const keys = [
      ["workspace-contacts", "acme"],
      ["workspace-invitations", "acme"],
    ];
    const shown = keys.map((queryKey) => {
      queryClient.setQueryData(queryKey, ["Northwind Bot"]);
      const observer = new QueryObserver(queryClient, {
        queryKey,
        enabled: false,
      });
      observer.subscribe(() => undefined);
      return observer;
    });
    queryClient.setQueryData(["people", "acme"], ["Alice"]);
    const late = Promise.withResolvers<string[]>();
    const lateRead = queryClient
      .fetchQuery({ queryKey: keys[0] ?? [], queryFn: () => late.promise })
      .catch(() => null);
    expect(shown.map((part) => part.getCurrentResult().data)).toEqual([
      ["Northwind Bot"],
      ["Northwind Bot"],
    ]);

    await forgetGuestFacts(queryClient, "acme");
    late.resolve(["Northwind Bot"]);
    await lateRead;
    expect(keys.map((key) => queryClient.getQueryData(key))).toEqual([
      undefined,
      undefined,
    ]);
    expect(shown.map((part) => part.getCurrentResult().data)).toEqual([
      undefined,
      undefined,
    ]);
    expect(queryClient.getQueryData(["people", "acme"])).toEqual(["Alice"]);
    queryClient.clear();
  });
});

describe("the pane of the invite links", () => {
  test("[control:people-links] the newest open link stands first, and a link whose time is over is not open", () => {
    const { open, before } = groupLinks(
      [
        link(70),
        link(71, { status: "redeemed" }),
        link(72, { expiresAt: EARLIER }),
        link(73),
        link(74, { hardExpiresAt: EARLIER }),
        link(75, { status: "revoked" }),
        link(76, { status: "expired" }),
      ],
      NOW,
    );
    expect(open.map(({ link: { id: linkId } }) => linkId)).toEqual([
      id(73),
      id(70),
    ]);
    expect(before.map(({ state }) => state)).toEqual([
      "ended",
      "stopped",
      "ended",
      "ended",
      "used",
    ]);
  });

  test("[control:people-links-facts] a link says what it shows, who lets the guest in and when it ends", () => {
    expect(describeLink(link(70), true)).toBe(
      "New threads. Browser or AI. You let the guest in.",
    );
    expect(
      describeLink(
        link(70, { accessMode: "api", requireApproval: false }),
        true,
      ),
    ).toBe("New threads. AI only. The guest is in at once.");
    const times = (
      state: "open" | "used" | "stopped" | "ended",
      over: Partial<InvitationRow>,
    ) => describeLinkTimes({ link: link(70, over), state }, NOW);
    expect(times("open", {})).toBe(
      "Link ends 28 Dec 2026, 17:55 UTC. Made 20 Dec 2026, 09:00 UTC.",
    );
    expect(times("open", { hardExpiresAt: LATER })).toBe(
      "Access ends 28 Dec 2026, 17:55 UTC. Made 20 Dec 2026, 09:00 UTC.",
    );
    expect(times("ended", { hardExpiresAt: EARLIER })).toBe(
      "Link ended 25 Dec 2026, 17:55 UTC. Made 20 Dec 2026, 09:00 UTC.",
    );
    expect(times("used", { hardExpiresAt: LATER })).toBe(
      "Access ends 28 Dec 2026, 17:55 UTC at the latest. Made 20 Dec 2026, 09:00 UTC.",
    );
    expect(times("stopped", {})).toBe("Made 20 Dec 2026, 09:00 UTC.");
  });

  test("[control:people-links-stop] only an open link of a managed channel can stop, and a private channel has no name", () => {
    const html = showLinks({
      links: [link(70), link(71, { conversationId: WAGES })],
    });
    expect(html.match(/>Stop link</g)).toHaveLength(1);
    expect(html).toContain(
      'aria-label="Stop link to #office, made 20 Dec 2026, 09:00 UTC"',
    );
    expect(html).toContain("A private channel");
    expect(html).not.toContain("wages");
  });

  test("[control:people-links-empty] links that load are not an empty list, and an empty list says how to make one", () => {
    expect(showLinks({ links: undefined })).toContain("Loading the links");
    expect(showLinks({ links: undefined })).not.toContain("no invite link");
    expect(showLinks()).toMatch(
      /There is no invite link to a channel that you manage\.<\/p><button[^>]*>Invite<\/button>/u,
    );
    expect(showLinks({ links: [link(70, { status: "revoked" })] })).toContain(
      "No link to a channel that you manage is open now.",
    );
    expect(showLinks({ onInvite: null })).not.toContain(">Invite</button>");
    expect(showLinks({ links: undefined, hasReadFailed: true })).toContain(
      "Nech could not read the links.",
    );
  });
});

const LIMITS: GetConnectLimitsResponseDto = {
  contacts: 4,
  maxContacts: 10,
  ceilingContacts: 25,
  pendingInvitations: 2,
  maxPendingInvitations: 20,
  ceilingPendingInvitations: 50,
};
const CHROME: WorkspaceChromeValue = {
  status: "ready",
  workspaceSlug: "northwind",
  viewer: ADMIN.viewer,
  workspace: ADMIN.workspace,
  sidebar: ADMIN,
  viewerRole: "admin",
  realtimeStatus: "connected",
  refreshSidebar: async () => {},
  listeners: new Set(),
};

describe("the limits for guests", () => {
  test("[control:guest-limits] the card shows both limits with their use, and nothing to save yet", () => {
    const html = renderPage(
      createElement(
        WorkspaceChromeProvider,
        { value: CHROME },
        createElement(GuestLimitsCard, {
          workspaceSlug: "northwind",
          initialLimits: LIMITS,
        }),
      ),
    );
    expect(html).toContain("Most guests");
    expect(html).toContain("Most open links");
    expect(html).toContain("4 count now.");
    expect(html).toContain("2 open now in all channels. You can set 0 to 50.");
    expect(html).toMatch(/name="maxContacts"[^>]*value="10"/);
    expect(html).toMatch(/<button[^>]* disabled=""[^>]*>Save limits</);
    expect(html).not.toContain("Discard changes");
  });

  test("[control:guest-limits-one-number] only the number that the person changed goes out, and the other one shows the newest saved number", () => {
    const newest = { maxContacts: 50, maxPendingInvitations: 5 };
    const draft = { maxContacts: "60" };
    expect(showLimits(newest, draft)).toEqual({
      maxContacts: "60",
      maxPendingInvitations: "5",
    });
    expect(readChangedLimits(draft)).toEqual({ maxContacts: 60 });
  });

  test("[control:guest-limits-lost-answer] a lost answer counts as saved only when the server has the numbers", () => {
    const wanted = { maxContacts: 5, maxPendingInvitations: 6 };
    const read = (
      recorded: typeof wanted | null,
      isConfirmed: boolean = false,
    ) => describeLimitsSave({ isConfirmed, wanted, recorded });
    expect(read(null, true).isSaved).toBe(true);
    expect(read(wanted).isSaved).toBe(true);
    expect(read({ ...wanted, maxContacts: 10 })).toEqual({
      isSaved: false,
      text: "Nech did not save the limits. Your numbers are still here. Try again.",
    });
    expect(read({ ...wanted, maxPendingInvitations: 7 }).isSaved).toBe(false);
    expect(read(null)).toEqual({
      isSaved: false,
      text: "Nech does not know if the limits are saved. Check your connection, then save them again.",
    });
  });
});
