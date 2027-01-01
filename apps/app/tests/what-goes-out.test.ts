import { describe, expect, test } from "bun:test";
import type { ListPendingAnswersResponseDto } from "@nech/contracts";
import { createElement } from "react";
import { PendingAnswerFacts } from "../src/components/knowledge/pending-answer-facts";
import { goesOutOf, wordsOf } from "../src/components/knowledge/pending-item";
import {
  reachInChat,
  readersOf,
} from "../src/components/knowledge/pending-answer-text";
import { resolveSenderBadgeSpec } from "../src/lib/agent-onboarding-model";
import { parseListPendingAnswersResponse } from "../src/lib/m5-client-model";
import { readWithNewFields } from "../src/lib/read-with-fact";
import { renderPage } from "./render-page";

type Message = NonNullable<ListPendingAnswersResponseDto["messages"]>[number];
type GoesOut = NonNullable<Message["goesOut"]>;

const id = (part: number) =>
  `90000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const person = (part: number, displayName: string, isGuest = false) =>
  ({
    participantId: id(part),
    displayName,
    kind: isGuest ? "external_contact" : "human",
    primaryProvider: null,
    ownerDisplayName: null,
    side: isGuest ? "outside" : "member",
  }) as const;
const CODEX: Message["readers"][number] = {
  ...person(4, "Codex"),
  kind: "agent",
  primaryProvider: "codex",
  ownerDisplayName: "Bob Chen",
};
const DANA = person(1, "Dana Reed", true);
const BOB = person(2, "Bob Chen");
const ZOE = person(3, "Zoe Lang");
const nobody = { people: [], moreCount: 0 };
const QUIET: GoesOut = {
  senderHarness: null,
  mentions: nobody,
  mentionsAfterChange: nobody,
  isAlsoInChannel: false,
};
const messageWith = (
  goesOut: GoesOut | undefined,
  more: Partial<Message> = {},
): Message => ({
  id: id(10),
  chat: {
    conversationId: id(11),
    kind: "private_channel",
    channelSlug: "acme-order",
    channelName: "acme-order",
  },
  agent: {
    participantId: id(12),
    displayName: "Claude",
    kind: "agent",
    primaryProvider: "claude",
    ownerDisplayName: "Alice Morgan",
  },
  asker: DANA,
  reason: "thread",
  askerText: "When do the chairs come?",
  askerTextAt: "2026-12-26T08:36:00.000Z",
  answer: "On Monday.",
  filenames: [],
  expiresAt: "2027-01-01T08:36:00.000Z",
  newerTextAt: null,
  readers: [DANA, BOB],
  mayPermitWorkspace: false,
  blockedBy: null,
  seenKey: "a".repeat(64),
  waitsSince: "2026-12-26T08:37:00.000Z",
  ...(goesOut === undefined ? {} : { goesOut }),
  ...more,
});
const describeWith = (
  goesOut: Partial<GoesOut>,
  ownText: string | null = null,
  more: Partial<Message> = {},
) => {
  const words = goesOutOf(messageWith({ ...QUIET, ...goesOut }, more), ownText);
  if (words === null) throw new Error("the card has the new part");
  return words;
};
const showFacts = (item: Message, ownText: string | null = null) =>
  renderPage(
    createElement(PendingAnswerFacts, {
      pending: { kind: "message", item },
      filenames: [],
      ownText,
      hasEnd: false,
    }),
  );

describe("what goes out with a waiting message", () => {
  test("[control:goes-out-notice] the card names each person who gets a notice, and counts whom it cannot name", () => {
    const notice = (count: number, ...people: GoesOut["mentions"]["people"]) =>
      describeWith({ mentions: { people, moreCount: count } }).notice;
    expect(notice(0)).toBeNull();
    expect(notice(0, BOB)).toBe("Nech tells Bob Chen.");
    expect(notice(0, BOB, DANA)).toBe(
      "Nech tells Bob Chen and Dana Reed (guest).",
    );
    expect(notice(0, CODEX, ZOE)).toBe(
      "Nech tells Codex (AI of Bob Chen) and Zoe Lang.",
    );
    expect(notice(1, BOB)).toBe("Nech tells Bob Chen and 1 more.");
    expect(notice(2, BOB)).toBe("Nech tells Bob Chen and 2 more.");
    expect([notice(1), notice(2)]).toEqual([
      "Nech tells 1 reader whose name you cannot see.",
      "Nech tells 2 readers whose names you cannot see.",
    ]);
  });

  test("[control:goes-out-after-change] after a change, the card names the people of the call and the names of the own text", () => {
    const goesOut = {
      mentions: { people: [BOB, ZOE], moreCount: 0 },
      mentionsAfterChange: { people: [BOB], moreCount: 0 },
    };
    const notice = (ownText: string, more: Partial<GoesOut> = goesOut) =>
      describeWith(more, ownText, { answer: "Dana, ask @zoe on Monday." })
        .notice;
    const all = "Nech tells Bob Chen and Zoe Lang, also after your change.";
    const named = "Nech tells Bob Chen, also after your change.";
    const inText = {
      mentions: { people: [ZOE], moreCount: 0 },
      mentionsAfterChange: nobody,
    };
    expect(notice("Dana, ask @zoe on Monday.")).toBe(all);
    expect(notice("On Tuesday, ask @Zoe.")).toBe(all);
    expect(notice("It is Tuesday.")).toBe(named);
    expect(notice("Write to a@zoe.example or `@zoe`.")).toBe(named);
    expect(notice("\n    @zoe knows it.")).toBe(all);
    expect(notice("Ask @zoe or @tom.")).toBe(
      `${all} Your text also names @tom. Nech tells who has this name and can read the message.`,
    );
    expect(notice("Ask @tom or @eve.")).toBe(
      `${named} Your text also names @tom and @eve. Nech tells who has one of these names and can read the message.`,
    );
    expect(notice("It is Tuesday.", inText)).toBeNull();
    expect(notice("Ask @tom.", inText)).toBe(
      "Your text names @tom. Nech tells who has this name and can read the message.",
    );
    const byId = `@[nech:p:${ZOE.participantId}]`;
    expect(
      describeWith(goesOut, `Ask ${byId}.`, {
        answer: `Ask ${byId} or @bob.`,
      }).notice,
    ).toBe(
      `${named} Your text also names Zoe Lang. Nech tells who has this name and can read the message.`,
    );
  });

  test("[control:goes-out-below] the line below the own text speaks of the rows below only when there is one", () => {
    const after = (
      goesOut: Partial<GoesOut>,
      more: Partial<Message> = {},
      ownText = "It is Tuesday.",
    ) =>
      wordsOf({
        kind: "message",
        item: messageWith({ ...QUIET, ...goesOut }, more),
      }).afterTheChange(ownText);
    const only = "Only this text goes out.";
    const stays =
      "This text goes out in place of the text of Claude. What stands below goes with it.";
    const inText = { mentions: { people: [ZOE], moreCount: 0 } };
    expect([
      after({}),
      after({ senderHarness: "Claude" }),
      after(inText, { answer: "Ask @zoe." }),
      after(inText, { answer: "Ask @zoe." }, "Ask @zoe now."),
      after({ isAlsoInChannel: true }),
      after({ senderHarness: "Codex" }),
    ]).toEqual([only, only, only, stays, stays, stays]);
    const file = { answer: "", filenames: ["offer.pdf"] };
    expect([
      after({}, file),
      after({ senderHarness: "Codex" }, file),
      wordsOf({
        kind: "message",
        item: messageWith(undefined, file),
      }).afterTheChange("Here it is."),
    ]).toEqual([
      "This text goes out with the files below.",
      "This text goes out with what stands below.",
      "This text goes out with the files below.",
    ]);
  });

  test("replacement text goes out with unchanged data cards, even without other notices", () => {
    const card: NonNullable<Message["dataBlocks"]>[number] = {
      type: "data",
      data: { chairs: 40 },
    };
    const after = (item: Message) =>
      wordsOf({ kind: "message", item }).afterTheChange("On Tuesday.");
    expect(
      wordsOf({
        kind: "message",
        item: messageWith(QUIET, { answer: "", dataBlocks: [card] }),
      }).lead,
    ).toContain("wants to send the message below.");
    expect(after(messageWith(QUIET, { dataBlocks: [card] }))).toBe(
      "1 data card goes out unchanged with your text.",
    );
    expect(
      after(
        messageWith(QUIET, {
          dataBlocks: [card, card],
          filenames: ["offer.pdf"],
        }),
      ),
    ).toBe("2 data cards go out unchanged with your text and the files below.");
  });

  test("[control:goes-out-label] the label is the one of the feed, in quotes, and a free text is marked as a text of the AI", () => {
    const label = (
      senderHarness: string | null,
      ...readers: Message["readers"]
    ) => describeWith({ senderHarness }, null, { readers }).label;
    expect(label(null, BOB)).toBeNull();
    expect(label("Claude", BOB)).toBeNull();
    expect(label("Codex", BOB)).toBe(
      "“Codex” stands beside the name of Claude.",
    );
    expect(label("Approved by Alice", BOB, DANA)).toBe(
      "“Approved by Alice” stands beside the name of Claude. Claude wrote this label. A guest does not see it.",
    );
    expect(label("Co\u00ADdex", BOB)).toContain("“Co[U+00AD]dex”");
    expect(label("Codex” is checked. “It", BOB)).toBe(
      "“Codex[U+201D] is checked. [U+201C]It” stands beside the name of Claude. Claude wrote this label.",
    );
    for (const text of ["Codex", "Approved by Alice"]) {
      const inFeed = resolveSenderBadgeSpec("agent", "claude", text)?.label;
      expect(label(text, BOB)).toContain(`“${inFeed}”`);
    }
  });

  test("[control:goes-out-card] the card shows the notice, the place and the label, and an older card shows nothing new", () => {
    const html = showFacts(
      messageWith({
        senderHarness: "Codex",
        mentions: { people: [BOB], moreCount: 1 },
        mentionsAfterChange: nobody,
        isAlsoInChannel: true,
      }),
    );
    for (const text of [
      "Nech tells Bob Chen and 1 more.",
      "In the thread, and also in #acme-order itself.",
      "“Codex” stands beside the name of Claude.",
    ])
      expect(html).toContain(text);
    const older = showFacts(messageWith(undefined));
    expect(showFacts(messageWith(QUIET))).toBe(older);
    const rowsOf = (goesOut: Partial<GoesOut>) => {
      const card = showFacts(messageWith({ ...QUIET, ...goesOut }));
      return ["Notice", "Place", "Label"].filter((word) =>
        card.includes(`>${word}<`),
      );
    };
    expect([
      rowsOf({}),
      rowsOf({ mentions: { people: [BOB], moreCount: 0 } }),
      rowsOf({ isAlsoInChannel: true }),
      rowsOf({ senderHarness: "Codex" }),
      rowsOf({ senderHarness: "Claude" }),
    ]).toEqual([[], ["Notice"], ["Place"], ["Label"], []]);
  });

  test("[control:goes-out-readers] a reader whom the person cannot see is a number, also in a lasting yes", () => {
    const item = messageWith(undefined, { moreReaderCount: 1 });
    expect(readersOf(item)).toEqual([
      "Dana Reed (guest)",
      "Bob Chen",
      "1 more",
      "Everybody who joins #acme-order",
    ]);
    expect(reachInChat(item, "Northwind Studio")).toBe(
      "Dana Reed (guest) and 1 more in #acme-order",
    );
    expect(readersOf(messageWith(undefined))).not.toContain("1 more");
  });

  test("[control:goes-out-older-api] when an older API does not know the new part, the page reads the list without it", async () => {
    const asked: string[] = [];
    const read = (statusOf: (form: URLSearchParams) => number) => {
      asked.length = 0;
      return readWithNewFields(
        ["includeWhatGoesOut"],
        new URLSearchParams("includeMessages=true&includeWhatGoesOut=true"),
        async (form) => {
          asked.push(form.toString());
          const status = statusOf(form);
          return status === 200
            ? { ok: true, status, data: "the list" }
            : { ok: false, status, code: "INVALID_INPUT", message: "refused" };
        },
      );
    };
    const older = await read((form) =>
      form.has("includeWhatGoesOut") ? 400 : 200,
    );
    expect(older.ok).toBe(true);
    expect(asked).toEqual([
      "includeMessages=true&includeWhatGoesOut=true",
      "includeMessages=true",
    ]);
    expect((await read(() => 503)).ok).toBe(false);
    expect(asked).toHaveLength(1);
  });

  test("[control:goes-out-parse] the page reads a card with and without the new part, and no wrong one", () => {
    const list = (message: unknown) =>
      parseListPendingAnswersResponse({
        items: [],
        messages: [message],
        hasMore: false,
      });
    expect(list(messageWith(undefined))).toBeDefined();
    expect(list(messageWith(QUIET, { moreReaderCount: 0 }))).toBeDefined();
    expect(
      list({ ...messageWith(QUIET), goesOut: { ...QUIET, more: 1 } }),
    ).toBeUndefined();
    expect(
      list({ ...messageWith(QUIET), moreReaderCount: -1 }),
    ).toBeUndefined();
  });
});
