import { expect, test } from "bun:test";
import {
  buildChannelIntegrationRules,
  DEFAULT_INTEGRATION_CONFIG,
  type WorkspaceShellChannelDto,
} from "@nech/contracts";
import { QueryClientProvider } from "@tanstack/react-query";
import { ProjectAgentConnectPanel } from "../src/components/conversations/project-agent-connect-panel";
import type { InstructionsDraft } from "../src/components/conversations/channel-instructions-panel";
import { createItemMemory } from "../src/lib/item-memory";
import { createAppQueryClient } from "../src/components/providers";
import { startSmallDom } from "./support/small-dom";

const open = startSmallDom();
const channel: WorkspaceShellChannelDto = {
  groupPath: null,
  conversationId: "general",
  slug: "general",
  name: "General",
  purpose: "",
  archivedAt: null,
  instructionVersion: 0,
  kind: "public_channel",
  lastSequence: "1",
  lastReadSequence: "1",
  unreadCount: 0,
  unreadMentionCount: 0,
  viewerRole: "owner",
};
const other = { ...channel, conversationId: "offers", slug: "offers" };
const member = {
  participantId: "ai",
  displayName: "Bookkeeper",
  handle: "book",
  primaryProvider: "codex",
  kind: "agent",
  conversationRole: "member",
  workspaceRole: "member",
} as const;
const load = "Load into channel instructions";
const field = "Instruction body";
const rules = buildChannelIntegrationRules(DEFAULT_INTEGRATION_CONFIG);

async function show(
  body: string | null,
  canPublish = true,
  isArchived = false,
  draft?: InstructionsDraft,
  displayName: string = member.displayName,
) {
  const latest =
    body === null
      ? null
      : {
          body,
          version: 1,
          id: "1",
          conversationId: "general",
          authorParticipantId: "owner",
          authorDisplayName: "Alice",
          createdAt: "2026-12-20T08:00:00.000Z",
        };
  const memory = createItemMemory<InstructionsDraft | null>();
  if (draft) memory.write("general", draft);
  const client = createAppQueryClient();
  client.setDefaultOptions({ queries: { staleTime: Infinity, retry: false } });
  const requests: string[] = [];
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0]) => {
      requests.push(String(input));
      return Response.json({ connections: [] });
    },
    { preconnect: globalThis.fetch.preconnect },
  );
  client.setQueryData(
    ["admin-connections", "office", "project"],
    [
      {
        participantKind: "agent",
        participantId: "ai",
        connectionId: "test",
        provider: "codex",
        status: "active",
      },
    ],
  );
  client.setQueryData(
    ["admin-connection-credentials", "office", "test"],
    [
      {
        scopes: ["messages:read", "messages:send"],
        expiresAt: null,
        revokedAt: null,
      },
    ],
  );
  const app = await open(
    <QueryClientProvider client={client}>
      <ProjectAgentConnectPanel
        workspaceId="office"
        workspaceSlug="office"
        apiOrigin="https://api.nech.ai"
        channel={channel}
        channels={[channel, other]}
        canPublish={canPublish}
        isArchived={isArchived}
        instructions={{
          conversationId: "general",
          latest,
          versions: latest ? [latest] : [],
        }}
        memory={memory}
        members={[{ ...member, displayName }]}
        participants={[]}
        viewerParticipantId="owner"
        onPublished={async () => {}}
      />
    </QueryClientProvider>,
    () => false,
  );
  return { app, memory, requests };
}

test("[control:builder-draft] the owner can review the rules before publishing", async () => {
  const { app, memory } = await show(null);
  expect(app.text()).toContain("Unset");
  expect(app.get(field).value).toBe("");
  await app.press(load);
  expect(app.get(field).value).toBe(rules);
  expect(app.get(field).ownerDocument?.activeElement).toBe(app.get(field));
  expect(memory.read("general")).toEqual({
    version: 0,
    body: rules,
    save: { kind: "none" },
  });
  expect(app.isOff("Publish v1")).toBe(false);
});

test("[control:builder-custom] changing preferences preserves custom text until the owner explicitly loads a draft", async () => {
  const { app, memory } = await show("Ask Sam first.");
  expect(app.text()).toContain("Custom v1");
  expect(app.text()).toContain("This channel uses custom instructions.");
  await app.press("Screenshots and images");
  expect(app.get(field).value).toBe("Ask Sam first.");
  expect(memory.entries()).toEqual([]);
  await app.type(field, "Ask Taylor instead.");
  expect(app.text()).toContain("replace your draft");
  await app.press(load);
  expect(app.get(field).value).toContain("Screenshots: Off");
  expect(memory.read("general")?.version).toBe(1);
  expect(app.textOf("instruction-version-1")).toContain("Ask Sam first.");
  expect(app.isOff("Publish v2")).toBe(false);
});

