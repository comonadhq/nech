import { describe, expect, test } from "bun:test";
import type { WorkspaceShellParticipantDto } from "@nech/contracts";
import {
  formatLastContact,
  groupPeopleDirectory,
  rowsBeforeButton,
  type DirectoryInput,
} from "../src/lib/people-directory-model";
import { NO_PEOPLE_FILTERS } from "../src/lib/people-address";
import { loadShell } from "../src/lib/api-client";
import { parseSearchMessagesResponse } from "../src/lib/workspace-shell-model";
import { identifyOversightSender } from "../src/lib/oversight-model";
import {
  formatSenderName,
  namePartyFor,
  resolveSenderPerson,
  type OwnedParty,
} from "../src/lib/sender-person";

const NOW = Date.parse("2026-12-24T12:00:00.000Z");
const minutesAgo = (minutes: number) =>
  new Date(NOW - minutes * 60_000).toISOString();
type Facts = NonNullable<WorkspaceShellParticipantDto["directory"]>;

function participant(
  id: string,
  kind: WorkspaceShellParticipantDto["kind"],
  directory: Partial<Facts> = {},
  primaryProvider: string | null = null,
): WorkspaceShellParticipantDto {
  return {
    participantId: id,
    handle: id.toLowerCase(),
    displayName: id,
    kind,
    role: kind === "external_contact" ? "contact" : "member",
    primaryProvider,
    directory: {
      ownerParticipantId: null,
      ownerDisplayName: null,
      description: null,
      capabilities: [],
      knowledgeDomains: [],
      providers: primaryProvider === null ? [] : [primaryProvider],
      lastMessageAt: null,
      openRequestCount: 0,
      guest: null,
      ...directory,
    },
  };
}

function guest(id: string, value: Partial<NonNullable<Facts["guest"]>> = {}) {
  return participant(id, "external_contact", {
    guest: {
      status: "active",
      invitedByParticipantId: "Alice",
      invitedByDisplayName: "Alice",
      accessEndsAt: null,
      ...value,
    },
  });
}

const PARTICIPANTS = [
  participant("Alice", "human", { knowledgeDomains: ["salaries"] }),
  participant("Bob", "human"),
  participant("Zoe", "human"),
  participant(
    "Coder",
    "agent",
    {
      ownerParticipantId: "Bob",
      ownerDisplayName: "Bob",
      lastMessageAt: minutesAgo(3),
      providers: ["antigravity", "claude-code"],
      capabilities: ["deploy"],
      knowledgeDomains: ["web-shop", "releases"],
    },
    "claude-code",
  ),
  participant(
    "Chat",
    "agent",
    { ownerParticipantId: "Bob", ownerDisplayName: "Bob" },
    "chatgpt",
  ),
  participant("Nightly", "service", { lastMessageAt: minutesAgo(16) }),
  participant("Lost", "agent", {
    ownerParticipantId: "removed",
    ownerDisplayName: "Removed person",
  }),
  guest("Partner"),
  participant("Closed guest", "external_contact"),
];

function group(input: Partial<DirectoryInput> = {}) {
  return groupPeopleDirectory({
    participants: PARTICIPANTS,
    viewerParticipantId: "Zoe",
    nowMs: NOW,
    ...input,
  });
}

function outline(input: Partial<DirectoryInput> = {}) {
  return group(input).map((item) => [
    item.kind === "person" ? item.name : item.kind,
    item.rows.map((row) => row.name),
  ]);
}

