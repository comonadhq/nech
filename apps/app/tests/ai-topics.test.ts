import { afterEach, describe, expect, test } from "bun:test";
import {
  AI_SETUP_QUESTION,
  type GetParticipantResponseDto,
  type ParticipantProfileDto,
} from "@nech/contracts";
import { QueryClient } from "@tanstack/react-query";
import { createElement } from "react";
import {
  fetchTopicsQuestion,
  saveAiTopics,
} from "../src/components/ai-topics/ai-topics-api";
import {
  AiTopicsDraftsProvider,
  endTopic,
  isTyped,
  startAiTopicsDraft,
  type AiTopicsDraft,
} from "../src/components/ai-topics/ai-topics-draft";
import { AiTopicsPanel } from "../src/components/ai-topics/ai-topics-panel";
import { AiTopicsStep } from "../src/components/ai-topics/ai-topics-step";
import { createItemMemory } from "../src/lib/item-memory";
import { renderPage } from "./render-page";

const PERSON_ID = "11111111-1111-4111-8111-111111111111";
const AI_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_AI_ID = "33333333-3333-4333-8333-333333333333";
const CHAT_ID = "44444444-4444-4444-8444-444444444444";
const MESSAGE_ID = "66666666-6666-4666-8666-666666666666";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function answerWith(respond: (path: string, init?: RequestInit) => Response) {
  const stub = async (input: string | URL | Request, init?: RequestInit) =>
    respond(input instanceof Request ? input.url : input.toString(), init);
  globalThis.fetch = Object.assign(stub, {
    preconnect: realFetch.preconnect,
  });
}

function profileOf(
  saved: Pick<ParticipantProfileDto, "description" | "knowledgeDomains">,
): GetParticipantResponseDto {
  return {
    participant: {
      participantId: AI_ID,
      handle: "claude",
      displayName: "Claude",
      kind: "agent",
      role: "member",
      ownerParticipantId: PERSON_ID,
      capabilities: [],
      profileRevision: 3,
      active: true,
      ...saved,
    },
  };
}

function renderStep(profile: GetParticipantResponseDto, answer: string | null) {
  const client = new QueryClient();
  client.setQueryData(["ai-topics-opened", AI_ID], profile);
  return renderPage(
    createElement(AiTopicsStep, {
      workspaceSlug: "team",
      participantId: AI_ID,
      answer:
        answer === null ? { kind: "none" } : { kind: "text", text: answer },
      saved: null,
      onSaved: () => {},
    }),
    client,
  );
}

function question(
  overrides: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return {
    id: "55555555-5555-4555-8555-555555555501",
    conversationId: CHAT_ID,
    correlationId: "55555555-5555-4555-8555-555555555501",
    requesterParticipantId: PERSON_ID,
    recipientParticipantId: AI_ID,
    originMessageId: MESSAGE_ID,
    status: "open",
    question: AI_SETUP_QUESTION,
    purpose: "Know what to ask.",
    domains: [],
    persistencePreference: "none",
    followUpAllowed: false,
    sourcesRequested: false,
    overdue: false,
    responseOutcome: null,
    terminalAt: null,
    createdAt: "2026-12-25T10:00:00.000Z",
    updatedAt: "2026-12-25T10:00:00.000Z",
    expiresAt: "2026-12-26T10:00:00.000Z",
    expiryTrigger: null,
    ...overrides,
  };
}

