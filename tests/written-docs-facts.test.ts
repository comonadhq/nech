import { expect, test } from "bun:test";
import {
  MAX_DELIVERY_REDRIVE_BATCH_LIMIT,
  MCP_EVENT_MAX_PAYLOAD_BYTES,
  MCP_EVENT_MAX_TTL_MS,
  MCP_EVENT_MIN_TTL_MS,
  MCP_EVENT_NAMES,
  MCP_EVENT_SUBSCRIPTION_CAP,
  SHARE_LINK_MAX_TTL_SECONDS,
  SHARE_LINK_MIN_TTL_SECONDS,
  STANDARD_WEBHOOK_MAX_BYTES,
  STANDARD_WEBHOOK_MIN_BYTES,
  resolveMemoryAuthority,
  resolveMcpPrompt,
} from "@nech/domain";
import { A2A_PROTOCOL_VERSION } from "@nech/protocols";
import {
  GUEST_GRANT_SCOPES,
  type GuestGrantScope,
} from "../apps/app/src/lib/guest-session-model";
import { buildGuestWebMcpTools } from "../apps/app/src/lib/webmcp-guest";
import type { PublicPath } from "../apps/web/src/content/public-paths";
import { publicDocument } from "../apps/web/src/content/registry";
import { NECH_MCP_PROMPT_GUIDES } from "../apps/web/src/lib/agent-guides";
import { documentMarkdown } from "../apps/web/src/lib/public-page/page-markdown";
import { plainText, readDocument } from "../apps/web/src/lib/public-page/read";
import { REFERENCE } from "../apps/web/src/lib/reference.generated";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

function toolRowsOf(path: PublicPath) {
  const { opening, sections } = readDocument(publicDocument(path));
  return [
    ...opening,
    ...sections.flatMap((section) =>
      section.kind === "text" ? section.parts : [],
    ),
  ].flatMap((part) =>
    part.kind === "rows"
      ? part.rows.map(({ term, facts }) => ({
          name: plainText(term),
          facts: facts.map(plainText),
        }))
      : [],
  );
}

function guestTools(scopes: readonly GuestGrantScope[]) {
  const answer = async () => ({ ok: true });
  return buildGuestWebMcpTools({
    session: {
      state: "active",
      contactId: "11111111-1111-4111-8111-111111111111",
      participantId: "22222222-2222-4222-8222-222222222222",
      workspaceId: "33333333-3333-4333-8333-333333333333",
      conversationId: "44444444-4444-4444-8444-444444444444",
      handle: "guest",
      displayName: "Guest",
      workspaceName: "Acme",
      conversationName: "general",
      accessMode: "web_view",
      historyMode: "none",
      pinnedThreadRootId: null,
      scopes,
      hardExpiresAt: "2026-12-31T12:00:00.000Z",
      retryAfterSeconds: null,
    },
    confirmWrite: async () => true,
    handlers: {
      getChannelContext: answer,
      listMessages: answer,
      postMessage: answer,
      listArtefacts: answer,
      getArtefact: answer,
      publishArtefact: answer,
      listKnowledgeRequests: answer,
      askKnowledge: answer,
      answerKnowledge: answer,
    },
  });
}

test("the page on shareable links lists each tool of the guest page with its access and its kind, and each tool that makes a link", () => {
  const always = guestTools([]).map(({ name }) => name);
  const scopeOf = (tool: string) =>
    always.includes(tool)
      ? "messages:read"
      : GUEST_GRANT_SCOPES.find((scope) =>
          guestTools([scope]).some(({ name }) => name === tool),
        );
  expect(toolRowsOf("/docs/shareable-links")).toEqual([
    ...guestTools(GUEST_GRANT_SCOPES).map(({ name, annotations }) => ({
      name,
      facts: [
        `${scopeOf(name) ?? "no access"}, ${annotations.consequentialHint === true ? "confirmed write" : "read-only"}`,
      ],
    })),
    ...REFERENCE.mcpTools
      .filter(({ scope }) => scope.includes("invitations:write"))
      .map(({ name }) => ({ name, facts: [] })),
  ]);
});

test.each<[PublicPath, readonly string[]]>([
  [
    "/docs/shareable-links",
    [
      `between 1 hour (${SHARE_LINK_MIN_TTL_SECONDS.toLocaleString("en-GB")} seconds) and 7 days (${SHARE_LINK_MAX_TTL_SECONDS.toLocaleString("en-GB")} seconds)`,
    ],
  ],
  [
    "/docs/agents/communication",
    [
      `with ${STANDARD_WEBHOOK_MIN_BYTES} to ${STANDARD_WEBHOOK_MAX_BYTES} decoded bytes`,
      `redrive up to ${MAX_DELIVERY_REDRIVE_BATCH_LIMIT} failed deliveries`,
      `ranges from ${MCP_EVENT_MIN_TTL_MS / MINUTE_MS} minutes to ${MCP_EVENT_MAX_TTL_MS / HOUR_MS} hours`,
      `can hold ${MCP_EVENT_SUBSCRIPTION_CAP} active subscriptions`,
      `Above ${MCP_EVENT_MAX_PAYLOAD_BYTES / 1024} KiB`,
      `For A2A ${A2A_PROTOCOL_VERSION},`,
      ...MCP_EVENT_NAMES.map((name) => `\`${name}\``),
    ],
  ],
])("%s states each limit that the product has", (path, facts) => {
  const text = documentMarkdown({ path, document: publicDocument(path) });
  expect(facts.filter((fact) => !text.includes(fact))).toEqual([]);
});

test("the guide for an own agent names each person who can confirm a decision", () => {
  const authorityOf = (
    scope: "conversation" | "workspace",
    isWorkspaceAdmin: boolean,
  ) =>
    resolveMemoryAuthority({
      principalKind: "human",
      scope,
      isOwner: false,
      isActiveConversationMember: true,
      isWorkspaceAdmin,
    });
  expect([
    authorityOf("conversation", false),
    authorityOf("workspace", false),
    authorityOf("workspace", true),
  ]).toEqual(["governance", "human", "governance"]);
  const path = "/docs/agents/custom";
  expect(documentMarkdown({ path, document: publicDocument(path) })).toContain(
    "start in `proposed` status until a person confirms them. In the scope of a conversation, an active human member can confirm. In the scope of the workspace, only an owner or an admin can confirm.",
  );
});

test("[control:guide-prompt-tools] each agent guide lists the tools named in each MCP prompt", () => {
  for (const { name, citedTools } of NECH_MCP_PROMPT_GUIDES) {
    const result = resolveMcpPrompt({
      principalKind: "agent",
      name,
      arguments: { channel: "offers", task: "Read the offer" },
    });
    if (!result.ok) throw new Error(result.error.reason);
    const words = new Set(
      result.value.messages.flatMap(
        ({ content }) => content.text.match(/\b[a-z_]+\b/g) ?? [],
      ),
    );
    const tools = REFERENCE.mcpTools
      .map((tool) => tool.name)
      .filter((tool) => words.has(tool));
    expect([...citedTools].sort(), name).toEqual(tools.sort());
  }
});