test("[control:builder-managed] active preferences match the published version until a switch changes", async () => {
  const { app } = await show(
    buildChannelIntegrationRules({
      ...DEFAULT_INTEGRATION_CONFIG,
      detail: "brief",
      sharedFacts: false,
    }),
  );
  expect(app.text()).toContain("Live v1");
  expect(app.text()).toContain(
    "It gives brief reports with screenshots on request.",
  );
  expect(app.has(load)).toBe(false);
  await app.press("Structured reports for Home");
  expect(app.has(load)).toBe(true);
  await app.press(load);
  expect(app.get(field).value).toContain("Detail: Structured");
});

test("[control:builder-rights] only an owner or admin sees missing permissions and can publish", async () => {
  const { app } = await show(null);
  expect(app.text()).toContain(
    "This connection needs permission to read files",
  );
  expect(app.text()).toContain("save shared facts");
  await app.press("Shared facts");
  expect(app.text()).not.toContain("save shared facts");
});

test("[control:builder-member] members copy prompts without calling either admin endpoint or seeing cached grants", async () => {
  const { app, requests } = await show("Ask Sam first.", false);
  expect(app.has(load)).toBe(false);
  expect(app.has(field)).toBe(false);
  expect(app.has("Publish v2")).toBe(false);
  expect(app.text()).toContain("Only a workspace owner or admin");
  expect(app.text()).not.toContain("needs permission");
  const copies: string[] = [];
  Object.assign(navigator, {
    clipboard: { writeText: async (text: string) => copies.push(text) },
  });
  await app.press("Copy prompt");
  expect(copies).toEqual([app.get("Prompt preview").value]);
  expect(copies[0]).toContain("Set up Nech in my project AGENTS.md");
  expect(requests).toEqual([]);
});

test("[control:builder-routing] conflicting remotes block copying until the row is fixed", async () => {
  const { app } = await show(null, false);
  await app.type("Repository (optional)", "https://github.com/acme/orders.git");
  await app.press("Several projects");
  await app.press("Add project");
  await app.type("Repository 2", "git@github.com:acme/orders.git");
  expect(app.text()).toContain("Choose one channel for each repository.");
  expect(app.isOff("Copy prompt")).toBe(true);
  await app.type("Repository 2", "github.com/acme/offers");
  expect(app.isOff("Copy prompt")).toBe(false);
  expect(app.get("Prompt preview").value).toContain('"channel":"offers"');
  await app.press("Remove project 2");
  expect(app.has("Repository 2")).toBe(false);
});

test("an archived channel keeps published versions without a builder or an editor", async () => {
  const { app } = await show("Ask Sam first.", true, true);
  expect(app.has("Copy prompt")).toBe(false);
  expect(app.has(field)).toBe(false);
  expect(app.textOf("instruction-version-1")).toContain("Ask Sam first.");
});

test.each([{ kind: "runs" }, { kind: "none" }] as const)(
  "a pending or stale draft stays protected",
  async (save) => {
    const { app } = await show("Ask Sam first.", true, false, {
      version: 0,
      body: "Unsent",
      save,
    });
    expect(app.isOff(load)).toBe(true);
    expect(app.get(field).value).toBe("Unsent");
  },
);

test("an oversized bot prompt explains the limit and leaves setup available", async () => {
  const { app } = await show(null, false, false, undefined, "O".repeat(2000));
  await app.press("Bot prompt");
  expect(app.text()).toContain("The instructions exceed 2,000 characters.");
  expect(app.has("Prompt preview")).toBe(false);
  expect(app.isOff("Copy prompt")).toBe(true);
  await app.press("Set up");
  expect(app.isOff("Copy prompt")).toBe(false);
});

test("loading rules after a lost reply keeps the text of the uncertain publish", async () => {
  const save = {
    kind: "failed",
    isUnknown: true,
    message: "Try again.",
    sent: "Ask Dana.",
  } as const;
  const { app, memory } = await show(null, true, false, {
    body: "Ask Dana.",
    version: 0,
    save,
  });
  await app.press(load);
  expect(app.text()).toContain("Nech does not know if your text is published");
  expect(memory.read("general")).toEqual({ body: rules, version: 0, save });
});

test("the owner can load updated rules without changing a saved preference", async () => {
  const old = (
    await Bun.file(
      new URL(
        "../../../packages/contracts/tests/fixtures/project-updates-v1.txt",
        import.meta.url,
      ),
    ).text()
  ).trim();
  const { app, memory } = await show(old);
  expect(app.text()).toContain("Live v1");
  expect(app.get(field).value).toBe(old);
  expect(app.has(load)).toBe(true);
  await app.press(load);
  expect(memory.read("general")?.body).toBe(
    buildChannelIntegrationRules({
      ...DEFAULT_INTEGRATION_CONFIG,
      mode: "full_workflow",
    }),
  );
  expect(app.textOf("instruction-version-1")).toContain("Ask with ask_agent.");
  expect(app.isOff("Publish v2")).toBe(false);
});
