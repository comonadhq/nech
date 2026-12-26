import { afterEach, describe, expect, test } from "bun:test";
import {
  AI_SETUP_QUESTION,
  type GetParticipantResponseDto,
  type ParticipantProfileDto,
} from "@nech/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import {
  fetchQuestionsSince,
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
      next: null,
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

  test("[control:ai-topics-no-topics] after a reply with no topics, the profile says so and offers to ask again", () => {
    const { participant } = profileOf({
      description: null,
      knowledgeDomains: [],
    });
    const show = (status: "waiting" | "no_topics") => {
      const client = new QueryClient();
      client.setQueryData(["ai-topics", "team", AI_ID], {
        status,
        earlierAnswer: null,
      });
      return renderPage(
        createElement(
          QueryClientProvider,
          { client },
          createElement(AiTopicsPanel, {
            workspaceSlug: "team",
            profile: { ...participant, participantId: AI_ID },
          }),
        ),
      );
    };
    expect(show("no_topics")).toContain(
      "replied, but it wrote no topics yet. Ask it again, or write the text yourself.",
    );
    expect(show("no_topics")).toContain("Ask what it can help with</button>");
    expect(show("waiting")).not.toContain("Ask what it can help with");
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
      expected: { status: "no_answer", earlierAnswer: null },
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
      expected: { status: "waiting", earlierAnswer: null },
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

  test.each([
    { answer: "I know the mail.\nTopics: mail", shows: true },
    { answer: "Hello! I am ready.", shows: false },
  ])(
    '[control:ai-topics-question-earlier] while a new question waits, the pane offers the earlier answer "$answer": $shows',
    async ({ answer, shows }) => {
      const answered = question({
        status: "responded",
        responseOutcome: "answered",
        terminalAt: "2026-12-25T10:05:00.000Z",
      });
      const waiting = question({
        id: "55555555-5555-4555-8555-555555555502",
        createdAt: "2026-12-25T12:00:00.000Z",
      });
      answerWith((path) =>
        Response.json(
          path.includes(String(answered.id))
            ? {
                request: answered,
                response: {
                  id: "77777777-7777-4777-8777-777777777777",
                  messageId: MESSAGE_ID,
                  responderParticipantId: AI_ID,
                  outcome: "answered",
                  answer,
                  asOfAt: null,
                  note: null,
                  sources: [],
                  uncertainties: [],
                  createdAt: "2026-12-25T10:05:00.000Z",
                },
              }
            : {
                requests: [waiting, answered],
                hasMore: false,
                nextCursor: null,
              },
        ),
      );
      expect(
        await fetchTopicsQuestion({
          workspaceSlug: "team",
          participantId: AI_ID,
          signal: new AbortController().signal,
        }),
      ).toEqual({ status: "waiting", earlierAnswer: shows ? answer : null });
    },
  );

  test.each([
    {
      name: "a reply with no topics has its own state while the AI can still answer",
      answer: "I look into it.",
      expiresInMs: 60_000,
      question: { status: "no_topics", earlierAnswer: null },
    },
    ...[
      "I know the mail.\nTopics: mail",
      "I know the mail.\n\n**Topics:** mail, calendar",
      "I know the mail.\n\n## Topics\n\n* Mail\n* Calendar",
      "I know the mail. Topics: mail",
      "I know the mail.\nTopics：mail",
    ].map((answer) => ({
      name: `a reply with topics is the answer, as in ${JSON.stringify(answer)}`,
      answer,
      expiresInMs: 60_000,
      question: { status: "answered" as const, answer },
    })),
    {
      name: "the last reply counts after the time of the question",
      answer: "I know the mail.",
      expiresInMs: -60_000,
      question: { status: "answered", answer: "I know the mail." },
    },
  ])(
    "[control:ai-topics-early-reply] $name",
    async ({ answer, expiresInMs, question: expected }) => {
      const replied = question({
        status: "responded",
        responseOutcome: "answered",
        terminalAt: "2026-12-25T10:05:00.000Z",
        expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
      });
      answerWith((path) =>
        Response.json(
          path.includes(String(replied.id))
            ? {
                request: replied,
                response: {
                  id: MESSAGE_ID,
                  messageId: MESSAGE_ID,
                  responderParticipantId: AI_ID,
                  outcome: "answered",
                  answer,
                  asOfAt: null,
                  note: null,
                  sources: [],
                  uncertainties: [],
                  createdAt: "2026-12-25T10:05:00.000Z",
                },
              }
            : { requests: [replied], hasMore: false, nextCursor: null },
        ),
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

  test("[control:ai-topics-question-before-hello] the pane offers the newest earlier answer that has topics", async () => {
    const texts = [
      "Hello! I am ready.",
      "I know the mail.\nTopics: mail",
      "I know the bank.\nTopics: bank",
    ];
    const rows = texts.map((_, index) =>
      question({
        id: `55555555-5555-4555-8555-55555555551${index}`,
        status: "responded",
        responseOutcome: "answered",
        terminalAt: "2026-12-25T10:05:00.000Z",
        createdAt: `2026-12-25T0${9 - index}:00:00.000Z`,
      }),
    );
    const waiting = question({ createdAt: "2026-12-25T12:00:00.000Z" });
    answerWith((path) => {
      const index = rows.findIndex(({ id }) => path.includes(String(id)));
      return Response.json(
        index === -1
          ? { requests: [waiting, ...rows], hasMore: false, nextCursor: null }
          : {
              request: rows[index],
              response: {
                id: "77777777-7777-4777-8777-777777777777",
                messageId: MESSAGE_ID,
                responderParticipantId: AI_ID,
                outcome: "answered",
                answer: texts[index],
                asOfAt: null,
                note: null,
                sources: [],
                uncertainties: [],
                createdAt: "2026-12-25T10:05:00.000Z",
              },
            },
      );
    });
    expect(
      await fetchTopicsQuestion({
        workspaceSlug: "team",
        participantId: AI_ID,
        signal: new AbortController().signal,
      }),
    ).toEqual({
      status: "waiting",
      earlierAnswer: "I know the mail.\nTopics: mail",
    });
  });

  test.each([
    {
      name: "24 newer questions hide no question of the setup",
      pages: [
        ["setup 9", ...Array.from({ length: 24 }, () => "other 8")],
        ["setup 7", "other 6"],
      ],
      found: 2,
      reads: 2,
    },
    {
      name: "with two questions of the setup, Nech reads no further page",
      pages: [["setup 9", "setup 8"], ["setup 7"]],
      found: 2,
      reads: 1,
    },
    {
      name: "a page that is older than the approval is the last one",
      pages: [["setup 9", "other 4"], ["setup 3"]],
      found: 1,
      reads: 1,
    },
    {
      name: "a question from before the approval does not count",
      pages: [["other 9"], ["setup 4"]],
      found: 0,
      reads: 2,
    },
    {
      name: "after 8 pages, Nech stops",
      pages: Array.from({ length: 12 }, () => ["other 9"]),
      found: 0,
      reads: 8,
    },
  ])(
    "[control:ai-topics-since-pages] $name",
    async ({ pages, found, reads }) => {
      const paths: string[] = [];
      answerWith((path) => {
        paths.push(path);
        const page = Number(/cursor=page-(\d+)/u.exec(path)?.[1] ?? 0);
        return Response.json({
          requests: (pages[page] ?? []).map((row, index) => {
            const [kind, hour] = row.split(" ");
            return question({
              id: `55555555-5555-4555-8555-${String(page * 100 + index).padStart(12, "0")}`,
              createdAt: `2026-12-25T0${hour}:00:00.000Z`,
              ...(kind === "setup" ? {} : { question: "Is the mail there?" }),
            });
          }),
          hasMore: page + 1 < pages.length,
          nextCursor: page + 1 < pages.length ? `page-${page + 1}` : null,
        });
      });
      const questions = await fetchQuestionsSince({
        workspaceSlug: "team",
        participantId: AI_ID,
        since: "2026-12-25T05:00:00.000Z",
        signal: new AbortController().signal,
      });
      expect([questions.length, paths.length]).toEqual([found, reads]);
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
    ).toEqual({ status: "waiting", earlierAnswer: null });
    expect(paths).toHaveLength(2);
  });

  test.each([
    {
      name: "a different text shows, and nothing changes",
      newer: { description: "I know the mail.", knowledgeDomains: ["mail"] },
      revisions: [3],
      kind: "changed",
    },
    {
      name: "a new name of the AI does not stop the save",
      newer: { description: null, knowledgeDomains: [] },
      revisions: [3, 4],
      kind: "saved",
    },
    {
      name: "the own text from a lost answer counts as saved",
      newer: {
        description: "I know the calendar.",
        knowledgeDomains: ["calendar"],
      },
      revisions: [3],
      kind: "saved",
    },
  ] as const)(
    "[control:ai-topics-stale-save] $name",
    async ({ newer, revisions, kind }) => {
      const { participant: seen } = profileOf({
        description: null,
        knowledgeDomains: [],
      });
      const present = profileOf(newer);
      const participant = { ...present.participant, profileRevision: 4 };
      const sent: unknown[] = [];
      answerWith((path, init) => {
        if (init?.method !== "POST") return Response.json({ participant });
        const body: unknown = JSON.parse(String(init.body));
        sent.push([path, body]);
        return sent.length === 1
          ? Response.json(
              { error: { code: "CONFLICT", message: "Profile changed." } },
              { status: 409 },
            )
          : Response.json({
              participant: { ...participant, profileRevision: 5 },
            });
      });
      const text = {
        description: "I know the calendar.",
        knowledgeDomains: ["calendar"],
      };
      const result = await saveAiTopics({
        workspaceSlug: "team",
        seen,
        ...text,
      });
      expect(result.kind).toBe(kind);
      expect(sent).toEqual(
        revisions.map((expectedRevision) => [
          `/api/workspaces/team/participants/${AI_ID}/describe`,
          { ...text, expectedRevision },
        ]),
      );
    },
  );
});
