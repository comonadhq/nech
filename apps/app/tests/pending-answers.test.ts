import { describe, expect, test } from "bun:test";
import type {
  ListAnswerPermissionsResponseDto,
  ListPendingAnswersResponseDto,
} from "@nech/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AnswerPermissions } from "../src/components/agents/answer-permissions";
import {
  afterRefusalText,
  blockerText,
  countCharacters,
  decisionText,
  endedText,
  hiddenSourcesOf,
  limitsOf,
  permissionText,
  reachInChat,
  readersOf,
  realTextOf,
  refusalText,
  resultText,
  textThatGoesOut,
  tryAgainText,
  whyItWaits,
  type AnswerPermission,
} from "../src/components/knowledge/pending-answer-text";
import { DecisionNotice } from "../src/components/decision-notice";
import { findLeftText } from "../src/components/home/left-text";
import { PendingAnswerCard } from "../src/components/knowledge/pending-answer-card";
import { PendingAnswers } from "../src/components/knowledge/pending-answers";
import {
  wordsOf,
  type PendingItem,
  type PendingMessage,
} from "../src/components/knowledge/pending-item";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import {
  changeHeldText,
  EMPTY_HELD_DRAFT,
  findTextOfEarlierCard,
  type HeldDraft,
} from "../src/lib/held-draft";
import { describeRefusal } from "../src/lib/item-actions";
import { createItemMemory } from "../src/lib/item-memory";
import {
  parseDecidePendingAnswerInput,
  parseListPendingAnswersResponse,
} from "../src/lib/m5-client-model";
import { renderPage } from "./render-page";

type Item = ListPendingAnswersResponseDto["items"][number];

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const WORKSPACE = { id: id(9), slug: "northwind", name: "Northwind Studio" };
const VIEW = { workspace: WORKSPACE, channels: [], directMessages: [] };
const DANA = {
  participantId: id(5),
  displayName: "Dana Reed",
  kind: "external_contact",
  primaryProvider: null,
  ownerDisplayName: null,
  side: "outside",
} as const;
const GEMINI = {
  participantId: id(7),
  displayName: "Gemini",
  kind: "agent",
  primaryProvider: "gemini",
  ownerDisplayName: "Maya Ortiz",
  side: "member",
} as const;
const ITEM: Item = {
  id: id(1),
  knowledgeRequestId: id(2),
  chat: {
    conversationId: id(3),
    kind: "private_channel",
    channelSlug: "acme-order",
    channelName: "acme-order",
  },
  agent: {
    participantId: id(4),
    displayName: "Claude",
    kind: "agent",
    primaryProvider: "claude",
    ownerDisplayName: "Alice Morgan",
  },
  asker: DANA,
  question: "When do the 40 chairs arrive?",
  purpose: "We plan the lorry.",
  askedAt: "2026-12-25T08:36:00.000Z",
  expiresAt: "2027-01-01T08:36:00.000Z",
  outcome: "answered",
  answer: "On 6 February.",
  note: "The lorry leaves on 4 February.",
  uncertainties: ["Snow can stop it."],
  asOfAt: "2026-12-25T08:37:00.000Z",
  sources: [
    {
      kind: "message",
      messageId: id(6),
      senderDisplayName: "Tom Reed",
      postedAt: "2026-12-25T08:10:00.000Z",
      quote: "Acme, 40 chairs: at Acme on 6 February.",
      isHiddenFromReaders: true,
    },
  ],
  readers: [DANA],
  mayPermitWorkspace: false,
  blockedBy: null,
  seenKey: "a".repeat(64),
  waitsSince: "2026-12-25T08:37:00.000Z",
};

function show(
  element: React.ReactElement,
  key: readonly string[],
  data: unknown,
) {
  const client = new QueryClient();
  client.setQueryData(key, data);
  return renderPage(
    createElement(
      QueryClientProvider,
      { client },
      createElement(
        WorkspaceChromeProvider,
        {
          value: {
            workspaceSlug: WORKSPACE.slug,
            status: "unavailable",
            outcome: { kind: "not_found" },
          },
        },
        element,
      ),
    ),
  );
}

