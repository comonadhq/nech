import { afterEach, describe, expect, test } from "bun:test";
import type {
  ConnectionSummaryDto,
  ParticipantProfileDto,
} from "@nech/contracts";
import { QueryClient } from "@tanstack/react-query";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { ConnectionsAdminClient } from "../src/components/connections-admin-client";
import {
  pickOpenedConnection,
  suggestTransport,
} from "../src/components/connections/connections-view-model";
import { MemberConnectionsClient } from "../src/components/member-connections-client";
import { ParticipantPane } from "../src/components/people/participant-pane";
import type { ProfileDraft } from "../src/components/people/profile-draft";
import {
  describeOutcome,
  describeStop,
  findQuestion,
  stopConnections,
} from "../src/components/people/stop-access";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import { createItemMemory } from "../src/lib/item-memory";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";
import { renderPage } from "./render-page";

const id = (part: number) =>
  `40000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const [ALICE, BOB, CLAUDE, GEMINI] = [id(1), id(2), id(3), id(4)];

const connection = (
  part: number,
  over: Partial<ConnectionSummaryDto> = {},
): ConnectionSummaryDto => ({
  connectionId: id(part),
  workspaceId: id(90),
  participantId: CLAUDE,
  participantDisplayName: "Claude",
  participantKind: "agent",
  ownerParticipantId: ALICE,
  transport: "mcp",
  provider: "claude",
  status: "active",
  destinationUrl: null,
  revokedAt: null,
  revokeReason: null,
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
  activeInboundSecretCount: 0,
  activeOutboundSecretCount: 0,
  ...over,
});
const revoked = {
  status: "revoked",
  revokedAt: "2026-12-26T08:00:00.000Z",
} as const;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

interface Server {
  readonly connections: Map<string, ConnectionSummaryDto>;
  readonly calls: string[];
  readonly refuses: Set<string>;
  onEnd: (ended: string) => void;
  canRead: boolean;
}

function serve(...connections: readonly ConnectionSummaryDto[]): Server {
  const server: Server = {
    connections: new Map(connections.map((one) => [one.connectionId, one])),
    calls: [],
    refuses: new Set(),
    onEnd: () => undefined,
    canRead: true,
  };
  const answer = async (input: string | URL | Request, init?: RequestInit) => {
    const { pathname } = new URL(
      input instanceof Request ? input.url : input,
      "http://nech.test",
    );
    const last = pathname.split("/").at(-1) ?? "";
    if (init?.method !== "DELETE") {
      server.calls.push("read");
      if (!server.canRead) throw new TypeError("network");
      return Response.json({ connections: [...server.connections.values()] });
    }
    const known = server.connections.get(last);
    server.calls.push(`end ${last}`);
    if (known === undefined || server.refuses.has(last))
      return new Response("{}", { status: 403 });
    server.connections.set(last, { ...known, ...revoked });
    server.onEnd(last);
    return Response.json({});
  };
  globalThis.fetch = Object.assign(answer, {
    preconnect: realFetch.preconnect,
  });
  return server;
}

const listOpen = ({ connections }: Server) =>
  [...connections.values()]
    .filter(({ status }) => status === "active")
    .map(({ connectionId }) => connectionId);

const claude = connection(30);
const codex = connection(31, { provider: "codex" });
const cursor = connection(32, { provider: "cursor" });
const gemini = connection(33, { participantId: GEMINI, provider: "gemini" });

describe("Stop its access", () => {
  test("[control:people-stop-all] a connection that the page did not know ends too, and the AI of nobody else", async () => {
    const server = serve(claude, codex, gemini);
    expect(await stopConnections("northwind", CLAUDE, [claude])).toEqual({
      kind: "stopped",
    });
    expect(listOpen(server)).toEqual([gemini.connectionId]);
    expect(server.calls).toEqual([
      `end ${claude.connectionId}`,
      "read",
      `end ${codex.connectionId}`,
      "read",
    ]);
  });

  test("[control:people-stop-all-still-open] after one more round, the person reads which app still has access", async () => {
    const server = serve(claude, codex);
    server.onEnd = (ended) => {
      if (ended === codex.connectionId)
        server.connections.set(cursor.connectionId, cursor);
    };
    const outcome = await stopConnections("northwind", CLAUDE, [claude]);
    expect(outcome).toEqual({ kind: "still_open", connections: [cursor] });
    expect(server.calls.filter((call) => call === "read")).toHaveLength(2);
    if (outcome.kind === "stopped") throw new Error("Cursor is open");
    expect(describeOutcome("Claude", outcome)).toBe(
      "Nech did not stop all of it. Claude can still read and write here through Cursor.",
    );
  });

  test("[control:people-stop-new-person] a refusal for an AI that left the list is unknown, because it can have a new person", async () => {
    serve(gemini);
    const outcome = await stopConnections("northwind", CLAUDE, [claude]);
    expect(outcome).toEqual({ kind: "new_person", connections: [claude] });
    if (outcome.kind === "stopped") throw new Error("nobody can know this");
    expect(describeOutcome("Claude", outcome)).toBe(
      "Nech does not know if the access through Claude ended. Claude can have a new person now. Then only that person or an admin can stop it.",
    );
  });

  test("[control:people-stop-not-checked] with no new list, Nech says what it ended and what it does not know", async () => {
    const server = serve(claude, codex);
    server.canRead = false;
    const outcome = await stopConnections("northwind", CLAUDE, [claude]);
    if (outcome.kind === "stopped") throw new Error("Codex is open");
    expect(describeOutcome("Claude", outcome)).toBe(
      "Nech ended the access through Claude. It does not know if Claude has access through a different app. Check your connection and try again.",
    );
    server.canRead = true;
    expect(
      await stopConnections("northwind", CLAUDE, outcome.connections),
    ).toEqual({ kind: "stopped" });
    expect(listOpen(server)).toEqual([]);
  });
});

describe("the question before it stops", () => {
  const ask = () =>
    findQuestion("northwind", { participantId: CLAUDE, name: "Claude" }, [
      claude,
    ]);

  test("[control:people-stop-question] it names each app of today and not only the apps that the page knew", async () => {
    serve(claude, codex, gemini);
    const question = await ask();
    expect(question).toEqual({ connections: [claude, codex], failure: null });
    expect(describeStop("Claude", question?.connections ?? [])).toStartWith(
      "After this, Claude cannot read or write here. This ends its access through Claude and Codex. Its messages stay.",
    );
  });

  test("[control:people-stop-question-ended] there is no question when each access ended in the meantime", async () => {
    serve({ ...claude, ...revoked });
    expect(await ask()).toBeNull();
  });

  test("[control:people-stop-question-no-answer] with no answer it names the apps that the page knows", async () => {
    serve().canRead = false;
    expect(await ask()).toEqual({ connections: [claude], failure: null });
  });

  test("[control:people-stop-question-new-person] it says at once that the AI can have a new person", async () => {
    serve(gemini);
    expect((await ask())?.failure).toContain("Claude can have a new person");
  });

  test("[control:people-stop-words] it says what comes back and what does not", () => {
    expect(describeStop("Claude", [codex])).toBe(
      "After this, Claude cannot read or write here. This ends its access through Codex. Its messages stay. You can connect the same AI again here later. A new sign-in from its app alone does not bring it back.",
    );
  });
});

const textOf = (html: string) =>
  html
    .replaceAll(/<[^>]+>/g, "|")
    .replaceAll("&#x27;", "'")
    .replaceAll(/\s*\|[|\s]*/g, "|");

function openConnections(
  connections: readonly ConnectionSummaryDto[],
  {
    address = `?agent=${CLAUDE}`,
    page: Page = MemberConnectionsClient,
    profile,
  }: {
    readonly address?: string;
    readonly page?:
      typeof MemberConnectionsClient | typeof ConnectionsAdminClient;
    readonly profile?: ParticipantProfileDto;
  } = {},
): string {
  const client = new QueryClient();
  if (profile !== undefined)
    client.setQueryData(["agent-detail", "northwind", profile.participantId], {
      participant: profile,
    });
  return textOf(
    renderPage(
      <NuqsTestingAdapter searchParams={address}>
        <Page
          workspaceSlug="northwind"
          viewerParticipantId={ALICE}
          people={[{ participantId: BOB, displayName: "Bob Member" }]}
          initialConnections={connections}
        />
      </NuqsTestingAdapter>,
      client,
    ),
  );
}

const profile = (
  over: Partial<ParticipantProfileDto> = {},
): ParticipantProfileDto => ({
  participantId: CLAUDE,
  handle: "claude",
  displayName: "Claude",
  kind: "agent",
  role: "member",
  ownerParticipantId: ALICE,
  description: null,
  capabilities: [],
  knowledgeDomains: [],
  profileRevision: 0,
  primaryProvider: "claude",
  active: true,
  ...over,
});

const SAME_AI =
  "|Claude has no access now. Connect it again here, and it stays the same AI with the same chats. After this, give it a new key or sign in from its app again.|";

describe("an AI with no access on Connections and keys", () => {
  const stopped = connection(30, revoked);

  test("[control:people-connect-again] a link to a stopped AI opens its reconnect form without creating a second AI", () => {
    const page = openConnections([stopped, gemini]);
    expect(page).toContain(SAME_AI);
    expect(page).toContain("|How it connects|");
    expect(page).toContain("|Connect it again|");
    expect(page).toContain("|Add connection|");
    expect(page).not.toContain("|Create connection|");
  });

  test("[control:people-connect-again-no-single-ai] the list opens first unless creation is requested", () => {
    const page = openConnections([gemini, stopped], { address: "" });
    expect(page).toContain("|Registered agents|");
    expect(page).not.toContain("|Create connection|");
    expect(page).not.toContain("|Connect it again|");
    for (const address of ["?new=1", "?preset=codex"]) {
      const create = openConnections([gemini, stopped], { address });
      expect(create).toContain("|Create connection|");
      expect(create.indexOf("|Create connection|")).toBeLessThan(
        create.indexOf("|Registered agents|"),
      );
    }
    expect(openConnections([])).toContain("|Create connection|");
  });

  test("[control:people-connect-again-second] an AI with a second connection that works is not stopped", () => {
    const page = openConnections([stopped, codex]);
    expect(page).toContain("|Add another connection|");
    expect(page).not.toContain("|Connect it again|");
    expect(page).not.toContain("has no access now");
  });

  test("[control:people-connect-again-admin] an admin cannot connect the AI of somebody else", () => {
    const page = openConnections(
      [connection(30, { ...revoked, ownerParticipantId: BOB })],
      { page: ConnectionsAdminClient },
    );
    expect(page).not.toContain("|Connect it again|");
    expect(page).not.toContain("has no access now");
  });

  test("[control:people-connect-again-left] an AI that left the Workspace cannot come back here", () => {
    const page = openConnections([stopped], {
      page: ConnectionsAdminClient,
      profile: profile({ active: false }),
    });
    expect(page).toContain("|Claude is not in this Workspace any more.|");
    expect(page).not.toContain("|Connect it again|");
  });

  test("[control:people-connect-again-opens-active] the page opens the connection that works before one that ended", () => {
    const pick = (own: readonly ConnectionSummaryDto[]) =>
      pickOpenedConnection([gemini, ...own], CLAUDE)?.connectionId;
    expect(pick([stopped, codex])).toBe(codex.connectionId);
    expect(pick([stopped, connection(29, revoked)])).toBe(stopped.connectionId);
    expect(pick([])).toBeUndefined();
    expect(pickOpenedConnection([gemini], null)).toBeUndefined();
  });

  test("[control:people-connect-again-transport] it comes back the way it connected before, and a second connection takes a different way", () => {
    expect(suggestTransport("mcp", true)).toBe("mcp");
    expect(suggestTransport("rest", true)).toBe("rest");
    expect(suggestTransport("mcp", false)).toBe("rest");
    expect(suggestTransport("rest", false)).toBe("mcp");
  });
});

const VIEW: WorkspaceShellView = {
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
    profileRevision: 0,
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
  messages: [],
  nextBeforeSequence: null,
  memberships: [],
};

function openPane(
  connections: readonly ConnectionSummaryDto[],
  slugs: readonly string[],
): string {
  const client = new QueryClient();
  client.setQueryData(["agent-detail", "northwind", CLAUDE], {
    participant: profile(),
  });
  client.setQueryData(["oversight", "northwind", "of-one-ai", CLAUDE], {
    conversations: slugs.map((slug, place) => ({
      conversationId: id(20 + place),
      workspaceId: id(90),
      kind: "public_channel",
      slug,
      name: slug,
      purpose: null,
      archivedAt: null,
      lastSequence: "4",
      lastMessageAt: null,
      createdAt: "2026-12-20T07:00:00.000Z",
      updatedAt: "2026-12-26T07:00:00.000Z",
      accessScope: "member",
      ownedAgentParticipantIds: [CLAUDE],
      members: [],
      latestMessagePreview: null,
    })),
    hasMore: false,
    nextCursor: null,
  });
  return textOf(
    renderPage(
      <WorkspaceChromeProvider
        value={{
          workspaceSlug: "northwind",
          status: "unavailable",
          outcome: { kind: "not_found" },
        }}
      >
        <ParticipantPane
          view={VIEW}
          headingRef={null}
          nowMs={Date.parse("2026-12-26T09:00:00.000Z")}
          hrefOf={() => "?open"}
          onOpen={() => undefined}
          onClose={() => undefined}
          onNews={() => undefined}
          onChanged={async () => undefined}
          participantId={CLAUDE}
          drafts={createItemMemory<ProfileDraft>()}
          person={null}
          ai={null}
          trouble={null}
          tasks={null}
          connections={connections}
        />
      </WorkspaceChromeProvider>,
      client,
    ),
  );
}

describe("the chats of an own AI with no access", () => {
  const stopped = [connection(30, revoked), connection(31, revoked)];

  test("[control:people-stopped-chats] it was in its chats and reads none of them", () => {
    const pane = openPane(stopped, ["office", "sales"]);
    expect(pane).toContain("|It was in|2 chats|#office|#sales|");
    expect(pane).not.toContain("|Reads|");
    expect(pane).not.toContain("|Set up|");
    expect(pane).not.toContain("Update instructions");
    expect(openPane(stopped, [])).toContain("|It was in no chat.|");
  });

  test("[control:people-stopped-chats-one-works] it still reads them with one connection that works", () => {
    const pane = openPane([connection(30, revoked), codex], ["office"]);
    expect(pane).toContain("|Reads|1 chat|#office|");
    expect(pane).not.toContain("It was in");
    expect(openPane([], ["office"])).toContain("|Reads|1 chat|#office|");
  });
});
