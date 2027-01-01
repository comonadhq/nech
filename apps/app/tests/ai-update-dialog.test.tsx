import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { AgentSetupGuideCard } from "../src/components/connections/agent-setup-guide-card";
import { MemberConnectionsClient } from "../src/components/member-connections-client";
import { ProjectAgentConnectPanel } from "../src/components/conversations/project-agent-connect-panel";
import { OwnAiChats } from "../src/components/people/ai-pane-chats";
import { renderPage } from "./render-page";
import {
  chat,
  connection,
  dm,
  hidden,
  offers,
  orders,
  profile,
  view,
} from "./support/ai-integration-scene";
import { startSmallDom } from "./support/small-dom";

const open = startSmallDom();
const label = "Update instructions";
const client = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });

function readChats(channels = view.channels, hasMore = false) {
  const cache = client();
  cache.setQueryData(["people-directory", "office"], []);
  cache.setQueryData(
    ["oversight", "office", "of-one-ai", profile.participantId],
    {
      conversations: [dm, hidden, ...channels.map((c) => chat(c))],
      hasMore,
      nextCursor: null,
    },
  );
  return cache;
}
function trackCalls() {
  const requests: string[] = [];
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0]) => {
      requests.push(String(input));
      return Response.json({
        connections: [connection],
        credentials: [],
        secrets: [],
      });
    },
    { preconnect: globalThis.fetch.preconnect },
  );
  return requests;
}

test("[control:ai-pane-rows] member rows show recorded versions before DMs and keep private names hidden, including after access stops", () => {
  const render = (stopped: boolean, unknown = false) =>
    renderPage(
      <OwnAiChats
        profile={profile}
        connections={unknown ? [] : [connection]}
        isStopped={stopped}
        view={view}
        nowMs={0}
      />,
      readChats(view.channels, true),
    );
  const active = render(false);
  for (const word of [
    "Reads",
    "4 or more chats",
    "See all its chats",
    "v3",
    "Unset",
    "Set up #offers",
    "One of them is a private channel",
    "Bob",
    label,
  ])
    expect(active).toContain(word);
  expect(active).not.toContain("payroll");
  expect(active).toContain(
    `/w/office/channels/offers?view=instructions&amp;ai=${profile.participantId}`,
  );
  expect(active.indexOf("#offers")).toBeLessThan(active.indexOf("Bob"));
  expect(render(false, true)).not.toContain(label);
  const stopped = render(true);
  expect(stopped).toContain("It was in");
  expect(stopped).not.toContain("Set up");
  expect(stopped).not.toContain(label);
});

async function show(
  provider: string,
  channels = view.channels,
  manager = false,
) {
  const cache = readChats(channels);
  const requests = trackCalls();
  cache.setQueryData(
    ["admin-connection-credentials", "office", connection.connectionId],
    [{ expiresAt: null, revokedAt: null, scopes: ["messages:read"] }],
  );
  const app = await open(
    <QueryClientProvider client={cache}>
      <OwnAiChats
        profile={{ ...profile, primaryProvider: provider }}
        connections={[{ ...connection, provider }]}
        isStopped={false}
        view={{
          ...view,
          channels,
          viewer: { ...view.viewer, canManageWorkspace: manager },
        }}
        nowMs={0}
      />
    </QueryClientProvider>,
    () => false,
  );
  await app.press(label);
  return { app, requests };
}

test("[control:ai-bot-copy] the replacement prompt follows channel and sharing choices without reading credentials", async () => {
  const { app, requests } = await show("claude");
  const preview = () => app.get("Prompt preview").value;
  expect(preview()).toStartWith(
    'Replace the Nech instructions for "Travel planner"',
  );
  expect(preview()).toContain('["#orders","#offers"]');
  expect(preview()).not.toContain("payroll");
  expect(app.has("Repository (optional)")).toBe(false);
  await app.press("Updates only");
  await app.press("Screenshots and images");
  await app.press("Structured reports for Home");
  await app.press("Shared facts");
  expect(preview()).toContain("Do not view or share screenshots.");
  expect(preview()).toContain("Report each change in one sentence.");
  expect(preview()).toContain("Do not read or save shared facts.");
  const copies: string[] = [];
  Object.assign(navigator, {
    clipboard: { writeText: async (text: string) => copies.push(text) },
  });
  await app.press("Copy prompt");
  expect(copies).toEqual([preview()]);
  expect(requests).toEqual([]);
  expect(app.text()).not.toContain("needs permission");
  await app.press("Close");
  expect(app.has("Copy prompt")).toBe(false);
});

test("only opening the dialog reads later projects, and an incomplete list blocks copying", async () => {
  const cache = readChats([]);
  cache.setQueryData(
    ["oversight", "office", "of-one-ai", profile.participantId],
    {
      conversations: [dm],
      hasMore: true,
      nextCursor: "after +",
    },
  );
  const requests: string[] = [];
  let complete = false;
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0]) => {
      requests.push(String(input));
      return Response.json({
        conversations: [chat(offers), hidden, chat(orders, "agent_owner")],
        hasMore: !complete,
        nextCursor: complete ? null : "after +",
      });
    },
    { preconnect: globalThis.fetch.preconnect },
  );
  const app = await open(
    <QueryClientProvider client={cache}>
      <OwnAiChats
        profile={{ ...profile, primaryProvider: "claude" }}
        connections={[connection]}
        isStopped={false}
        view={view}
        nowMs={0}
      />
    </QueryClientProvider>,
    () => false,
  );
  expect(requests).toEqual([]);
  await app.press(label);
  expect(app.has("Copy prompt")).toBe(false);
  expect(app.text()).toContain("Nech could not read the rest");
  complete = true;
  await app.press("Try again");
  const prompt = app.get("Prompt preview").value;
  expect(prompt).toContain("#offers");
  expect(prompt).not.toContain("#orders");
  expect(prompt).not.toContain("payroll");
  expect(requests).toHaveLength(2);
  for (const url of requests) {
    expect(url).toContain("oversight/conversations?");
    expect(url).toContain("cursor=after+%2B");
  }
});