const MESSAGE: PendingMessage = {
  id: id(20),
  chat: ITEM.chat,
  agent: ITEM.agent,
  asker: DANA,
  reason: "next",
  askerText: "When do the 40 chairs arrive?",
  askerTextAt: "2026-12-25T08:36:00.000Z",
  answer: "On 6 February.",
  filenames: ["plan.pdf"],
  expiresAt: ITEM.expiresAt,
  newerTextAt: null,
  readers: [DANA],
  mayPermitWorkspace: false,
  blockedBy: null,
  seenKey: ITEM.seenKey,
  waitsSince: ITEM.waitsSince,
};

const showMessages = (messages: readonly PendingMessage[]) =>
  show(
    createElement(PendingAnswers, {
      view: VIEW,
      onDecided: () => {},
      onChanged: () => {},
    }),
    ["pending-answers", WORKSPACE.slug],
    { items: [], messages, hasMore: false },
  );

const showAnswers = (items: readonly Item[]) =>
  show(
    createElement(PendingAnswers, {
      view: VIEW,
      onDecided: () => {},
      onChanged: () => {},
    }),
    ["pending-answers", WORKSPACE.slug],
    { items, hasMore: false },
  );

describe("answers that need a yes", () => {
  test("[control:pending-answer-card] the card shows the question, the full text, the readers and the source before its buttons", () => {
    const html = showAnswers([ITEM]);
    const places = [
      "Dana Reed (guest) asks Claude in #acme-order",
      "When do the 40 chairs arrive?",
      "On 6 February.\n\nThe lorry leaves on 4 February.\n\nSnow can stop it.",
      "Dana Reed (guest)</li>",
      "Everybody who joins #acme-order",
      "Dana Reed (guest) cannot open: Message of Tom Reed, 25 Dec 2026, 08:10 UTC",
      "Acme, 40 chairs: at Acme on 6 February.",
      "Always answer Dana Reed (guest) in #acme-order",
      "Dana Reed (guest) reads that you keep the answer, and the question ends.",
      ">Send answer<",
      ">Change it<",
      ">Do not send<",
    ].map((text) => html.indexOf(text));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(html).not.toContain("Always answer everybody in Northwind Studio");
    expect(html).toContain("1 text needs your yes");
  });

  test("[control:pending-message-card] the card of a message says who gets it and why it waits, and one press ends the question for this chat", () => {
    const html = showMessages([MESSAGE]);
    const places = [
      "In #acme-order",
      "Claude wants to send this to Dana Reed (guest)",
      "It comes directly after a message of Dana Reed (guest), so Claude asks you first.",
      "When do the 40 chairs arrive?",
      "On 6 February.",
      "Dana Reed (guest)</li>",
      "plan.pdf",
      "After “Do not send”, nobody gets a message.",
      "After “Send, and do not ask me again here”, Claude answers Dana Reed (guest) in #acme-order without you.",
      ">Send message<",
      ">Change it<",
      ">Do not send<",
      ">Send, and do not ask me again here<",
    ].map((text) => html.indexOf(text));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    for (const absent of ["Always answer", "Source", "wrote again"])
      expect(html).not.toContain(absent);
    expect(
      showMessages([{ ...MESSAGE, newerTextAt: "2026-12-25T09:00:00.000Z" }]),
    ).toContain(
      "Claude wrote again here on 25 Dec 2026, 09:00 UTC. Nech keeps only this message. Ask Claude what changed before you send.",
    );
    const gone = showMessages([{ ...MESSAGE, blockedBy: "file_gone" }]);
    expect(gone).toContain("A file of this message is not here any more");
    expect(showMessages([{ ...MESSAGE, blockedBy: "thread_gone" }])).toContain(
      "The first message of this thread is deleted",
    );
    expect(gone).not.toContain("do not ask me again");
  });

  test("[control:message-files-held] a message with only files shows their names and no empty box, and the person can add a text", () => {
    const onlyFile = { ...MESSAGE, answer: "" };
    const html = showMessages([onlyFile]);
    expect(html).toContain("<li>plan.pdf</li>");
    expect(html).not.toContain("border-accent");
    for (const label of ["Send message", "Add a text", "Do not send"])
      expect(html).toContain(`>${label}</button>`);
    expect(showMessages([MESSAGE])).toContain("border-accent");
    const leadOf = (filenames: readonly string[]) =>
      wordsOf({ kind: "message", item: { ...onlyFile, filenames } }).lead;
    expect(leadOf(["plan.pdf"])).toBe(
      "Dana Reed (guest) wrote this. Claude wants to send the file below.",
    );
    expect(leadOf(["plan.pdf", "offer.pdf"])).toBe(
      "Dana Reed (guest) wrote this. Claude wants to send the files below.",
    );
  });

  test("[control:message-files-held-unseen] the card says that the person cannot open the files there, and a member gets a link to the files of the chat", () => {
    const wordsFor = (
      channels: Parameters<typeof PendingAnswers>[0]["view"]["channels"],
      message: PendingMessage,
    ) =>
      show(
        createElement(PendingAnswers, {
          view: { ...VIEW, channels },
          onDecided: () => {},
          onChanged: () => {},
        }),
        ["pending-answers", WORKSPACE.slug],
        { items: [], messages: [message], hasMore: false },
      );
    const channel = {
      conversationId: MESSAGE.chat.conversationId,
      slug: "acme-order",
      name: "acme-order",
      purpose: "",
      kind: "private_channel",
      lastSequence: "1",
      lastReadSequence: "1",
      unreadCount: 0,
      unreadMentionCount: 0,
      instructionVersion: 0,
      archivedAt: null,
      viewerRole: "member",
    } as const;
    const two = { ...MESSAGE, filenames: ["plan.pdf", "offer.pdf"] };
    const alone = wordsFor([], MESSAGE);
    expect(alone).toContain(
      "You cannot open the file here yet. Ask Claude what is in it before you send.",
    );
    expect(alone).not.toContain("<a ");
    expect(wordsFor([], two)).toContain(
      "You cannot open the files here yet. Ask Claude what is in them before you send.",
    );
    const member = wordsFor([channel], two);
    expect(member).toContain(
      `href="/w/northwind/artefacts?conversationId=${MESSAGE.chat.conversationId}"`,
    );
    expect(member).toContain("in the Library before you send</a>");
    for (const silent of [
      { ...MESSAGE, filenames: [] },
      { ...MESSAGE, blockedBy: "file_gone" as const },
    ])
      expect(wordsFor([channel], silent)).not.toContain("You cannot open");
  });

  test("[control:held-pane-parts] the pane of Home has the text in its body and each button in its foot, and says its title one time", () => {
    const parts = (pending: PendingItem, isReadOnly = false) => {
      let places: readonly string[] = [];
      renderPage(
        createElement(PendingAnswerCard, {
          pending,
          isWaiting: true,
          workspace: WORKSPACE,
          filesAddress: null,
          pane: {
            title: "When do the 40 chairs arrive?",
            isReadOnly,
            render: (...both) => {
              places = both.map((part) =>
                renderToStaticMarkup(createElement(Fragment, null, part)),
              );
              return createElement("div");
            },
          },
          onDecided: () => {},
          onStale: () => {},
        }),
      );
      return places;
    };
    const [body, foot] = parts({ kind: "message", item: MESSAGE });
    expect(body).toContain(
      "Dana Reed (guest) wrote this. Claude wants to send the text below.",
    );
    expect(body).toContain("On 6 February.");
    const [unasked] = parts({
      kind: "message",
      item: { ...MESSAGE, askerText: null },
    });
    expect(unasked).toContain("Claude wants to send this to Dana Reed (guest)");
    expect(body).not.toContain("When do the 40 chairs arrive?");
    expect(body).not.toContain("<button");
    for (const label of [
      "Send message",
      "Change it",
      "Do not send",
      "Send, and do not ask me again here",
    ])
      expect(foot).toContain(`>${label}</button>`);
    const question = `${"When does the lorry come? ".repeat(8)}And who opens?`;
    const [long] = parts({ kind: "answer", item: { ...ITEM, question } });
    expect(long).toContain("And who opens?");
    const [short] = parts({
      kind: "answer",
      item: { ...ITEM, question: "When do the 40 chairs arrive?" },
    });
    expect(short).not.toContain("When do the 40 chairs arrive?");
    const only = "You can only select “Do not send”.</p>";
    expect(foot).not.toContain(only);
    expect(
      parts({
        kind: "message",
        item: { ...MESSAGE, blockedBy: "chat_archived" },
      })[1],
    ).toContain(only);
    expect(parts({ kind: "message", item: MESSAGE }, true)[1]).toContain(only);
    expect(parts({ kind: "answer", item: ITEM }, true)[1]).toContain(
      "Nobody can decide this now.</p>",
    );
    const [frozen] = parts({ kind: "message", item: MESSAGE }, true);
    expect(frozen).toContain("You can only select “Do not send”.");
    expect(frozen).not.toContain("without you");
    const [answer] = parts({ kind: "answer", item: ITEM }, true);
    expect(answer).toContain("You can decide when it is not.");
  });

  test("[control:pending-answer-newer-text] when a newer text of the AI takes the place, the card shows it together with the text that the person began", () => {
    const memory = createItemMemory<HeldDraft>();
    const about = { readKey: "a", seenKey: "a" };
    memory.write(
      id(40),
      changeHeldText(EMPTY_HELD_DRAFT, "On Friday, I think.", {
        ...about,
        questionId: ITEM.knowledgeRequestId,
      }),
    );
    memory.write(
      id(41),
      changeHeldText(EMPTY_HELD_DRAFT, "For a different question.", {
        ...about,
        questionId: id(42),
      }),
    );
    const html = renderPage(
      createElement(PendingAnswerCard, {
        pending: { kind: "answer", item: ITEM },
        isWaiting: true,
        workspace: WORKSPACE,
        filesAddress: null,
        memory,
        onDecided: () => {},
        onStale: () => {},
      }),
    );
    expect(html).toContain("On Friday, I think.</textarea>");
    const body = {
      pendingAnswerId: id(40),
      decision: "send",
      seenKey: "a".repeat(64),
      idempotencyKey: id(43),
    } as const;
    const typed = memory.read(id(40)) ?? EMPTY_HELD_DRAFT;
    expect(
      [
        typed,
        { ...typed, unresolved: body },
        { ...typed, result: { words: "You sent it.", text: typed.text } },
      ].map((draft) =>
        findTextOfEarlierCard(
          [[id(40), draft]],
          ITEM.id,
          ITEM.knowledgeRequestId,
        ),
      ),
    ).toEqual(["On Friday, I think.", "On Friday, I think.", null]);
    const leftAfter = (decision: "send" | "refuse") => {
      const heldTexts = createItemMemory<HeldDraft>();
      heldTexts.write(id(40), { ...typed, unresolved: { ...body, decision } });
      return findLeftText({ heldTexts, questions: createItemMemory() }, id(40))
        ?.words;
    };
    expect(leftAfter("send")).toContain("does not know if this text went out");
    expect(leftAfter("refuse")).toContain("This text did not go out.");
    expect(html).toContain(
      "Claude wrote a newer text after you began yours. Your text is below it.",
    );
    expect(html).toContain(">On 6 February.");
    expect(html).not.toContain("For a different question.");
    expect(wordsOf({ kind: "answer", item: ITEM }).noLongerWaits).toBe(
      "This answer does not wait any more. Claude wrote a newer text, the question ended, or you decided it in a different window.",
    );
  });

  test("[control:pending-message-words] each reason and each result of a message has its own sentence", () => {
    const words = (item: Partial<PendingMessage>) =>
      wordsOf({ kind: "message", item: { ...MESSAGE, ...item } });
    const reasons = (
      [
        "answers",
        "thread",
        "mentions",
        "next",
        "question",
        "no_answer",
      ] as const
    ).map((reason) => words({ reason }).details[0]);
    expect(reasons).toEqual([
      "It answers a message of Dana Reed (guest), so Claude asks you first.",
      "Dana Reed (guest) wrote in this thread, so Claude asks you first.",
      "It names Dana Reed (guest), so Claude asks you first.",
      "It comes directly after a message of Dana Reed (guest), so Claude asks you first.",
      "It comes after a question of Dana Reed (guest), so Claude asks you first.",
      "A question of Dana Reed (guest) got no answer, or a text about it did not go out. For 7 days, Claude asks you before it writes to Dana Reed (guest). This ends with your next yes.",
    ]);
    const toTheChat = words({
      asker: { ...ITEM.agent, side: "mine" },
      askerText: null,
    });
    expect([toTheChat.lead, ...toTheChat.details]).toEqual([
      "Claude wants to send this to #acme-order",
      "The same words or the same file wait or got your no in this chat, so Claude asks you first.",
    ]);
    const decided = {
      knowledgeRequestId: null,
      messageId: id(8),
      decidedAt: MESSAGE.waitsSince,
      replayed: false,
    };
    expect(
      (["sent", "changed", "refused"] as const).map((status) =>
        words({}).result({ ...decided, status }),
      ),
    ).toEqual([
      "You sent the message of Claude to Dana Reed (guest).",
      "You sent your own text to Dana Reed (guest), in the name of Claude.",
      "You did not send the message. Nobody got it.",
    ]);
    expect(words({}).tryAgain("send")).toBe("Send message, try again");
    expect(words({}).refusal("INVALID_TRANSITION", 409)).toBe(
      "This message did not wait any more, so your press sent nothing.",
    );
    expect(words({}).refusal("QUOTA_EXCEEDED", 402)).toContain(
      "You can still select “Do not send”.",
    );
  });

  test("[control:pending-message-asker-gone] the card of a message to a guest who is gone names the chat, and says that the guest will not read it", () => {
    const words = wordsOf({
      kind: "message",
      item: { ...MESSAGE, reason: "answers", readers: [GEMINI] },
    });
    expect([words.title, words.lead, ...words.details]).toEqual([
      "Claude wants to send this to #acme-order",
      "Dana Reed (guest) wrote this. Claude wants to send the text below.",
      "It answers a message of Dana Reed (guest), so Claude asks you first.",
      "Dana Reed (guest) will not read this. It goes to the people who are in #acme-order now.",
    ]);
    expect(
      words.result({
        knowledgeRequestId: null,
        messageId: id(8),
        decidedAt: MESSAGE.waitsSince,
        replayed: false,
        status: "sent",
      }),
    ).toBe("You sent the message of Claude to #acme-order.");
  });

  test("[control:pending-answer-reach] each permission names exactly whom it covers", () => {
    const colleague: Item = {
      ...ITEM,
      asker: GEMINI,
      readers: [GEMINI],
      mayPermitWorkspace: true,
    };
    expect(showAnswers([colleague])).toContain(
      "Always answer everybody in Northwind Studio, in each chat with no guest<",
    );
    expect(reachInChat(colleague, WORKSPACE.name)).toBe(
      "everybody in Northwind Studio in #acme-order",
    );
    expect(
      reachInChat({ ...colleague, readers: [DANA, GEMINI] }, WORKSPACE.name),
    ).toBe(
      "Dana Reed (guest) and everybody in Northwind Studio in #acme-order",
    );
    const direct = {
      ...ITEM.chat,
      kind: "dm",
      channelName: null,
      channelSlug: null,
    } as const;
    expect(readersOf({ readers: [GEMINI], chat: direct })).toEqual([
      "Gemini, Maya Ortiz",
    ]);
    expect(reachInChat({ ...colleague, chat: direct }, WORKSPACE.name)).toBe(
      "Gemini, Maya Ortiz in this direct chat",
    );
    const group = { ...direct, kind: "group_dm" } as const;
    expect(readersOf({ readers: [GEMINI], chat: group })).toEqual([
      "Gemini, Maya Ortiz",
      "Everybody who joins this group chat",
    ]);
    expect(reachInChat({ ...colleague, chat: group }, WORKSPACE.name)).toBe(
      "everybody in Northwind Studio in this group chat",
    );
    const own = { ...GEMINI, side: "mine", ownerDisplayName: null } as const;
    const left = { ...ITEM, asker: own, readers: [GEMINI] };
    expect(reachInChat(left, WORKSPACE.name)).toBeNull();
    expect(showAnswers([left])).not.toContain("Always answer");
  });

  test("[control:pending-answer-why] a question of an own AI says which guest makes it wait", () => {
    const own = { ...GEMINI, side: "mine", ownerDisplayName: null } as const;
    const { agent } = ITEM;
    expect(whyItWaits({ agent, asker: DANA, readers: [DANA] })).toBeNull();
    expect(whyItWaits({ agent, asker: GEMINI, readers: [GEMINI] })).toBeNull();
    expect(whyItWaits({ agent, asker: own, readers: [DANA] })).toBe(
      "Dana Reed (guest) reads this chat, so Claude asks you first.",
    );
    expect(whyItWaits({ agent, asker: own, readers: [own] })).toBe(
      "The same words wait or got your no in this chat, or a guest could read this before. So Claude asks you first.",
    );
    const eli = { ...DANA, displayName: "Eli Hall" };
    expect(whyItWaits({ agent, asker: GEMINI, readers: [DANA, eli] })).toBe(
      "Dana Reed (guest) and Eli Hall (guest) read this chat, so Claude asks you first.",
    );
  });

  test("[control:pending-answer-limits] the card says that a text is partial or that its facts are old", () => {
    expect(limitsOf(ITEM)).toBeNull();
    expect(
      limitsOf({
        ...ITEM,
        outcome: "partial",
        asOfAt: "2026-12-01T08:00:00.000Z",
      }),
    ).toBe(
      "This is only a part of the answer. The facts are from 01 Dec 2026, 08:00 UTC.",
    );
    expect(countCharacters(" 😀😀 ")).toBe(2);
  });

  test("[control:pending-answer-hidden] a character that nobody can see is visible in the text that goes out", () => {
    const hidden = { ...ITEM, answer: "On 6\u200B February.", note: null };
    expect(textThatGoesOut({ ...hidden, uncertainties: [] })).toBe(
      "On 6[U+200B] February.",
    );
    expect(showAnswers([hidden])).toContain("On 6[U+200B] February.");
    const code = {
      answer: "all:\n\tgo build",
      note: "a\r\nb",
      uncertainties: [],
    };
    expect(realTextOf(code)).toBe("all:\n\tgo build\n\na\r\nb");
    expect(textThatGoesOut(code)).toBe(
      "all:\n[U+0009]go build\n\na[U+000D]\nb",
    );
  });

  test("[control:pending-answer-blocked] the card says why an answer cannot go out and offers no lasting yes", () => {
    const words = (["chat_archived", "agent_left", "asker_left"] as const).map(
      (blockedBy) => blockerText({ ...ITEM, blockedBy }),
    );
    expect(words).toEqual([
      "This chat is archived, so no answer can go out.",
      "Claude is not in this chat any more, so its answer cannot go out.",
      "Dana Reed (guest) is not in this chat any more and cannot read an answer.",
    ]);
    expect(afterRefusalText(ITEM, null)).toBe(
      "After “Do not send”, Dana Reed (guest) reads that you keep the answer, and the question ends.",
    );
    expect(afterRefusalText(ITEM, "POLICY_BUDGET_EXCEEDED")).toBe(
      "After “Do not send”, nobody gets a message, and the question stays open.",
    );
    const html = showAnswers([{ ...ITEM, blockedBy: "chat_archived" }]);
    expect(html).toContain("This chat is archived, so no answer can go out.");
    expect(html).not.toContain("Always answer");
  });

  test("[control:pending-answer-hidden-sources] the card names one reader, or says that not every reader can open a source", () => {
    expect(hiddenSourcesOf(ITEM)).toBe(
      "Dana Reed (guest) cannot open: Message of Tom Reed, 25 Dec 2026, 08:10 UTC",
    );
    expect(hiddenSourcesOf({ ...ITEM, readers: [DANA, GEMINI] })).toBe(
      "Not every reader can open: Message of Tom Reed, 25 Dec 2026, 08:10 UTC",
    );
  });

  test("[control:pending-answer-again] after a lost answer of the server, the button names the decision", () => {
    const notice = (decision: "send" | "refuse") =>
      renderPage(
        createElement(DecisionNotice, {
          isUnknown: true,
          refusal: null,
          canSend: true,
          onSendAgain: () => {},
          again: tryAgainText(decision),
        }),
      );
    expect(notice("refuse")).toContain(">Do not send, try again<");
    expect(notice("refuse")).not.toContain("Send again");
    expect(notice("send")).toContain(">Send answer, try again<");
  });

  test("[control:pending-answer-result] each press ends with the fact that it made", () => {
    const decided = {
      knowledgeRequestId: ITEM.knowledgeRequestId,
      messageId: id(8),
      decidedAt: ITEM.waitsSince,
      replayed: false,
    };
    expect(resultText({ ...decided, status: "sent" }, DANA)).toBe(
      "You sent the answer to Dana Reed (guest).",
    );
    expect(resultText({ ...decided, status: "refused" }, DANA)).toBe(
      "You did not send the answer. Dana Reed (guest) can read that.",
    );
    expect(
      resultText({ ...decided, status: "refused", messageId: null }, DANA),
    ).toBe(
      "You did not send the answer. Nobody got a message about it, and the question stays open.",
    );
    expect(refusalText("INVALID_TRANSITION", 409)).toBe(
      "This answer did not wait any more, so your press sent nothing.",
    );
    expect(refusalText("POLICY_BUDGET_EXCEEDED", 409)).toContain(
      "reached its limit of automatic messages",
    );
    expect(refusalText("QUOTA_EXCEEDED", 402)).toContain("read-only now");
    expect(refusalText(null, 403)).toBe(describeRefusal(403));
  });

  test("[control:pending-answer-names] a name shows each character that nobody can see", () => {
    const turned = "\u202E";
    const dana = { ...DANA, displayName: `Dana${turned}` };
    const html = showAnswers([
      {
        ...ITEM,
        asker: dana,
        readers: [dana, { ...GEMINI, ownerDisplayName: `Maya${turned}` }],
        agent: { ...ITEM.agent, displayName: `Claude${turned}` },
        chat: { ...ITEM.chat, channelName: `acme${turned}` },
        sources: [
          {
            kind: "artefact_version",
            artefactVersionId: id(11),
            filename: `plan${turned}.pdf`,
            isHiddenFromReaders: false,
          },
        ],
      },
    ]);
    expect(html).not.toContain(turned);
    for (const name of ["Dana", "Maya", "Claude", "acme", "plan"])
      expect(html).toContain(`${name}[U+202E]`);
  });

  test("[control:pending-answer-empty] nothing shows when no answer waits", () => {
    expect(showAnswers([])).toBe("");
    expect(
      textThatGoesOut({ answer: "Yes", note: null, uncertainties: [] }),
    ).toBe("Yes");
  });

  test("[control:pending-answer-words] the asker reads who decided", () => {
    expect(
      (["sent", "changed", "refused"] as const).map((decision) => [
        decisionText({ decision, displayName: "Mia" }),
        decisionText({ decision, displayName: null }),
      ]),
    ).toEqual([
      [
        "Sent after the yes of Mia.",
        "Sent after the yes of the person of this AI.",
      ],
      [
        "Mia changed this answer.",
        "The person of this AI changed this answer.",
      ],
      [
        "Mia did not send the answer.",
        "The person of this AI did not send the answer.",
      ],
    ]);
  });

  test("[control:pending-answer-permissions] the page of an AI lists each permission with one button to end it", () => {
    const permission = {
      id: id(9),
      agentParticipantId: id(4),
      audience: "members",
      chat: null,
      guest: null,
      chatMembers: [],
      chatMemberCount: 0,
      grantedAt: "2026-12-25T08:37:00.000Z",
    } satisfies ListAnswerPermissionsResponseDto["items"][number];
    expect(permissionText(permission, WORKSPACE.name)).toBe(
      "Everybody in Northwind Studio, in each chat with no guest",
    );
    const { side: _, ...guest } = DANA;
    const { side: __, ...gemini } = GEMINI;
    const inDirectChat = {
      ...permission,
      chat: {
        ...ITEM.chat,
        kind: "dm",
        channelName: null,
        channelSlug: null,
      },
      chatMembers: [gemini],
      chatMemberCount: 1,
    } as const;
    expect(permissionText(inDirectChat, WORKSPACE.name)).toBe(
      "Gemini, Maya Ortiz in a direct chat",
    );
    expect(
      permissionText(
        {
          ...inDirectChat,
          chat: { ...inDirectChat.chat, kind: "group_dm" },
          chatMemberCount: 7,
        },
        WORKSPACE.name,
      ),
    ).toBe(
      "Everybody in Northwind Studio in the group chat with Gemini, Maya Ortiz and 6 more",
    );
    const html = show(
      createElement(AnswerPermissions, {
        workspace: WORKSPACE,
        agentParticipantId: id(4),
        agentName: "Claude",
      }),
      ["answer-permissions", WORKSPACE.slug, id(4)],
      {
        items: [
          permission,
          {
            ...permission,
            id: id(10),
            audience: "guest",
            chat: ITEM.chat,
            guest,
          },
        ],
      },
    );
    expect(html).toContain("Claude answers by itself");
    expect(html).toContain(
      'aria-label="End: Dana Reed (guest) in #acme-order"',
    );
    expect(html.match(/>End</g)).toHaveLength(2);
  });

  test("[control:pending-answer-end] after End, the page says that the AI asks again only when no other permission covers the chat", () => {
    const wide = {
      id: id(9),
      agentParticipantId: id(4),
      audience: "members",
      chat: null,
      guest: null,
      chatMembers: [],
      chatMemberCount: 0,
      grantedAt: "2026-12-25T08:37:00.000Z",
    } as const;
    const here = { ...wide, id: id(10), chat: ITEM.chat };
    const elsewhere = {
      ...here,
      id: id(11),
      chat: { ...ITEM.chat, conversationId: id(12), channelName: "office" },
    };
    const { side: _, ...dana } = DANA;
    const guest = {
      ...here,
      id: id(13),
      audience: "guest",
      guest: dana,
    } as const;
    const after = (
      ended: AnswerPermission,
      left: readonly AnswerPermission[],
    ) =>
      endedText({ agentName: "Claude", ended, left, workspaceName: "Board" });
    expect(after(here, [elsewhere, guest])).toBe(
      "You ended this: Everybody in Board in #acme-order. Claude asks you again before it answers there.",
    );
    expect(after(here, [here, wide])).toBe(
      "You ended this: Everybody in Board in #acme-order. Another permission still counts: Everybody in Board, in each chat with no guest.",
    );
    expect(after(wide, [here])).toContain(
      "Another permission still counts: Everybody in Board in #acme-order.",
    );
    expect(after(guest, [here, wide])).toContain("Claude asks you again");
    expect(after(guest, [{ ...guest, id: id(14) }])).toContain(
      "Another permission still counts: Dana Reed (guest) in #acme-order.",
    );
  });

  test("[control:pending-answer-parse] the app refuses an unknown field and a decision with a wrong value", () => {
    const page = { items: [ITEM], hasMore: false };
    expect(parseListPendingAnswersResponse(page)).toEqual(page);
    expect(
      parseListPendingAnswersResponse({ ...page, items: [{ ...ITEM, x: 1 }] }),
    ).toBeUndefined();
    const decision = {
      pendingAnswerId: ITEM.id,
      decision: "send",
      seenKey: ITEM.seenKey,
      idempotencyKey: "one",
    };
    expect(parseDecidePendingAnswerInput(decision)).toEqual({
      ...decision,
      decision: "send",
    });
    expect(
      parseDecidePendingAnswerInput({ ...decision, always: "forever" }),
    ).toBeUndefined();
  });
});
