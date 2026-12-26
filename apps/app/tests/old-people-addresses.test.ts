import { describe, expect, spyOn, test } from "bun:test";
import type { ConnectionSummaryDto } from "@nech/contracts";
import { QueryClient } from "@tanstack/react-query";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { createElement } from "react";
import CommunicationsPage from "../src/app/w/[workspaceSlug]/communications/page";
import ConnectionsPage from "../src/app/w/[workspaceSlug]/connections/page";
import ContactsPage from "../src/app/w/[workspaceSlug]/contacts/page";
import { findAgentConnections } from "../src/components/connections/connections-view-model";
import { ConnectionsAdminClient } from "../src/components/connections-admin-client";
import { CommunicationsListClient } from "../src/components/oversight/communications-list-client";
import { sanitizeReturnUrl } from "../src/lib/return-url";
import * as shell from "../src/lib/workspace-shell";
import { renderPage } from "./render-page";

const id = (n: number) =>
  `abcdef12-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CODEX = id(1);
const CLAUDE = id(2);

describe("the address after a sign-in", () => {
  test.each([
    ["/contacts", "/agents?show=guests"],
    ["/contacts?tab=limits", "/agents?show=guests"],
    ["/agents", "/agents"],
    [`/agents?participantId=${CODEX.toUpperCase()}`, null],
    [`/agents?participantId=${CODEX}`, "same"],
    ["/agents?panel=links", "same"],
    ["/agents?show=guests&only=needs_you&about=VAT+%26+tax", "same"],
    ["/agents?show=yours&about=CI%2FCD..+and+more", "same"],
    [`/connections?tab=deliveries&agent=${CODEX}`, "same"],
    ["/connections?tab=held", "same"],
    [`/communications?kind=dm&agent=${CODEX}&includeMine=true`, "same"],
    [`/communications/${id(7)}?tab=memory`, "same"],
    [`/communications/${id(7)}?thread=${id(8)}&message=${id(9)}`, "same"],
  ])(
    "[control:b17-old-people-addresses] %s opens the same thing as before",
    (address, expected) => {
      const kept =
        expected === "same"
          ? address
          : (expected ?? `/agents?participantId=${CODEX}`);
      expect(sanitizeReturnUrl(`/w/team${address}`)).toBe(`/w/team${kept}`);
      expect(sanitizeReturnUrl(`/w/team${kept}`)).toBe(`/w/team${kept}`);
    },
  );

  test.each([
    ["/agents?participantId=//evil.example&panel=other&show=all", "/agents"],
    [`/agents?participantId=${CODEX}&participantId=${CLAUDE}`, "/agents"],
    ["/agents?only=every&next=https://evil.example&token=x", "/agents"],
    ["/connections?agent=bad&tab=other&secret=x", "/connections"],
    ["/communications?includeMine=1&agent=bad&kind=x", "/communications"],
  ])(
    "[control:b17-people-hostile-address] %s loses each wrong value",
    (address, kept) => {
      expect(sanitizeReturnUrl(`/w/team${address}`)).toBe(`/w/team${kept}`);
    },
  );

  test.each([
    "/w/team/agents/../../evil?about=x",
    "/w/team/%2e%2e/agents?about=x",
    "/w/team/agents%2f..?about=x",
    "//evil.example/w/team/agents?about=x",
    "/w/team/agents?about=\\evil",
  ])("[control:b17-people-hostile-path] %s opens the first page", (address) => {
    expect(sanitizeReturnUrl(address)).toBe("/");
  });

  test("[control:b17-people-long-topic] a topic keeps its first 80 characters and never becomes an address", () => {
    const kept = sanitizeReturnUrl(
      `/w/team/agents?about=${encodeURIComponent("//evil.example/")}${"a".repeat(90)}`,
    );
    const { origin, pathname, searchParams } = new URL(
      kept,
      "http://nech.local",
    );
    expect([origin, pathname]).toEqual(["http://nech.local", "/w/team/agents"]);
    expect(searchParams.get("about")).toBe(`//evil.example/${"a".repeat(65)}`);
  });
});

async function findRedirect(page: Promise<unknown>): Promise<string> {
  try {
    await page;
  } catch (error) {
    const digest =
      typeof error === "object" && error !== null && "digest" in error
        ? String(error.digest)
        : "";
    const [kind, , target] = digest.split(";");
    if (kind === "NEXT_REDIRECT" && target !== undefined) return target;
    throw error;
  }
  throw new Error("The page opened with no redirect.");
}

describe("a person with no session", () => {
  const params = Promise.resolve({ workspaceSlug: "team" });
  const signInTo = (address: string) =>
    `/login?next=${encodeURIComponent(`/w/team${address}`)}`;

  test("[control:b17-people-sign-in] keeps the place on each page behind People and AI", async () => {
    const chrome = spyOn(shell, "loadWorkspaceChrome").mockResolvedValue({
      kind: "unauthenticated",
    });
    try {
      expect(await findRedirect(ContactsPage({ params }))).toBe(
        "/w/team/agents?show=guests",
      );
      expect(
        await findRedirect(
          ConnectionsPage({
            params,
            searchParams: Promise.resolve({ tab: "deliveries", agent: CODEX }),
          }),
        ),
      ).toBe(signInTo(`/connections?tab=deliveries&agent=${CODEX}`));
      expect(await findRedirect(ConnectionsPage({ params }))).toBe(
        signInTo("/connections"),
      );
      expect(
        await findRedirect(
          CommunicationsPage({
            params,
            searchParams: Promise.resolve({ includeMine: "true" }),
          }),
        ),
      ).toBe(signInTo("/communications?includeMine=true"));
    } finally {
      chrome.mockRestore();
    }
  });
});

