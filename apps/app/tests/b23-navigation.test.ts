import { expect, test } from "bun:test";
import { HELD_TEXT_PLACE } from "@nech/domain";
import { conversationViews } from "../src/lib/return-url";
import {
  channelAuditConversationId,
  canRedactCorrelatedMessage,
} from "../src/lib/workspace-shell-model";
import { workspaceNavigation } from "../src/lib/navigation-model";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";

function navigationViews(view: WorkspaceShellView) {
  return workspaceNavigation({ view, hasOwnedAgents: false }).flatMap(
    ({ views }) => views,
  );
}
const id = crypto.randomUUID();
function viewOf(canManageWorkspace: boolean): WorkspaceShellView {
  return {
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
}
test("[control:b23-web-channel-audit] only administrators can open Activity and redact correlated messages", () => {
  for (const canManageWorkspace of [true, false]) {
    const view = viewOf(canManageWorkspace);
    expect(navigationViews(view).find((v) => v.name === "Activity")?.href).toBe(
      canManageWorkspace ? "/w/team/activity" : undefined,
    );
    expect(
      channelAuditConversationId(canManageWorkspace, { kind: "channel" }, id),
    ).toBe(canManageWorkspace ? id : undefined);
    expect(
      channelAuditConversationId(
        canManageWorkspace,
        { kind: "direct_message" },
        id,
      ),
    ).toBeUndefined();
    expect(conversationViews).toContain("audit");
    expect(
      canRedactCorrelatedMessage(canManageWorkspace, {
        kind: "request",
        status: "live",
        blocks: [],
      }),
    ).toBe(canManageWorkspace);
    expect(
      canRedactCorrelatedMessage(canManageWorkspace, {
        kind: "message",
        status: "live",
        blocks: [],
      }),
    ).toBe(false);
  }
});

test("[control:pending-answer-place] an AI names the place of a held answer as the navigation shows it", () => {
  const place = workspaceNavigation({
    view: viewOf(false),
    hasOwnedAgents: true,
  }).flatMap(({ name, views }) =>
    views
      .filter(({ href }) => href.endsWith("/knowledge"))
      .map((item) => `${name}, then ${item.name}`),
  );
  expect(place).toEqual([HELD_TEXT_PLACE]);
});
