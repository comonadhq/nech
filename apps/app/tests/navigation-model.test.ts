import { describe, expect, test } from "bun:test";
import {
  isActiveGroup,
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
  "approvals",
  "artefacts",
  "billing",
  "connections",
  "governance",
  "handoffs",
  "knowledge",
  "memory",
  "requests",
];

describe("workspace navigation", () => {
  test.each([
    ["member", false, false, false, []],
    ["channel owner", false, true, false, ["contacts"]],
    ["member with an owned agent", false, false, true, ["communications"]],
    ["admin", true, false, false, ["activity", "contacts"]],
    [
      "admin with an owned agent",
      true,
      false,
      true,
      ["activity", "communications", "contacts"],
    ],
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

  test("[control:b01-navigation-groups] shows five destinations that open their first page", () => {
    const groups = workspaceNavigation({
      view: viewFor({ canManageWorkspace: true, ownsChannel: false }),
      hasOwnedAgents: true,
    });
    expect(groups.map(({ name, href }) => [name, href])).toEqual([
      ["Home", "/w/team"],
      ["Work", "/w/team/requests"],
      ["People and AI", "/w/team/agents"],
      ["Library", "/w/team/memory"],
      ["Settings", "/w/team/governance"],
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
    expect(activeAt("/w/team")).toEqual(["Home"]);
    expect(activeAt("/w/team/approvals")).toEqual(["Home"]);
    expect(activeAt("/w/team/handoffs")).toEqual(["Work"]);
    expect(activeAt("/w/team/communications/" + id)).toEqual(["People and AI"]);
    expect(activeAt("/w/team/channels/general")).toEqual([]);
  });
});