const connection = (
  n: number,
  participantId: string,
  status: ConnectionSummaryDto["status"] = "active",
): ConnectionSummaryDto => ({
  connectionId: id(n),
  workspaceId: id(99),
  participantId,
  participantDisplayName: participantId === CODEX ? "Codex" : "Claude",
  participantKind: "agent",
  ownerParticipantId: id(50),
  transport: "webhook",
  provider: "codex",
  status,
  destinationUrl: `https://hooks.example.com/${n}`,
  activeInboundSecretCount: 0,
  activeOutboundSecretCount: 1,
  createdAt: "2026-12-24T10:00:00.000Z",
  updatedAt: "2026-12-24T10:00:00.000Z",
  revokedAt: null,
  revokeReason: null,
});

function openConnections(
  address: string,
  connections: readonly ConnectionSummaryDto[],
) {
  const client = new QueryClient();
  const html = renderPage(
    createElement(
      NuqsTestingAdapter,
      { searchParams: address },
      createElement(ConnectionsAdminClient, {
        workspaceSlug: "team",
        viewerParticipantId: id(50),
        people: [],
        initialConnections: connections,
      }),
    ),
    client,
  );
  const lastOf = (name: string) =>
    client
      .getQueryCache()
      .find({ queryKey: [name], exact: false })
      ?.queryKey.at(-1);
  return {
    html,
    selected: lastOf("admin-connection-credentials"),
    deliveriesOf: lastOf("admin-deliveries"),
  };
}

describe("the page Connections and keys for one AI", () => {
  const list = [connection(10, CLAUDE), connection(11, CODEX)];

  test("[control:b17-connections-agent] the AI of the address is selected, with its own webhook address and the way back to it", () => {
    const { html, selected } = openConnections(
      `?agent=${CODEX.toUpperCase()}`,
      list,
    );
    expect(selected).toBe(id(11));
    expect(html).toContain('value="https://hooks.example.com/11"');
    expect(html).not.toContain('value="https://hooks.example.com/10"');
    expect(html).toContain(`href="/w/team/agents?participantId=${CODEX}"`);
  });

  test.each(["", "?agent=wrong", `?agent=${id(77)}`])(
    "[control:b17-connections-unknown-agent] the address %p selects the first connection as before",
    (address) => {
      const { html, selected } = openConnections(address, list);
      expect(selected).toBe(id(10));
      expect(html).toContain('value="https://hooks.example.com/10"');
      expect(html).toContain('href="/w/team/agents"');
    },
  );

  test.each([
    ["one active connection", [connection(11, CODEX)], id(11)],
    [
      "one active and one that ended",
      [connection(12, CODEX, "revoked"), connection(11, CODEX)],
      id(11),
    ],
    [
      "two active connections",
      [connection(12, CODEX), connection(11, CODEX)],
      "all",
    ],
    ["no active connection", [connection(12, CODEX, "revoked")], "all"],
  ])(
    "[control:b17-deliveries-agent] an AI with %s opens the messages of a filter that hides nothing it can send again",
    (_case, own, deliveriesOf) => {
      expect(
        openConnections(`?tab=deliveries&agent=${CODEX}`, [
          connection(10, CLAUDE),
          ...own,
        ]).deliveriesOf,
      ).toBe(deliveriesOf);
    },
  );

  test("[control:b17-first-connection] the first connection of the AI comes from the order of the list", () => {
    expect(findAgentConnections(list, null)).toBeNull();
    expect(
      findAgentConnections([connection(12, CODEX, "revoked"), ...list], CODEX),
    ).toEqual({
      agentId: CODEX,
      first: connection(12, CODEX, "revoked"),
      onlyActiveId: id(11),
    });
  });
});

describe("the page AI to AI", () => {
  const open = (address: string, isOwner: boolean) =>
    renderPage(
      createElement(
        NuqsTestingAdapter,
        { searchParams: address },
        createElement(CommunicationsListClient, {
          workspaceSlug: "team",
          ownedAgents: isOwner
            ? [
                {
                  participantId: CODEX,
                  workspaceId: id(99),
                  handle: "codex",
                  displayName: "Codex",
                  kind: "agent",
                  role: "member",
                  active: true,
                  ownerParticipantId: id(50),
                  description: null,
                  capabilities: [],
                  knowledgeDomains: [],
                  profileRevision: 0,
                },
              ]
            : [],
          initialList: { conversations: [], hasMore: false, nextCursor: null },
        }),
      ),
    );
  const backOf = (html: string) =>
    /href="([^"]+)"[^>]*>(?:<svg.*?<\/svg>)?<span>Back to People and AI/.exec(
      html,
    )?.[1];

  test("[control:b17-ai-to-ai-back] the way back opens the own AI of the filter, and else the list", () => {
    expect(backOf(open("", true))).toBe("/w/team/agents");
    expect(backOf(open(`?agent=${CODEX}`, true))).toBe(
      `/w/team/agents?participantId=${CODEX}`,
    );
    expect(backOf(open(`?agent=${CLAUDE}`, true))).toBe("/w/team/agents");
  });

  test("[control:b17-ai-to-ai-no-ai] a person with no AI goes to the page that connects one", () => {
    const html = open("", false);
    expect(html).toContain("Open People and AI");
    expect(html).not.toContain("/w/team/connections");
  });
});