describe("what others can ask an AI", () => {
  test("[control:ai-topics-form] the person sees the sentence and the topics of the AI as text that they can change", () => {
    const html = renderStep(
      profileOf({ description: null, knowledgeDomains: [] }),
      "I can read the mail of Mia <script>.\nTopics: school mail, calendar",
    );
    expect(html).toContain("What can others ask Claude about?");
    expect(html).toContain(">I can read the mail of Mia &lt;script&gt;.<");
    expect(html).toContain('value="school mail, calendar"');
    expect(html).toContain(">Save<");
  });

  test("[control:ai-topics-dropped] a topic that Nech cannot save is named before the person saves", () => {
    const html = renderStep(
      profileOf({ description: null, knowledgeDomains: [] }),
      "I know the taxes of Mia.\nTopics: налоги, mail",
    );
    expect(html).toContain('value="налоги, mail"');
    expect(html).toContain("Nech cannot save these topics: налоги.");
  });

  test("[control:ai-topics-saved-wins] a new answer does not replace the text that the person saved", () => {
    const html = renderStep(
      profileOf({
        description: "I know the calendar of Mia.",
        knowledgeDomains: ["school-run"],
      }),
      "I can read the bank account of Mia.",
    );
    expect(html).toContain("Others here see this now.");
    expect(html).toContain(">I know the calendar of Mia.<");
    expect(html).toContain('value="school run"');
    expect(html).not.toContain("bank account");
  });

  test("[control:ai-topics-saved-topics] saved topics with no sentence stay in the form, and the AI gives only the sentence", () => {
    const html = renderStep(
      profileOf({ description: null, knowledgeDomains: ["school-run", "tax"] }),
      "I can read the mail of Mia.\nTopics: mail",
    );
    expect(html).toContain('value="school run, tax"');
    expect(html).toContain(">I can read the mail of Mia.<");
    expect(html).toContain(
      "Others here see these topics now. Claude wrote the sentence.",
    );
  });

  test("[control:ai-topics-draft] the profile shows the typed text again after its form was gone", () => {
    const { participant } = profileOf({
      description: "I know the mail.",
      knowledgeDomains: ["mail"],
    });
    const start = startAiTopicsDraft(participant, { kind: "not_asked" });
    const typed = { ...start, sentence: "I know the mail of the shop." };
    expect([start, typed].map(isTyped)).toEqual([false, true]);
    const drafts = createItemMemory<AiTopicsDraft | null>();
    drafts.write(AI_ID, typed);
    const showPanel = (participantId: string) =>
      renderPage(
        createElement(
          AiTopicsDraftsProvider,
          { value: drafts },
          createElement(AiTopicsPanel, {
            workspaceSlug: "team",
            profile: { ...participant, participantId },
          }),
        ),
      );
    expect(showPanel(AI_ID)).toContain(">I know the mail of the shop.<");
    expect(showPanel(OTHER_AI_ID)).not.toContain("ai-topics-form");
  });

  test("[control:ai-topics-enter] Enter ends a topic with one comma", () => {
    expect(["", "mail", "mail, tax ", "mail, "].map(endTopic)).toEqual([
      "",
      "mail, ",
      "mail, tax, ",
      "mail, ",
    ]);
  });

  test.each([
    { name: "no question", requests: [], expected: { status: "not_asked" } },
    {
      name: "a question to a different AI",
      requests: [question({ recipientParticipantId: OTHER_AI_ID })],
      expected: { status: "not_asked" },
    },
    {
      name: "a question that ended with no answer",
      requests: [question({ status: "expired", expiryTrigger: "sweep" })],
      expected: { status: "no_answer" },
    },
    {
      name: "a newer question after an ended one",
      requests: [
        question({ status: "expired", expiryTrigger: "sweep" }),
        question({
          id: "55555555-5555-4555-8555-555555555502",
          createdAt: "2026-12-25T12:00:00.000Z",
        }),
      ],
      expected: { status: "waiting", askedAt: "2026-12-25T12:00:00.000Z" },
    },
  ])(
    "[control:ai-topics-question-state] $name",
    async ({ requests, expected }) => {
      answerWith(() =>
        Response.json({ requests, hasMore: false, nextCursor: null }),
      );
      expect(
        await fetchTopicsQuestion({
          workspaceSlug: "team",
          participantId: AI_ID,
          signal: new AbortController().signal,
        }),
      ).toEqual(expected);
    },
  );

  test("[control:ai-topics-question-pages] a question behind 25 newer ones is found", async () => {
    const paths: string[] = [];
    answerWith((path) => {
      paths.push(path);
      return Response.json(
        path.includes("cursor=next")
          ? { requests: [question({})], hasMore: false, nextCursor: null }
          : { requests: [], hasMore: true, nextCursor: "next" },
      );
    });
    expect(
      await fetchTopicsQuestion({
        workspaceSlug: "team",
        participantId: AI_ID,
        signal: new AbortController().signal,
      }),
    ).toEqual({ status: "waiting", askedAt: "2026-12-25T10:00:00.000Z" });
    expect(paths).toHaveLength(2);
  });

  test("[control:ai-topics-stale-save] a save over a newer text writes nothing and shows the newer text", async () => {
    const bodies: unknown[] = [];
    const newer = profileOf({
      description: "I know the mail.",
      knowledgeDomains: [],
    });
    answerWith((path, init) => {
      if (init?.method !== "POST") return Response.json(newer);
      bodies.push([path, JSON.parse(String(init.body))]);
      return Response.json(
        { error: { code: "CONFLICT", message: "Profile changed." } },
        { status: 409 },
      );
    });
    expect(
      await saveAiTopics({
        workspaceSlug: "team",
        participantId: AI_ID,
        description: "I know the calendar.",
        knowledgeDomains: ["calendar"],
        expectedRevision: 2,
      }),
    ).toEqual({ kind: "changed", profile: newer.participant });
    expect(bodies).toEqual([
      [
        `/api/workspaces/team/participants/${AI_ID}/describe`,
        {
          description: "I know the calendar.",
          knowledgeDomains: ["calendar"],
          expectedRevision: 2,
        },
      ],
    ]);
  });
});
