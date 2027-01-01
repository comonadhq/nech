import { expect, test } from "bun:test";
import { sanitizeReturnUrl } from "../src/lib/return-url";
import {
  listPeopleShortcuts,
  rulesShortcut,
  workspaceNavigation,
} from "../src/lib/navigation-model";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";

function navigationViews(view: WorkspaceShellView) {
  return workspaceNavigation({ view, hasOwnedAgents: false }).flatMap(
    ({ views }) => views,
  );
}
const id = crypto.randomUUID();
test("[control:b21-web-return-url] only known filters and valid ids survive", () => {
  for (const [path, fields] of Object.entries({
    approvals: {
      approvalId: id,
      conversationId: id,
      tab: "requested",
      status: "approved",
    },
    governance: {
      scope: "channel",
      participantId: id,
      requestId: id,
      conversationId: id,
    },
    connections: { tab: "held", agent: id },
    communications: { kind: "dm", agent: id, includeMine: "true" },
    adapters: {},
    chats: {},
  })) {
    const base = "/w/team/" + path;
    expect(sanitizeReturnUrl(base + "?secret=bad")).toBe(base);
    for (const [key, value] of Object.entries(fields)) {
      const url = base + "?" + key + "=" + value;
      expect(sanitizeReturnUrl(url)).toBe(url);
      expect(sanitizeReturnUrl(base + "?" + key + "=bad")).toBe(base);
      expect(sanitizeReturnUrl(url + "&" + key + "=" + value)).toBe(base);
    }
  }
});
test("[control:b21-web-nav] all members see governance and Connections while admins see Activity", () => {
  for (const canManageWorkspace of [true, false]) {
    const view: WorkspaceShellView = {
      workspace: { id, slug: "team", name: "Team" },
      viewer: {
        participantId: id,
        handle: "alex",
        kind: "human",
        role: canManageWorkspace ? "admin" : "member",
        displayName: "Alex",
        canManageWorkspace,
        canCreateChannel: true,
        canCreateDm: true,
        canSend: true,
        profileRevision: 0,
        capabilities: [],
        knowledgeDomains: [],
        description: null,
      },
      memberships: [],
      channels: [],
      activeChannel: null,
      activeConversation: null,
      directMessages: [],
      participants: [],
      discoverableChannels: [],
      messages: [],
      nextBeforeSequence: null,
    };
    const links = [
      ...navigationViews(view),
      ...listPeopleShortcuts({ view, hasOwnedAgents: false }),
    ].map((v) => v.href);
    for (const path of ["settings", "adapters", "connections"])
      expect(links).toContain("/w/team/" + path);
    expect(links.includes("/w/team/activity")).toBe(canManageWorkspace);
  }
});

test.each([
  "Settings",
  "Rules for AI",
  "Governance",
  "Policy",
  "wake",
  "hop",
  "chain",
  "quiet hours",
])("Quick switch finds Rules for AI under %s", (query) => {
  expect(rulesShortcut("team", query)).toEqual([
    { name: "Rules for AI", href: "/w/team/settings?open=rules" },
  ]);
});
