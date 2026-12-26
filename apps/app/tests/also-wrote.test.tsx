import { describe, expect, test } from "bun:test";
import type { ListPendingAnswersResponseDto } from "@nech/contracts";
import { AlsoWrote } from "../src/components/knowledge/also-wrote";
import { PendingAnswerCard } from "../src/components/knowledge/pending-answer-card";
import { parseListPendingAnswersResponse } from "../src/lib/m5-client-model";
import { readWithNewFields } from "../src/lib/read-with-fact";
import { renderPage } from "./render-page";

type Item = ListPendingAnswersResponseDto["items"][number];
type Later = NonNullable<Item["alsoWrote"]>;

const id = (part: number) =>
  `90000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const ORDERS: Item["chat"] = {
  conversationId: id(1),
  kind: "public_channel",
  channelSlug: "orders",
  channelName: "orders",
};
const SALES: Item["chat"] = {
  conversationId: id(2),
  kind: "private_channel",
  channelSlug: "sales-uk",
  channelName: "Sales UK",
};
const DIRECT: Item["chat"] = {
  conversationId: id(3),
  kind: "dm",
  channelSlug: null,
  channelName: null,
};
const later = (more: Partial<Later> = {}): Later => ({
  agent: {
    participantId: id(4),
    displayName: "Claude",
    kind: "agent",
    primaryProvider: "claude",
    ownerDisplayName: "Alice Morgan",
  },
  messageId: id(5),
  threadRootMessageId: null,
  chat: SALES,
  ...more,
});
const DANA: Item["asker"] = {
  ...later().agent,
  participantId: id(7),
  displayName: "Dana Reed",
  kind: "external_contact",
  primaryProvider: null,
  ownerDisplayName: null,
  side: "outside",
};
const show = (
  alsoWrote: Later | null | undefined,
  {
    what = "question",
    chat = ORDERS,
    asker = DANA,
    isMember = true,
  }: {
    readonly what?: "question" | "message";
    readonly asker?: Item["asker"];
    readonly chat?: Item["chat"];
    readonly isMember?: boolean;
  } = {},
) => {
  const html = renderPage(
    <AlsoWrote
      what={what}
      item={{ chat, asker, ...(alsoWrote === undefined ? {} : { alsoWrote }) }}
      workspaceSlug="northwind"
      isChatOfPerson={() => isMember}
    />,
  );
  return {
    text: html.replace(/<[^>]+>/g, ""),
    link: /<a[^>]*>(.*?)<\/a>/.exec(html)?.[1],
    href: /href="([^"]*)"/.exec(html)?.[1]?.replaceAll("&amp;", "&"),
  };
};

describe("the line about a later text of an AI", () => {
  test("[control:also-wrote-words] the line names the AI and the chat, and has no number", () => {
    expect(show(later())).toMatchObject({
      text: "Claude also wrote in #Sales UK after this question.",
      link: "wrote in #Sales UK",
    });
    expect(show(later(), { what: "message" }).text).toBe(
      "Claude also wrote in #Sales UK after the message of Dana Reed (guest).",
    );
    const gemini = {
      ...later().agent,
      displayName: "Gemini",
      ownerDisplayName: "Bob Chen",
      side: "member",
    } as const;
    expect(show(later(), { what: "message", asker: gemini }).text).toBe(
      "Claude also wrote in #Sales UK after the message of Gemini (AI of Bob Chen).",
    );
    expect(show(later({ chat: DIRECT })).text).toBe(
      "Claude also wrote in a direct chat after this question.",
    );
    expect(show(later({ chat: DIRECT }), { chat: DIRECT }).text).toBe(
      "Claude also wrote in this direct chat after this question.",
    );
    expect(show(later({ chat: { ...DIRECT, kind: "group_dm" } })).text).toBe(
      "Claude also wrote in a group chat after this question.",
    );
    const codex = { ...later().agent, displayName: "Co\u00ADdex" };
    expect(show(later({ agent: codex })).text).toStartWith(
      "Co[U+00AD]dex also",
    );
    expect([show(null).text, show(undefined).text]).toEqual(["", ""]);
  });

  test("[control:also-wrote-deleted-words] when the guest deletes the message, the card still names whose message it was", () => {
    const html = renderPage(
      <PendingAnswerCard
        pending={{
          kind: "message",
          item: {
            id: id(20),
            chat: ORDERS,
            agent: later().agent,
            asker: DANA,
            reason: "thread",
            askerText: null,
            askerTextAt: null,
            answer: "On Monday.",
            filenames: [],
            expiresAt: "2027-01-01T08:36:00.000Z",
            newerTextAt: null,
            readers: [DANA],
            mayPermitWorkspace: false,
            blockedBy: null,
            seenKey: "a".repeat(64),
            waitsSince: "2026-12-26T08:37:00.000Z",
            alsoWrote: later(),
          },
        }}
        isWaiting
        workspace={{ slug: "northwind", name: "Northwind Studio" }}
        isChatOfPerson={() => true}
        onDecided={() => {}}
        onStale={() => {}}
      />,
    );
    expect(html.replace(/<[^>]+>/g, "")).toContain(
      "Claude also wrote in #Sales UK after the message of Dana Reed (guest).",
    );
  });

  test("[control:also-wrote-link] the link opens the message, also when only the AI is in the chat", () => {
    const inThread = later({ threadRootMessageId: id(6) });
    expect([
      show(later()).href,
      show(inThread).href,
      show(later({ chat: DIRECT })).href,
      show(inThread, { isMember: false }).href,
      show(later(), { isMember: false }).href,
    ]).toEqual([
      `/w/northwind/channels/sales-uk?thread=${id(5)}&message=${id(5)}`,
      `/w/northwind/channels/sales-uk?thread=${id(6)}&message=${id(5)}`,
      `/w/northwind/dm/${id(3)}?thread=${id(5)}&message=${id(5)}`,
      `/w/northwind/communications/${id(2)}?thread=${id(6)}&message=${id(5)}`,
      `/w/northwind/communications/${id(2)}?thread=${id(5)}&message=${id(5)}`,
    ]);
  });

  test("[control:also-wrote-older-api] an API that does not know the line still gives the rest of the card", async () => {
    const asked: string[] = [];
    const result = await readWithNewFields(
      ["includeAlsoWrote", "includeWhatGoesOut"],
      new URLSearchParams("includeWhatGoesOut=true&includeAlsoWrote=true"),
      async (form) => {
        asked.push(form.toString());
        return form.has("includeAlsoWrote")
          ? { ok: false, status: 400, code: "INVALID_INPUT", message: "" }
          : { ok: true, status: 200, data: "the list" };
      },
    );
    expect(result.ok).toBe(true);
    expect(asked).toEqual([
      "includeWhatGoesOut=true&includeAlsoWrote=true",
      "includeWhatGoesOut=true",
    ]);
  });

  test("[control:also-wrote-parse] the page reads a card with the line, with none, and without the new part", () => {
    const item: Item = {
      id: id(10),
      knowledgeRequestId: id(11),
      chat: ORDERS,
      agent: later().agent,
      asker: {
        ...later().agent,
        participantId: id(12),
        displayName: "Bob Chen",
        kind: "human",
        primaryProvider: null,
        ownerDisplayName: null,
        side: "member",
      },
      question: "When do the chairs come?",
      purpose: "Plan the hall",
      askedAt: "2026-12-26T08:36:00.000Z",
      expiresAt: "2027-01-01T08:36:00.000Z",
      outcome: "answered",
      answer: "On Monday.",
      note: null,
      uncertainties: [],
      asOfAt: "2026-12-26T08:36:00.000Z",
      sources: [],
      readers: [],
      mayPermitWorkspace: false,
      blockedBy: null,
      seenKey: "a".repeat(64),
      waitsSince: "2026-12-26T08:37:00.000Z",
    };
    const read = (alsoWrote: unknown) =>
      parseListPendingAnswersResponse({
        items: [alsoWrote === undefined ? item : { ...item, alsoWrote }],
        hasMore: false,
      });
    expect(read(undefined)).toBeDefined();
    expect(read(null)?.items[0]?.alsoWrote).toBeNull();
    expect(read(later())?.items[0]?.alsoWrote).toEqual(later());
    expect(read({ ...later(), count: 3 })).toBeUndefined();
  });
});
