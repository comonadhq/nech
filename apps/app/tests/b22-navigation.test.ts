import { expect, test } from "bun:test";
import { workspaceNavigation } from "../src/lib/navigation-model";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";

function navigationViews(view: WorkspaceShellView) {
  return workspaceNavigation({ view, hasOwnedAgents: false }).flatMap(
    ({ views }) => views,
  );
}
const id = crypto.randomUUID();
test("[control:b22-web-nav] members and admins can open billing", () => {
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
    expect(navigationViews(view).find((v) => v.name === "Billing")?.href).toBe(
      "/w/team/billing",
    );
  }
});