describe("People and AI directory", () => {
  test("[control:b17-directory-complete] each AI and each active guest has one row in the correct group", () => {
    expect(outline()).toEqual([
      ["Zoe", []],
      ["Bob", ["Coder", "Chat"]],
      ["Alice", []],
      ["no_active_person", ["Nightly", "Lost"]],
      ["guests", ["Partner"]],
    ]);
  });

  test("[control:b17-answers-now] an AI answers now only up to 15 minutes after its last visible Message", () => {
    const stateAt = (lastMessageAt: string | null) =>
      group({
        participants: [participant("Solo", "agent", { lastMessageAt })],
      })[0]?.rows[0]?.state;
    expect(stateAt(minutesAgo(15))).toBe("answers_now");
    expect(stateAt(new Date(NOW - 15 * 60_000 - 1).toISOString())).toBe(
      "quiet",
    );
    expect(stateAt(null)).toBe("quiet");
    expect(
      outline({ filters: { ...NO_PEOPLE_FILTERS, only: "recent" } }),
    ).toEqual([["Bob", ["Coder"]]]);
  });

  test("[control:b17-row-facts] a row shows the kind, each client, the person and the inviter", () => {
    const rows = new Map(
      group().flatMap((item) => item.rows.map((row) => [row.name, row])),
    );
    expect(rows.get("Coder")).toMatchObject({
      kind: "Harness",
      worksThrough: ["Google Antigravity", "Claude Code"],
      personName: "Bob",
      topics: ["web shop", "releases"],
      invitedByName: null,
    });
    expect(rows.get("Chat")).toMatchObject({ kind: "App", topics: [] });
    expect(rows.get("Nightly")?.kind).toBe("Service");
    expect(rows.get("Lost")).toMatchObject({
      kind: "Agent",
      personName: "Removed person",
    });
    expect(rows.get("Nightly")?.personName).toBeNull();
    expect(rows.get("Partner")).toMatchObject({
      kind: "Guest",
      personName: null,
      invitedByName: "Alice",
    });
  });

  test("[control:b17-search-filter] search finds an AI by its person, client and capability, a person by a topic, and Guests shows guests only", () => {
    const about = (text: string) =>
      outline({ filters: { ...NO_PEOPLE_FILTERS, about: text } });
    expect(about(" bob ")).toEqual([["Bob", ["Coder", "Chat"]]]);
    expect(about("chatgpt")).toEqual([["Bob", ["Chat"]]]);
    expect(about("deploy")).toEqual([["Bob", ["Coder"]]]);
    expect(about("web shop")).toEqual([["Bob", ["Coder"]]]);
    expect(about("salaries")).toEqual([["Alice", []]]);
    expect(about("nobody")).toEqual([]);
    expect(
      outline({ filters: { ...NO_PEOPLE_FILTERS, show: "guests" } }),
    ).toEqual([["guests", ["Partner"]]]);
  });

  test("[control:b17-own-and-trouble] Yours keeps the viewer and the own AIs, and Needs you keeps only the AIs with trouble", () => {
    const yours = { ...NO_PEOPLE_FILTERS, show: "yours" } as const;
    expect(outline({ filters: yours })).toEqual([["Zoe", []]]);
    expect(outline({ filters: yours, viewerParticipantId: "Bob" })).toEqual([
      ["Bob", ["Coder", "Chat"]],
    ]);
    expect(
      outline({
        filters: { ...NO_PEOPLE_FILTERS, only: "needs_you" },
        needsYou: new Set(["Chat"]),
      }),
    ).toEqual([["Bob", ["Chat"]]]);
  });

  test("a search response keeps the kind and the person of the sender", () => {
    const hit = {
      messageId: "m",
      conversationId: "c",
      conversationKind: "public_channel",
      channelSlug: "general",
      channelName: "General",
      senderParticipantId: "Coder",
      senderDisplayName: "Coder",
      senderKind: "agent",
      senderOwnerDisplayName: "Bob",
      sequence: "1",
      kind: "message",
      requestId: null,
      correlationId: null,
      causationId: null,
      threadRootMessageId: null,
      broadcastToChannel: false,
      postedAt: minutesAgo(1),
      editedAt: null,
      snippet: "Release",
      blocks: [{ type: "text", text: "Release" }],
      mentions: [],
    };
    const parsed = parseSearchMessagesResponse({ query: "r", hits: [hit] });
    expect(parsed?.hits.map(formatSenderName)).toEqual(["Coder, Bob"]);
  });

  test("[control:b17-directory-request] the API client asks for the directory only when a caller sets the flag", async () => {
    const previous = globalThis.fetch;
    const requested: string[] = [];
    globalThis.fetch = Object.assign(
      async (input: string | URL | Request) => {
        requested.push(
          new URL(input instanceof Request ? input.url : input).search,
        );
        return new Response("{}", { status: 503 });
      },
      { preconnect: previous.preconnect },
    );
    try {
      await loadShell("token", "workspace", {
        includeDirectory: true,
        messageLimit: 1,
      });
      await loadShell("token", "workspace", { messageLimit: 1 });
    } finally {
      globalThis.fetch = previous;
    }
    expect(requested).toEqual([
      "?messageLimit=1&includeDirectory=true",
      "?messageLimit=1",
    ]);
  });

  test("[control:b17-four-rows] four rows show first, and a selected row is never hidden", () => {
    const rows = (
      group({
        participants: ["A", "B", "C", "D", "E"].map((id) =>
          participant(id, "agent"),
        ),
      })[0]?.rows ?? []
    ).map(({ participantId, name }) => ({ itemId: participantId, name }));
    const names = (showAll: boolean, selectedId: string | null) =>
      rowsBeforeButton(rows, { showAll, selectedId }).map((row) => row.name);
    expect(names(false, "A")).toEqual(["A", "B", "C", "D"]);
    expect(names(true, null)).toEqual(["A", "B", "C", "D", "E"]);
    expect(names(false, "E")).toEqual(["A", "B", "C", "D", "E"]);
  });

  test("[control:people-needed-row] a row that needs its person never stands behind the button", () => {
    const rows = ["A", "B", "C", "D", "E", "F"].map((itemId) => ({ itemId }));
    const shown = rowsBeforeButton(rows, {
      showAll: false,
      selectedId: null,
      isNeeded: ({ itemId }) => itemId === "F",
    });
    expect(shown.map(({ itemId }) => itemId)).toEqual([
      "A",
      "B",
      "C",
      "D",
      "F",
    ]);
  });

  test("formats the last contact in the largest full unit", () => {
    expect(formatLastContact(minutesAgo(0), NOW)).toBe(
      "less than a minute ago",
    );
    expect(formatLastContact(minutesAgo(59), NOW)).toBe("59 minutes ago");
    expect(formatLastContact(minutesAgo(60), NOW)).toBe("1 hour ago");
    expect(formatLastContact(minutesAgo(1440), NOW)).toBe("1 day ago");
  });

  test("[control:b17-oversight-person] oversight takes the person from the members, and shows nothing when the sender is unknown", () => {
    const member = {
      handle: "coder",
      kind: "agent",
      workspaceRole: "member",
      conversationRole: "member",
      active: true,
    } as const;
    const members = [
      {
        ...member,
        participantId: "coder",
        displayName: "Coder",
        ownerParticipantId: "alice",
      },
      {
        ...member,
        participantId: "job",
        displayName: "Job",
        ownerParticipantId: null,
      },
    ];
    const person = (senderParticipantId: string) =>
      resolveSenderPerson(
        identifyOversightSender(
          { senderParticipantId, senderDisplayName: "Sender" },
          members,
          [{ participantId: "alice", displayName: "Alice", kind: "human" }],
        ),
      );
    expect(person("coder")).toEqual({ kind: "named", name: "Alice" });
    expect(person("job")).toEqual({ kind: "not_recorded" });
    expect(person("stranger")).toEqual({ kind: "none" });
    expect(
      formatSenderName(
        identifyOversightSender(
          { senderParticipantId: "Coder", senderDisplayName: "Coder" },
          [],
          [participant("Coder", "agent", { ownerDisplayName: "Bob" })],
        ),
      ),
    ).toBe("Coder, Bob");
    expect(
      formatSenderName(
        identifyOversightSender(
          { senderParticipantId: "job", senderDisplayName: "Job" },
          [
            {
              ...member,
              participantId: "job",
              displayName: "Job",
              ownerParticipantId: "left",
            },
          ],
          [participant("job", "agent", { ownerDisplayName: "Gone" })],
        ),
      ),
    ).toBe("Job, Gone");
    expect(
      formatSenderName(
        identifyOversightSender(
          { senderParticipantId: "Partner", senderDisplayName: "Partner" },
          [],
          [guest("Partner")],
        ),
      ),
    ).toBe("Partner (Guest)");
  });

  test("[control:b22-own-ai-name] a person reads only the name of the own AI, and the person beside each other AI", () => {
    const viewer = "11111111-1111-4111-8111-111111111111";
    const other = "22222222-2222-4222-8222-222222222222";
    const name = (over: Partial<OwnedParty>) =>
      namePartyFor(viewer, {
        displayName: "Claude",
        kind: "agent",
        ownerParticipantId: viewer,
        ownerDisplayName: "Alice",
        ...over,
      });
    expect([
      name({}),
      name({ ownerParticipantId: other }),
      name({ ownerParticipantId: null, ownerDisplayName: null }),
      name({ kind: "human", ownerParticipantId: null, ownerDisplayName: null }),
      name({
        kind: "external_contact",
        ownerParticipantId: null,
        ownerDisplayName: null,
      }),
    ]).toEqual([
      "Claude",
      "Claude, Alice",
      "Claude (No person recorded)",
      "Claude",
      "Claude (Guest)",
    ]);
  });

  test("[control:b17-sender-name] a sender name has the person of an AI and the mark of a guest", () => {
    const base = { senderDisplayName: "Claude Code" };
    expect(
      formatSenderName({
        ...base,
        senderKind: "agent",
        senderOwnerDisplayName: "Alice",
      }),
    ).toBe("Claude Code, Alice");
    expect(
      formatSenderName({
        ...base,
        senderKind: "external_contact",
        senderOwnerDisplayName: null,
      }),
    ).toBe("Claude Code (Guest)");
    expect(formatSenderName({ ...base, senderKind: "human" })).toBe(
      "Claude Code",
    );
    expect(
      resolveSenderPerson({
        ...base,
        senderKind: "agent",
        senderOwnerDisplayName: null,
      }),
    ).toEqual({ kind: "not_recorded" });
    expect(
      formatSenderName({
        ...base,
        senderKind: "service",
        senderOwnerDisplayName: null,
      }),
    ).toBe("Claude Code (No person recorded)");
    expect(resolveSenderPerson({ ...base, senderKind: "agent" })).toEqual({
      kind: "none",
    });
  });
});
