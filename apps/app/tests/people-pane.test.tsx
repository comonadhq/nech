import { afterEach, describe, expect, test } from "bun:test";
import type {
  ConnectionSummaryDto,
  OversightListConversationsResponseDto,
  ParticipantProfileDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { parseUpdateParticipantProfileCommand } from "@nech/domain";
import { QueryClient } from "@tanstack/react-query";
import { Effect } from "effect";
import type * as React from "react";
import {
  listReadChats,
  nameTalk,
  pickTalks,
} from "../src/lib/ai-pane-integrations-model";
import { nameWorksThrough } from "../src/components/people/ai-pane-content";
import { describeTrouble } from "../src/components/people/ai-pane-trouble";
import { ASK_PURPOSE, sendQuestion } from "../src/components/people/ask-send";
import { ParticipantPane } from "../src/components/people/participant-pane";
import {
  askKeyOf,
  cleanProfileDraft,
  EMPTY_ASK,
  findProfileProblems,
  hasTyped,
  isSavedIn,
  loadNewerProfile,
  settleConflict,
  startProfileDraft,
  takeSavedValue,
  type ProfileDraft,
} from "../src/components/people/profile-draft";
import { findProfileRights } from "../src/components/people/profile-head";
import { saveProfile } from "../src/components/people/profile-save";
import {
  describeOutcome,
  stopConnections,
} from "../src/components/people/stop-access";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import { createItemMemory } from "../src/lib/item-memory";
import {
  buildProfilePatch,
  parseAskKnowledgeInput,
} from "../src/lib/m5-client-model";
import type { DirectoryRow } from "../src/lib/people-directory-model";
import { buildWorkQuery, NO_WORK_FILTERS } from "../src/lib/work-address";
import type { WorkPageDto } from "../src/lib/work-words";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";
import { renderPage } from "./render-page";

const NOW = Date.parse("2026-12-26T09:00:00.000Z");
const id = (part: number) =>
  `40000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const [ALICE, MAYA, CLAUDE, GEMINI, SHOP] = [id(1), id(2), id(3), id(4), id(5)];
const [OFFICE, WAGES, TALK, DIRECT] = [id(20), id(21), id(22), id(23)];
const QUESTION = id(40);
const LEFT = id(6);

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

interface Call {
  readonly path: string;
  readonly method: string;
  readonly body: unknown;
}

function answerWith(respond: (call: Call) => Response | "no answer"): Call[] {
  const calls: Call[] = [];
  const stub = async (input: string | URL | Request, init?: RequestInit) => {
    const body: unknown =
      typeof init?.body === "string" ? JSON.parse(init.body) : null;
    const call = {
      path: new URL(
        input instanceof Request ? input.url : input,
        "http://nech.test",
      ).pathname.replace("/api/workspaces/northwind", ""),
      method: init?.method ?? "GET",
      body,
    };
    calls.push(call);
    const answer = respond(call);
    if (answer === "no answer") throw new TypeError("network");
    return answer;
  };
  globalThis.fetch = Object.assign(stub, { preconnect: realFetch.preconnect });
  return calls;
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
  description: "I know the offers.",
  capabilities: ["invoices"],
  knowledgeDomains: ["offers", "late-parcels"],
  profileRevision: 3,
  primaryProvider: "claude",
  active: true,
  ...over,
});

const person = (
  participantId: string,
  displayName: string,
): WorkspaceShellParticipantDto => ({
  participantId,
  displayName,
  handle: displayName.split(" ")[0]?.toLowerCase() ?? "",
  kind: "human",
  role: "member",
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
  participants: [person(ALICE, "Alice Morgan"), person(MAYA, "Maya Ortiz")],
  activeChannel: null,
  activeConversation: null,
  messages: [],
  nextBeforeSequence: null,
  memberships: [],
};
const ADMIN = {
  ...VIEW.viewer,
  role: "admin",
  canManageWorkspace: true,
} as const;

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

type Chat = OversightListConversationsResponseDto["conversations"][number];
const member = (
  participantId: string,
  displayName: string,
  kind: Chat["members"][number]["kind"],
): Chat["members"][number] => ({
  participantId,
  displayName,
  handle: displayName.toLowerCase(),
  kind,
  workspaceRole: "member",
  conversationRole: "member",
  active: true,
  ownerParticipantId: null,
});
const chat = (conversationId: string, over: Partial<Chat> = {}): Chat => ({
  conversationId,
  workspaceId: id(90),
  kind: "dm",
  slug: null,
  name: null,
  purpose: null,
  archivedAt: null,
  lastSequence: "4",
  lastMessageAt: "2026-12-26T07:00:00.000Z",
  createdAt: "2026-12-20T07:00:00.000Z",
  updatedAt: "2026-12-26T07:00:00.000Z",
  accessScope: "agent_owner",
  ownedAgentParticipantIds: [CLAUDE],
  members: [
    member(CLAUDE, "Claude", "agent"),
    member(GEMINI, "Gemini", "agent"),
  ],
  latestMessagePreview: null,
  ...over,
});
const CHATS = [
  chat(TALK),
  chat(DIRECT, {
    accessScope: "member",
    members: [
      member(CLAUDE, "Claude", "agent"),
      member(ALICE, "Alice Morgan", "human"),
    ],
  }),
  chat(id(24), {
    members: [
      member(CLAUDE, "Claude", "agent"),
      member(MAYA, "Maya Ortiz", "human"),
    ],
  }),
  chat(OFFICE, { kind: "public_channel", slug: "office" }),
  chat(WAGES, { kind: "private_channel", slug: "wages", name: "Wages" }),
];

const NO_WORK: WorkPageDto = {
  observedAt: "2026-12-26T09:00:00.000Z",
  groups: [],
  numbers: { waiting: 0, inHands: 0, openToClaim: 0, fits: 0 },
  stateCounts: {
    needs_you: 0,
    in_progress: 0,
    silent: 0,
    waits_for_others: 0,
    not_started: 0,
    finished: 0,
    closed: 0,
    declined: 0,
    failed: 0,
    cancelled: 0,
    expired: 0,
  },
  openCounts: null,
  hasMoreOpenItems: false,
};

function showPane(
  shown: ParticipantProfileDto,
  over: Partial<React.ComponentProps<typeof ParticipantPane>> = {},
): string {
  const client = new QueryClient();
  const { participantId } = shown;
  const seed = (key: readonly string[], data: unknown) =>
    client.setQueryData(key, data);
  seed(["agent-detail", "northwind", participantId], { participant: shown });
  const three = 3;
  const work = buildWorkQuery(
    { ...NO_WORK_FILTERS, holder: participantId },
    {
      needs_you: three,
      in_progress: three,
      silent: three,
      waits_for_others: three,
      not_started: three,
      finished: 0,
      closed: 0,
    },
  );
  seed(["work", "northwind", work], {
    page: NO_WORK,
    tookMs: 1,
    clockOffsetMs: 0,
  });
  client.setQueryData(["oversight", "northwind", "of-one-ai", participantId], {
    conversations: CHATS,
    hasMore: false,
    nextCursor: null,
  });
  client.setQueryData(["work-chats", "northwind", participantId], {
    conversations: [
      {
        conversationId: OFFICE,
        kind: "public_channel",
        channelSlug: "office",
        channelName: "Office",
        archived: false,
      },
    ],
  });
  return renderPage(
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
        nowMs={NOW}
        hrefOf={() => "?open"}
        onOpen={() => undefined}
        onClose={() => undefined}
        onNews={() => undefined}
        onChanged={async () => undefined}
        participantId={participantId}
        drafts={createItemMemory<ProfileDraft>()}
        person={null}
        ai={null}
        trouble={null}
        tasks={null}
        connections={[]}
        {...over}
      />
    </WorkspaceChromeProvider>,
    client,
  );
}

const textOf = (html: string) =>
  html
    .replaceAll(/<[^>]+>/g, "|")
    .replaceAll("&#x27;", "'")
    .replaceAll(/\|+/g, "|");

describe("what the pane shows", () => {
  test("[control:people-own-pane] the own AI shows its parts in one order, and the button to stop it is the last one", () => {
    const text = textOf(showPane(profile(), { connections: [connection(30)] }));
    const places = [
      "|Your AI|",
      "|Claude|",
      "|Others can ask it about|",
      "|I know the offers.|",
      "|late parcels|",
      "|Change what others can ask|",
      "|Let it look into Nech by itself|",
      "|Open tasks|",
      "|Talks with other AIs|",
      "|Reads|",
      "|Stop its access|",
      "|This goes into your chat with Claude.|",
    ].map((part) => text.indexOf(part));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  test("[control:people-own-pane-topic] a topic is a link to everybody who knows it", () => {
    expect(showPane(profile())).toContain(
      'href="/w/northwind/agents?about=late+parcels"',
    );
  });

  test("[control:people-other-pane] an AI of somebody else shows its person and no action of the owner", () => {
    const text = textOf(
      showPane(
        profile({
          participantId: GEMINI,
          displayName: "Gemini",
          ownerParticipantId: MAYA,
          primaryProvider: "gemini",
        }),
        { connections: [connection(31, { participantId: GEMINI })] },
      ),
    );
    expect(text).toContain("|Gemini, Maya Ortiz|");
    expect(text).toContain("|In 1 chat with you|");
    expect(text).toContain("|#office|");
    expect(text).toContain("|Gemini and Maya Ortiz can read this.|");
    for (const absent of [
      "Stop its access",
      "Change what others can ask",
      "Talks with other AIs",
      "More actions",
    ])
      expect(text).not.toContain(absent);
  });

  test("[control:people-you-pane] an empty own profile asks for a text, and nobody can write to themselves", () => {
    const html = showPane(
      profile({
        participantId: ALICE,
        kind: "human",
        displayName: "Alice Morgan",
        ownerParticipantId: null,
        description: null,
        capabilities: [],
        knowledgeDomains: [],
      }),
    );
    expect(textOf(html)).toContain("|Say what others can ask you.|");
    expect(html).toContain('aria-label="Edit what others can ask you"');
    expect(html).not.toContain("ask-field");
    expect(html).not.toContain("Open in chat");
  });

  test("[control:people-gone-pane] an old link to an AI that left still opens it, and nothing can be sent to it", () => {
    const html = showPane(profile({ active: false }), {
      connections: [connection(30)],
    });
    expect(textOf(html)).toContain("|Not in this Workspace any more.|");
    expect(textOf(html)).toContain("|I know the offers.|");
    for (const absent of ["ask-field", "Open in chat", "Stop its access"])
      expect(html).not.toContain(absent);
  });

  test("[control:people-no-access] an AI with no open connection says how it comes back, and a list that Nech could not read says nothing", () => {
    const stopped = showPane(profile(), {
      connections: [connection(30, { status: "revoked" })],
    });
    expect(textOf(stopped)).toContain("|It has no access now.|");
    expect(stopped).toContain(`/w/northwind/connections?agent=${CLAUDE}`);
    expect(stopped).not.toContain("Stop its access");
    const unknown = showPane(profile(), { connections: [] });
    expect(unknown).not.toContain("no access");
    expect(unknown).not.toContain("Stop its access");
  });

  const row = (over: Partial<DirectoryRow> = {}): DirectoryRow => ({
    participantId: CLAUDE,
    participantKind: "agent",
    primaryProvider: "claude",
    handle: "claude",
    name: "Claude",
    ownerParticipantId: ALICE,
    personName: "Alice Morgan",
    description: null,
    topics: [],
    kind: "App",
    worksThrough: [],
    state: "quiet",
    openRequestCount: 0,
    lastMessageAt: null,
    invitedById: null,
    invitedByName: null,
    searchText: "",
    ...over,
  });
  const NO_ACCESS = "It has no access now, so it cannot read a question.";

  test("[control:people-ask-nobody] nobody can send a question to an AI that has no access, and one sentence says why", () => {
    const ofMaya = profile({ ownerParticipantId: MAYA });
    const ofRow = { ownerParticipantId: MAYA, personName: "Maya Ortiz" };
    const stopped = showPane(ofMaya, { ai: row(ofRow) });
    expect(textOf(stopped)).toContain(`|${NO_ACCESS}|`);
    expect(stopped).not.toContain("ask-field");
    for (const canRead of [
      { ai: row({ ...ofRow, worksThrough: ["Codex"] }) },
      { ai: null },
    ]) {
      const html = showPane(ofMaya, canRead);
      expect(html).toContain("ask-field");
      expect(html).not.toContain(NO_ACCESS);
    }
    const service = showPane(profile({ kind: "service" }), {
      ai: row({ participantKind: "service", kind: "Service" }),
    });
    expect(service).toContain("ask-field");
    expect(service).not.toContain(NO_ACCESS);
  });

  test("[control:people-ask-nobody-own] the person of the AI reads one time that it has no access", () => {
    const stopped = showPane(profile(), {
      ai: row(),
      trouble: { kind: "stopped", text: "no access" },
      connections: [connection(30, { status: "revoked" })],
    });
    expect(stopped.split("It has no access now").length - 1).toBe(1);
    expect(stopped).not.toContain("ask-field");
    const neverConnected = showPane(profile(), { ai: row() });
    expect(textOf(neverConnected)).toContain(`|${NO_ACCESS}|`);
  });

  test("[control:people-role] the head of a person says who is an owner or an admin of the Workspace", () => {
    const headOf = (over: Partial<ParticipantProfileDto>) =>
      textOf(
        showPane(
          profile({
            participantId: MAYA,
            handle: "maya",
            kind: "human",
            displayName: "Maya Ortiz",
            ownerParticipantId: null,
            ...over,
          }),
        ),
      );
    expect(headOf({ role: "owner" })).toContain(
      "|@maya|owner of this Workspace|",
    );
    expect(headOf({ role: "admin" })).toContain(
      "|@maya|admin of this Workspace|",
    );
    for (const nothing of [
      headOf({ role: "member" }),
      headOf({ role: "owner", active: false }),
      textOf(showPane(profile({ role: "admin" }))),
    ])
      expect(nothing).not.toContain("of this Workspace|");
  });

  test("[control:people-guest-unseen] the pane of a guest that the list does not have says who sees more, or that Nech could not read it", () => {
    const guest = profile({
      participantId: SHOP,
      kind: "external_contact",
      role: "contact",
      displayName: "Northwind Bot",
      ownerParticipantId: null,
    });
    const unseen = textOf(showPane(guest));
    expect(unseen).toContain("|The person who manages its channel sees more.|");
    expect(unseen).not.toContain("Try again");
    const failed = textOf(
      showPane(guest, {
        guestRead: { kind: "failed", onRetry: () => undefined },
      }),
    );
    expect(failed).toContain("|Nech could not read this guest. |Try again|");
    expect(failed).not.toContain("sees more");
  });

  test("[control:people-draft-stays] a half-written text is there again when the person comes back", () => {
    const drafts = createItemMemory<ProfileDraft>();
    drafts.write(askKeyOf(CLAUDE), {
      ...EMPTY_ASK,
      text: "Which offer did Acme take?",
    });
    expect(showPane(profile(), { drafts })).toContain(
      ">Which offer did Acme take?</textarea>",
    );
    drafts.write(CLAUDE, {
      ...startProfileDraft("name", profile()),
      edited: profile({ displayName: "Offers" }),
    });
    const form = showPane(profile(), { drafts });
    expect(form).toContain('value="Offers"');
    expect(form).not.toContain("ask-field");
    expect(drafts.read(askKeyOf(CLAUDE))).toMatchObject({
      text: "Which offer did Acme take?",
    });
  });
});

describe("who can do what", () => {
  const service = profile({ participantId: SHOP, kind: "service" });
  const maya = profile({ ownerParticipantId: MAYA });
  test.each([
    ["the person of an AI", profile(), VIEW.viewer, "write rename see act"],
    ["a member at the AI of others", maya, VIEW.viewer, "write"],
    ["an admin at the AI of others", maya, ADMIN, "write rename edit see"],
    ["an admin at a service", service, ADMIN, "write rename edit see act"],
    ["a member at a service", service, VIEW.viewer, "write"],
    ["an admin at an AI that left", profile({ active: false }), ADMIN, "see"],
    [
      "a person who can start no direct chat",
      maya,
      { ...VIEW.viewer, canCreateDm: false },
      "",
    ],
  ] as const)("[control:people-rights] %s", (_, shown, viewer, expected) => {
    const rights = findProfileRights(shown, viewer);
    expect(
      [
        rights.mayWrite && "write",
        rights.mayRename && "rename",
        rights.mayEdit && "edit",
        rights.seesConnections && "see",
        rights.actsForIt && "act",
      ]
        .filter(Boolean)
        .join(" "),
    ).toBe(expected);
  });

  test("[control:people-ask-readers] the line names the chat, or the person who can read with their AI", () => {
    const gemini = {
      ...profile({ participantId: GEMINI, displayName: "Gemini" }),
      ownerParticipantId: MAYA,
    };
    const lineOf = (shown: ParticipantProfileDto) =>
      />([^<]*(?:read this|your chat with)[^<]*)</.exec(showPane(shown))?.[1];
    expect(lineOf(gemini)).toBe("Gemini and Maya Ortiz can read this.");
    expect(lineOf({ ...gemini, ownerParticipantId: LEFT })).toBe(
      "Gemini can read this.",
    );
    expect(lineOf({ ...gemini, ownerParticipantId: ALICE })).toBe(
      "This goes into your chat with Gemini.",
    );
    expect(
      lineOf(
        profile({
          participantId: MAYA,
          kind: "human",
          displayName: "Maya Ortiz",
          ownerParticipantId: null,
        }),
      ),
    ).toBe("This goes into your chat with Maya Ortiz.");
  });
});

describe("the chats of an own AI", () => {
  const nameOf = ({ displayName }: { readonly displayName: string }) =>
    displayName;

  test("[control:people-private-chat-pane] the name of a private channel shows only to a person who is in it", () => {
    const read = listReadChats(
      CHATS,
      CLAUDE,
      "northwind",
      nameOf,
      VIEW.channels,
    );
    expect(read.direct.map(({ label }) => label)).toEqual([
      "Gemini",
      "Alice Morgan",
      "Maya Ortiz",
    ]);
    expect(read.channels).toMatchObject([
      {
        label: "#office",
        href: `/w/northwind/communications/${OFFICE}`,
        badge: null,
        setup: null,
      },
    ]);
    expect(read.hiddenCount).toBe(1);
    expect(JSON.stringify(read)).not.toContain("wages");
    const inside = listReadChats(
      [
        chat(WAGES, {
          kind: "private_channel",
          slug: "wages",
          accessScope: "member",
        }),
      ],
      CLAUDE,
      "northwind",
      nameOf,
      VIEW.channels,
    );
    expect(inside.channels).toMatchObject([
      { id: WAGES, label: "#wages", href: "/w/northwind/channels/wages" },
    ]);
  });

  test("[control:people-talks] a talk with another AI is a direct chat that the person is not in", () => {
    expect(
      pickTalks(CHATS, CLAUDE).map(({ conversationId }) => conversationId),
    ).toEqual([TALK]);
    const group = chat(TALK, {
      members: [
        member(CLAUDE, "Claude", "agent"),
        ...["Gemini", "Codex", "Copilot", "Cursor"].map((name, place) =>
          member(id(70 + place), name, "agent"),
        ),
      ],
    });
    expect(nameTalk(group, CLAUDE, nameOf)).toBe("Gemini, Codex and 2 more");
  });

  test("[control:people-through] the app shows only when the name does not say it", () => {
    const through = (worksThrough: DirectoryRow["worksThrough"]) =>
      nameWorksThrough(profile(), { worksThrough });
    expect(through(["Claude"])).toBeNull();
    expect(through(["Custom"])).toBeNull();
    expect(through(["Claude", "Codex"])).toBe("through Claude and Codex");
  });
});

describe("trouble and access", () => {
  test("[control:people-trouble-step] each trouble has its next step", () => {
    expect(
      describeTrouble({ kind: "not_sent", text: "3 wake-ups failed" }, [
        connection(30),
      ]),
    ).toEqual({
      text: "It did not hear about some messages: 3 wake-ups failed.",
      step: "Look at them",
      search: "tab=deliveries&",
    });
    expect(
      describeTrouble({ kind: "access_ended", text: "connect it again" }, [
        connection(30, { revokeReason: "agent_owner_changed" }),
      ]),
    ).toEqual({
      text: "Its access ended when it got a new person.",
      step: "Connect it again",
      search: "",
    });
    expect(describeTrouble(null, [connection(30)])).toBeNull();
  });

  const both = [connection(30), connection(31, { provider: "codex" })];
  const ended = both.map((one) => ({ ...one, status: "revoked" }));

  test("[control:people-stop-access] each connection ends one time, one after the other", async () => {
    const calls = answerWith(({ method }) =>
      Response.json(method === "GET" ? { connections: ended } : {}),
    );
    expect(await stopConnections("northwind", CLAUDE, both)).toEqual({
      kind: "stopped",
    });
    expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      `DELETE /connections/${id(30)}`,
      `DELETE /connections/${id(31)}`,
      "GET /connections",
    ]);
  });

  test("[control:people-stop-access-partial] after a partial failure the person reads which app still has access", async () => {
    answerWith(({ method, path }) =>
      method === "GET"
        ? Response.json({
            connections: [{ ...both[0], status: "revoked" }, both[1]],
          })
        : path.endsWith(id(31))
          ? new Response("{}", { status: 500 })
          : Response.json({}),
    );
    const outcome = await stopConnections("northwind", CLAUDE, both);
    if (outcome.kind === "stopped") throw new Error("nothing is open");
    expect(outcome.connections.map(({ provider }) => provider)).toEqual([
      "codex",
    ]);
    expect(describeOutcome("Claude", outcome)).toBe(
      "Nech did not stop all of it. Claude can still read and write here through Codex.",
    );
  });

  test("[control:people-stop-access-lost-answer] a lost answer is no failure when the access ended, and it stays unknown when Nech cannot look", async () => {
    answerWith(({ method }) =>
      method === "GET" ? Response.json({ connections: ended }) : "no answer",
    );
    expect((await stopConnections("northwind", CLAUDE, both)).kind).toBe(
      "stopped",
    );
    answerWith(() => "no answer");
    const outcome = await stopConnections("northwind", CLAUDE, both);
    if (outcome.kind === "stopped") throw new Error("nobody can know this");
    expect(describeOutcome("Claude", outcome)).toBe(
      "Nech does not know if the access through Claude and Codex ended. Check your connection and try again.",
    );
  });
});

describe("a question from the pane", () => {
  const ask = () =>
    sendQuestion({
      workspaceSlug: "northwind",
      recipient: profile(),
      question: "Which offer did Acme take?",
      key: "key-1",
    });
  const openChat = ({ path }: Call) =>
    path === "/direct-messages"
      ? Response.json({ conversationId: DIRECT })
      : null;

  test("[control:people-ask] the question goes into the direct chat in a form that the contract takes", async () => {
    const calls = answerWith(
      (call) =>
        openChat(call) ??
        Response.json({
          messageId: id(41),
          sequence: "7",
          replayed: false,
          request: {
            id: QUESTION,
            conversationId: DIRECT,
            correlationId: QUESTION,
            requesterParticipantId: ALICE,
            recipientParticipantId: CLAUDE,
            originMessageId: id(41),
            status: "open",
            question: "Which offer did Acme take?",
            purpose: ASK_PURPOSE,
            domains: [],
            persistencePreference: "none",
            followUpAllowed: true,
            sourcesRequested: true,
            overdue: false,
            responseOutcome: null,
            terminalAt: null,
            createdAt: "2026-12-26T09:00:00.000Z",
            updatedAt: "2026-12-26T09:00:00.000Z",
            expiresAt: "2026-12-27T09:00:00.000Z",
            expiryTrigger: null,
          },
        }),
    );
    expect(await ask()).toEqual({
      kind: "sent",
      knowledgeRequestId: QUESTION,
    });
    expect(calls[0]?.body).toEqual({ participantIds: [CLAUDE] });
    expect(parseAskKnowledgeInput(calls[1]?.body)).toEqual({
      conversationId: DIRECT,
      recipientParticipantId: CLAUDE,
      question: "Which offer did Acme take?",
      purpose: "Asked in People and AI",
      domains: [],
      sourcesRequested: true,
      followUpAllowed: true,
      persistencePreference: "none",
      idempotencyKey: "key-1",
    });
  });

  test("[control:people-ask-unknown] only a lost answer to the question itself makes the result unknown", async () => {
    answerWith((call) => openChat(call) ?? "no answer");
    expect(await ask()).toEqual({ kind: "unknown" });
    const calls = answerWith(() => "no answer");
    expect(await ask()).toEqual({ kind: "no_chat" });
    expect(calls).toHaveLength(1);
    answerWith((call) => openChat(call) ?? new Response("{}", { status: 403 }));
    expect(await ask()).toEqual({
      kind: "refused",
      text: "Claude cannot get your question now. Your text is still here.",
      canBeStored: false,
    });
  });
});

describe("the form of a profile", () => {
  const draft = {
    ...startProfileDraft("details", profile()),
    edited: profile({ description: "I know each offer.", capabilities: [] }),
  };
  const newer = profile({
    description: "I know the invoices.",
    knowledgeDomains: ["invoices"],
    profileRevision: 4,
  });

  test("[control:people-profile-conflict] the new profile comes in, and the typed text stays until the person decides", () => {
    const loaded = loadNewerProfile(draft, newer);
    expect(loaded.edited).toEqual({
      ...newer,
      description: "I know each offer.",
      capabilities: [],
    });
    expect(loaded.undecided).toEqual(["description"]);
    const taken = takeSavedValue(loaded, "description");
    expect(taken.edited.description).toBe("I know the invoices.");
    expect(taken.undecided).toEqual([]);
    const again = loadNewerProfile(loaded, { ...newer, profileRevision: 5 });
    expect(again.undecided).toEqual(["description"]);
  });

  test("[control:people-profile-conflict-refusal] a refusal says if somebody changed the profile or has the name, and the own text is no conflict", () => {
    const saveOf = (settled: ReturnType<typeof settleConflict>) =>
      settled === "already_saved" ? settled : settled.save;
    expect(saveOf(settleConflict(draft, newer))).toEqual({
      kind: "changed",
      text: "Somebody changed this profile. Your text is still here.",
    });
    expect(
      saveOf(
        settleConflict(
          { ...draft, edited: profile({ handle: "maya" }) },
          profile(),
        ),
      ),
    ).toEqual({
      kind: "refused",
      text: "Somebody else has this name after the @. Choose a different one.",
    });
    expect(
      saveOf(settleConflict(draft, { ...draft.edited, profileRevision: 4 })),
    ).toBe("already_saved");
  });

  test("[control:people-stored-form] for random topics and texts, what the server stores from the patch counts as saved, and the old profile does not", () => {
    let seed = 11;
    const random = (limit: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % limit;
    };
    const pick = (from: readonly string[], most: number) =>
      Array.from(
        { length: random(most + 1) },
        () => from[random(from.length)] ?? "",
      );
    const topics = ["offers", "rent", "customer-success", "law", "b2b"];
    const words = [...topics, "Customer success", " LAW ", "Zürich", ""];
    const letters = ["a", "B", " ", "\n", "\u200b", "\u202e", "\u00ad", "é"];
    const listOf = () => [...new Set(pick(topics, 4))];
    let saves = 0;
    for (let run = 0; run < 600; run += 1) {
      const old = profile({
        description: pick(["a", "B"], 3).join("") || null,
        knowledgeDomains: listOf().toSorted(),
        capabilities: listOf().toSorted(),
      });
      const sent = cleanProfileDraft({
        ...startProfileDraft("details", old),
        edited: {
          ...old,
          handle: random(3) === 0 ? " Claude " : old.handle,
          description: pick(letters, 6).join(""),
          knowledgeDomains: listOf(),
          capabilities: listOf(),
        },
        typed: {
          knowledgeDomains: pick(words, 3).join(", "),
          capabilities: pick(words, 3).join(", "),
        },
      });
      const patch = buildProfilePatch(old, sent.edited);
      expect(hasTyped(sent)).toBe(patch !== undefined);
      if (patch === undefined) continue;
      saves += 1;
      const command = Effect.runSync(
        parseUpdateParticipantProfileCommand(patch),
      );
      const stored = {
        ...old,
        handle: command.handle ?? old.handle,
        description: command.setDescription
          ? command.description
          : old.description,
        knowledgeDomains: command.knowledgeDomains ?? old.knowledgeDomains,
        capabilities: command.capabilities ?? old.capabilities,
        profileRevision: old.profileRevision + 1,
      };
      expect(isSavedIn(sent, stored)).toBe(true);
      expect(settleConflict(sent, stored)).toBe("already_saved");
      expect(isSavedIn(sent, { ...old, profileRevision: 4 })).toBe(false);
    }
    expect(saves).toBeGreaterThan(500);
  });

  test("[control:people-profile-problem] the form names what is wrong before it sends anything", () => {
    const find = (over: Partial<ParticipantProfileDto>, form = draft.form) =>
      findProfileProblems(
        cleanProfileDraft({ ...draft, form, edited: profile(over) }),
        true,
      );
    expect(find({ description: "I know the offers.  " })[0]?.text).toBe(
      "You changed nothing.",
    );
    expect(find({ handle: "Claude Two" })[0]?.field).toBe("handle");
    expect(find({ handle: " Claude-2 " })).toEqual([]);
    expect(find({ description: "a".repeat(500) })).toEqual([]);
    expect(find({ description: "a".repeat(501) })[0]?.field).toBe(
      "description",
    );
    expect(find({ displayName: " " }, "name")[0]?.text).toBe("Write a name.");
    expect(find({ displayName: "b".repeat(120) }, "name")).toEqual([]);
    expect(find({ displayName: "b".repeat(121) }, "name")[0]?.field).toBe(
      "displayName",
    );
  });

  test("[control:people-profile-save] a save sends only the changes, and a lost answer is unknown", async () => {
    const calls = answerWith(({ path }) =>
      path.endsWith("/rename")
        ? new Response("{}", { status: 409 })
        : Response.json({ participant: draft.edited }),
    );
    expect(await saveProfile("northwind", false, draft)).toEqual({
      kind: "saved",
      participant: draft.edited,
    });
    const renamed = {
      ...startProfileDraft("name", profile()),
      edited: profile({ displayName: "Offers" }),
    };
    expect(await saveProfile("northwind", false, renamed)).toEqual({
      kind: "conflict",
    });
    expect(calls).toEqual([
      {
        method: "PATCH",
        path: `/participants/${CLAUDE}`,
        body: {
          expectedRevision: 3,
          description: "I know each offer.",
          capabilities: [],
        },
      },
      {
        method: "POST",
        path: `/participants/${CLAUDE}/rename`,
        body: { displayName: "Offers", expectedRevision: 3 },
      },
    ]);
    answerWith(() => "no answer");
    expect(await saveProfile("northwind", false, draft)).toEqual({
      kind: "unknown",
    });
    expect(await saveProfile("northwind", false, renamed)).toEqual({
      kind: "unknown",
    });
  });
});
