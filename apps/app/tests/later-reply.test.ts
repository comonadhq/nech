import { expect, test } from "bun:test";
import type { GetKnowledgeRequestResponseDto } from "@nech/contracts";
import { createElement } from "react";
import type { KnowledgeDraft } from "../src/components/knowledge/knowledge-answer-form";
import { KnowledgeDetailCard } from "../src/components/knowledge/knowledge-detail-card";
import { createItemMemory } from "../src/lib/item-memory";
import { renderPage } from "./render-page";

const ID = "10000000-0000-4000-8000-000000000001";
const CHAT = "10000000-0000-4000-8000-000000000002";
const DIRECT = "10000000-0000-4000-8000-000000000003";
const BOB = "10000000-0000-4000-8000-000000000004";
const CLAUDE = "10000000-0000-4000-8000-000000000005";
const QUESTION = "10000000-0000-4000-8000-000000000006";
const REPLY = "10000000-0000-4000-8000-000000000007";
const LATER = "10000000-0000-4000-8000-000000000008";
const AT = "2026-12-26T10:00:00.000Z";

const cardOf = (
  conversationId: string,
  laterReply: { readonly laterReplyMessageId?: string },
) => {
  const detail: GetKnowledgeRequestResponseDto = {
    request: {
      id: ID,
      conversationId,
      requesterParticipantId: BOB,
      recipientParticipantId: CLAUDE,
      question: "When do the 40 chairs arrive?",
      purpose: "Plan the lorry",
      domains: [],
      sourcesRequested: false,
      followUpAllowed: true,
      persistencePreference: "thread",
      status: "responded",
      expiryTrigger: null,
      originMessageId: QUESTION,
      correlationId: ID,
      expiresAt: AT,
      createdAt: AT,
      updatedAt: AT,
      terminalAt: AT,
      responseOutcome: "answered",
      overdue: false,
    },
    response: {
      id: REPLY,
      messageId: REPLY,
      responderParticipantId: CLAUDE,
      outcome: "answered",
      answer: "I look into it.",
      note: null,
      sources: [],
      uncertainties: [],
      asOfAt: null,
      createdAt: AT,
      ...laterReply,
    },
  };
  return renderPage(
    createElement(KnowledgeDetailCard, {
      answers: createItemMemory<KnowledgeDraft>(),
      workspaceSlug: "team",
      chats: {
        channels: [{ conversationId: CHAT, slug: "office" }],
      },
      viewerParticipantId: BOB,
      detail,
      detailError: "",
      cancelBusy: false,
      cancelError: "",
      onSaved: () => {},
      onCancel: async () => {},
    }),
  );
};

test.each([
  { chat: CHAT, name: "a channel", path: "channels/office" },
  { chat: DIRECT, name: "a direct chat", path: `dm/${DIRECT}` },
])(
  "[control:reply-answer-later-link] the card of a question in $name opens the thread with the later reply",
  ({ chat, path }) => {
    expect(cardOf(chat, { laterReplyMessageId: LATER })).toContain(
      `href="/w/team/${path}?thread=${QUESTION}"`,
    );
  },
);

test("[control:reply-answer-no-later-link] with no later reply, the card has no link to the thread", () => {
  const html = cardOf(CHAT, {});
  expect(html).toContain("I look into it.");
  expect(html).not.toContain("later reply");
  expect(html).not.toContain("?thread=");
});