test("a long channel list blocks an oversized prompt until fewer channels are selected", async () => {
  const channels = Array.from({ length: 18 }, (_, i) => ({
    ...orders,
    conversationId: String(i),
    slug: "offer" + i + "x".repeat(52),
  }));
  const { app } = await show("chatgpt", channels);
  expect(app.text()).toContain("2,000 characters");
  expect(app.isOff("Copy prompt")).toBe(true);
  expect(app.has("Prompt preview")).toBe(false);
  await app.press("Updates only");
  await app.press("Shared facts");
  await app.press("Screenshots and images");
  await app.press("#offer0" + "x".repeat(52));
  expect(app.isOff("Copy prompt")).toBe(false);
  expect(app.get("Prompt preview").value.length).toBeLessThanOrEqual(2000);
});

test("[control:ai-upgrade] an upgrade starts with one project and validates both prefilled routes before copying", async () => {
  const { app, requests } = await show("codex");
  expect(app.get("Prompt preview").value).toStartWith(
    "Upgrade Nech in my project AGENTS.md",
  );
  await app.press("Set up");
  expect(app.get("Prompt preview").value).toStartWith("Set up Nech");
  await app.press("Upgrade existing");
  await app.type("Repository (optional)", "git@github.com:team/orders.git");
  await app.press("Several projects");
  expect(app.isOff("Copy prompt")).toBe(true);
  expect(app.get("Repository 1").value).toBe("git@github.com:team/orders.git");
  await app.type("Repository 2", "https://github.com/team/orders");
  expect(app.text()).toContain("Choose one channel for each repository.");
  expect(app.isOff("Copy prompt")).toBe(true);
  await app.press("Private routing file");
  expect(app.isOff("Copy file")).toBe(true);
  await app.type("Repository 2", "github.com/team/offers");
  const file = app.get("File preview").value;
  expect(file).toContain('"channel":"orders"');
  expect(file).toContain('"channel":"offers"');
  expect(file).not.toContain("payroll");
  expect(app.isOff("Copy file")).toBe(false);
  expect(requests).toEqual([]);
});

test("a manager sees missing permissions for a known connection", async () => {
  const { app } = await show("grok", view.channels, true);
  expect(app.text()).toContain("This connection needs permission");
  await app.press("Full workflow");
  expect(app.text()).toContain("handoffs");
});

test.each([
  ["target", "Replace"],
  ["absent", "Set up"],
])(
  "[control:ai-builder-choice] initial participant %s selects a matching AI or falls back",
  async (id, expected) => {
    const member = {
      participantId: "first",
      displayName: "Travel",
      handle: "travel",
      primaryProvider: "codex",
      kind: "agent",
      conversationRole: "member",
      workspaceRole: "member",
    } as const;
    const app = await open(
      <QueryClientProvider client={client()}>
        <ProjectAgentConnectPanel
          initialClientId={id}
          apiOrigin="https://api.nech.ai"
          workspaceId="office"
          workspaceSlug="office"
          viewerParticipantId="alice"
          channel={orders}
          channels={view.channels}
          members={[
            member,
            {
              ...member,
              participantId: "target",
              primaryProvider: "claude",
              displayName: "Sales",
            },
          ]}
          participants={[]}
          canPublish={false}
          isArchived={false}
          instructions={{
            conversationId: "orders",
            latest: null,
            versions: [],
          }}
          onPublished={async () => {}}
        />
      </QueryClientProvider>,
      () => false,
    );
    expect(app.get("Prompt preview").value).toStartWith(
      expected === "Replace"
        ? 'Replace the Nech instructions for "Sales"'
        : "Set up Nech in my project AGENTS.md",
    );
  },
);

test("[control:connections-list-first] existing connections open before the form and Add connection reveals it", async () => {
  trackCalls();
  const app = await open(
    <QueryClientProvider client={client()}>
      <NuqsTestingAdapter>
        <MemberConnectionsClient
          workspaceSlug="office"
          viewerParticipantId="alice"
          people={[]}
          initialConnections={[connection]}
          channels={view.channels}
        />
      </NuqsTestingAdapter>
    </QueryClientProvider>,
    () => false,
  );
  expect(app.text()).toContain("Registered agents");
  expect(app.text()).toContain("Travel planner");
  expect(app.has("Display name")).toBe(false);
  await app.press("Add connection");
  expect(app.has("Display name")).toBe(true);
  await app.press("Close form");
  expect(app.has("Display name")).toBe(false);
});

test("[control:connections-project] the guide links to the builder for the active channel without a second editor", () => {
  const archived = { ...orders, archivedAt: "2026-12-12T00:00:00Z" };
  const guide = (channels = view.channels) =>
    renderPage(
      <AgentSetupGuideCard
        channels={channels}
        participantId={profile.participantId}
        connectionId="travel"
        agentName={profile.displayName}
        presetSlug="codex"
        workspaceSlug="office"
        apiOrigin="https://api.nech.ai"
        docsOrigin="https://nech.ai"
      />,
    );
  expect(guide()).toContain("Project channel");
  const one = guide([archived, offers]);
  expect(one).toContain(
    `/w/office/channels/offers?view=instructions&amp;ai=${profile.participantId}`,
  );
  expect(one).not.toContain("Project channel");
  expect(one).not.toContain("Project instructions preview");
  expect(guide([archived])).not.toContain("Open integration builder");
});
