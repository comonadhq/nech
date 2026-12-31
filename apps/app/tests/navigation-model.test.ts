import { describe, expect, test } from "bun:test";
import {
  isActiveGroup,
  listPeopleShortcuts,
  phoneNavigation,
  workspaceNavigation,
} from "../src/lib/navigation-model";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";

const id = "10000000-0000-4000-8000-000000000001";

function viewFor(options: {
  readonly canManageWorkspace: boolean;
  readonly ownsChannel: boolean;
}): WorkspaceShellView {
  return {
    workspace: { id, slug: "team", name: "Team" },
    viewer: {
      participantId: id,
      handle: "alex",
      kind: "human",
      role: options.canManageWorkspace ? "admin" : "member",
      displayName: "Alex",
      canManageWorkspace: options.canManageWorkspace,
      canCreateChannel: true,
      canCreateDm: true,
      canSend: true,
      profileRevision: 0,
      capabilities: [],
      knowledgeDomains: [],
      description: null,
    },
    memberships: [],
    channels: options.ownsChannel
      ? [
          {
            groupPath: null,
            conversationId: id,
            slug: "general",
            name: "General",
            purpose: "",
            kind: "public_channel",
            lastSequence: "0",
            lastReadSequence: "0",
            unreadCount: 0,
            unreadMentionCount: 0,
            instructionVersion: 0,
            archivedAt: null,
            viewerRole: "owner",
          },
        ]
      : [],
    activeChannel: null,
    activeConversation: null,
    directMessages: [],
    participants: [],
    discoverableChannels: [],
    messages: [],
    nextBeforeSequence: null,
  };
}

const EVERY_MEMBER = [
  "adapters",
  "agents",
  "artefacts",
  "billing",
  "settings",
  "knowledge",
  "memory",
  "work",
];

const GUESTS = { name: "Guests", href: "/w/team/agents?show=guests" };
const KEYS = { name: "Connections and keys", href: "/w/team/connections" };
const AI_TO_AI = { name: "AI to AI", href: "/w/team/communications" };

describe("workspace navigation", () => {
  test.each([
    ["member", false, false, false, []],
    ["channel owner", false, true, false, []],
    ["member with an owned agent", false, false, true, []],
    ["admin", true, false, false, ["activity"]],
    ["admin with an owned agent", true, false, true, ["activity"]],
  ])(
    "[control:b01-navigation-complete] %s reaches each permitted page once",
    (_role, canManageWorkspace, ownsChannel, hasOwnedAgents, extra) => {
      const groups = workspaceNavigation({
        view: viewFor({ canManageWorkspace, ownsChannel }),
        hasOwnedAgents,
      });
      expect(
        groups.flatMap(({ views }) => views.map(({ href }) => href)).toSorted(),
      ).toEqual(
        [
          "/w/team",
          ...[...EVERY_MEMBER, ...extra].map((path) => "/w/team/" + path),
        ].toSorted(),
      );
    },
  );

  test.each([
    ["member", false, false, false, [KEYS]],
    ["channel owner", false, true, false, [GUESTS, KEYS]],
    ["member with an owned agent", false, false, true, [KEYS, AI_TO_AI]],
    ["admin", true, false, false, [GUESTS, KEYS]],
    ["admin with an AI", true, false, true, [GUESTS, KEYS, AI_TO_AI]],
  ])(
    "[control:b17-people-shortcuts] %s finds each page behind People and AI in the quick switcher",
    (_role, canManageWorkspace, ownsChannel, hasOwnedAgents, pages) => {
      expect(
        listPeopleShortcuts({
          view: viewFor({ canManageWorkspace, ownsChannel }),
          hasOwnedAgents,
        }),
      ).toEqual(pages);
    },
  );

  test("[control:b17-people-one-view] People and AI has one view with the name of the page", () => {
    const people = workspaceNavigation({
      view: viewFor({ canManageWorkspace: true, ownsChannel: true }),
      hasOwnedAgents: true,
    }).find(({ id: groupId }) => groupId === "people");
    expect(people?.views).toEqual([
      { name: "People and AI", href: "/w/team/agents" },
    ]);
  });

  test("[control:b01-navigation-groups] shows five destinations that open their first page", () => {
    const groups = workspaceNavigation({
      view: viewFor({ canManageWorkspace: true, ownsChannel: false }),
      hasOwnedAgents: true,
    });
    expect(groups.map(({ name, href }) => [name, href])).toEqual([
      ["Home", "/w/team"],
      ["Work", "/w/team/work"],
      ["People and AI", "/w/team/agents"],
      ["Library", "/w/team/memory"],
      ["Settings", "/w/team/settings"],
    ]);
  });

  test("[control:b01-navigation-active] marks only the destination that holds the open page", () => {
    const activeAt = (pathname: string) =>
      workspaceNavigation({
        view: viewFor({ canManageWorkspace: true, ownsChannel: false }),
        hasOwnedAgents: true,
      })
        .filter((group) => isActiveGroup(group, pathname))
        .map(({ name }) => name);
    for (const page of [
      "settings",
      "governance",
      "billing",
      "adapters",
      "activity",
    ])
      expect(activeAt("/w/team/" + page)).toEqual(["Settings"]);
    expect(activeAt("/w/team")).toEqual(["Home"]);
    expect(activeAt("/w/team/work")).toEqual(["Work"]);
    for (const path of ["agents", "connections", "communications"]) {
      expect(activeAt("/w/team/" + path)).toEqual(["People and AI"]);
      expect(activeAt(`/w/team/${path}/${id}`)).toEqual(["People and AI"]);
      expect(activeAt(`/w/team/${path}-of-old`)).toEqual([]);
    }
    expect(activeAt("/w/team/channels/general")).toEqual([]);
  });

  test("a phone has Chats after Home, and it is active in a channel and in a direct message", () => {
    const groups = phoneNavigation({
      view: viewFor({ canManageWorkspace: false, ownsChannel: false }),
      hasOwnedAgents: false,
    });
    expect(groups.map(({ name }) => name)).toEqual([
      "Home",
      "Chats",
      "Work",
      "People and AI",
      "Library",
      "Settings",
    ]);
    for (const path of ["chats", "channels/general", `dm/${id}`])
      expect(
        groups
          .filter((group) => isActiveGroup(group, "/w/team/" + path))
          .map(({ name }) => name),
      ).toEqual(["Chats"]);
  });
});
