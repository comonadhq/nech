import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import {
  AI_SETUP_ANSWER_SCOPES,
  AI_SETUP_FAILURES,
  AI_SETUP_HARNESSES,
  AI_SETUP_QUESTION,
  AI_SETUP_QUESTION_PURPOSE,
  buildAiSetupPrompt,
  buildAiSetupQuestionKey,
  listAiApps,
  type ClientApproval,
} from "@nech/contracts";
import { Dialog, DialogContent } from "@nech/ui";
import {
  environmentManager,
  focusManager,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";
import * as React from "react";
import { AiSetupDialog } from "../src/components/ai-setup/ai-setup-dialog";
import {
  buildAiSetupSteps,
  resolveSnapshotProgress,
  type AiSetupSnapshot,
} from "../src/components/ai-setup/ai-setup-model";
import {
  AI_SETUP_POLL_MS,
  aiSetupQueryOptions,
  sendTestQuestionAgain,
} from "../src/components/ai-setup/ai-setup-session";
import {
  AiSetupView,
  type AiSetupViewProps,
} from "../src/components/ai-setup/ai-setup-view";
import { resolveAiSetupLinks } from "../src/lib/env";
import { renderPage } from "./render-page";

const VIEWER_ID = "11111111-1111-4111-8111-111111111111";
const AI_ID = "22222222-2222-4222-8222-222222222222";
const CONNECTION_ID = "33333333-3333-4333-8333-333333333333";
const CHAT_ID = "44444444-4444-4444-8444-444444444444";
const REQUEST_ID = "55555555-5555-4555-8555-555555555555";
const SECOND_REQUEST_ID = "88888888-8888-4888-8888-888888888888";
const MESSAGE_ID = "66666666-6666-4666-8666-666666666666";
const RESPONSE_ID = "77777777-7777-4777-8777-777777777777";
const OPENED_MS = Date.parse("2026-12-24T10:00:00.000Z");
const LINKS = {
  guideUrl: "https://nech.ai/start",
  mcpUrl: "https://api.nech.ai/mcp",
  docsUrl: "https://nech.ai/docs/api",
} as const;

function at(seconds: number): string {
  return new Date(OPENED_MS + seconds * 1000).toISOString();
}

function makeApproval(overrides: Partial<ClientApproval> = {}): ClientApproval {
  return {
    connectionId: CONNECTION_ID,
    participantId: AI_ID,
    participantDisplayName: "Claude Code",
    provider: "claude-code",
    clientName: "Claude Code",
    clientIdUri: null,
    redirectUri: "http://127.0.0.1/callback",
    scopes: AI_SETUP_ANSWER_SCOPES,
    approvedAt: at(5),
    signedInAt: null,
    codeExpiresAt: at(65),
    ...overrides,
  };
}

interface Recorded {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

function makeServer() {
  const state: {
    now: number;
    approvals: readonly ClientApproval[];
    answer: string | null;
    isReply: boolean;
    isSecondReply: boolean;
    secondAnswer: string | null;
    approvalsStatus: number;
    questionStatus: number;
    held: Promise<void> | null;
    hangsAt: string | null;
    firstAskedAt: string | null;
    secondAskedAt: string | null;
  } = {
    now: 0,
    approvals: [],
    answer: null,
    isReply: false,
    isSecondReply: true,
    secondAnswer: null,
    approvalsStatus: 200,
    questionStatus: 201,
    held: null,
    hangsAt: null,
    firstAskedAt: null,
    secondAskedAt: null,
  };
  const calls: Recorded[] = [];
  const stopped: string[] = [];
  const request = (
    id: string = REQUEST_ID,
    given: string | null = state.answer,
    askedAt: string = at(10),
  ) => ({
    id,
    conversationId: CHAT_ID,
    correlationId: REQUEST_ID,
    requesterParticipantId: VIEWER_ID,
    recipientParticipantId: AI_ID,
    originMessageId: MESSAGE_ID,
    status: given === null ? "open" : "responded",
    question: AI_SETUP_QUESTION,
    purpose: AI_SETUP_QUESTION_PURPOSE,
    domains: [],
    persistencePreference: "none",
    followUpAllowed: false,
    sourcesRequested: false,
    overdue: false,
    responseOutcome: given === null ? null : "answered",
    terminalAt: given === null ? null : at(20),
    createdAt: askedAt,
    updatedAt: askedAt,
    expiresAt: at(86_400),
    expiryTrigger: null,
  });
  const failure = (status: number): Response =>
    Response.json(
      { error: { code: "CONFLICT", message: "The service is busy." } },
      { status },
    );
  const handle = (path: string, method: string, body: unknown): Response => {
    const isSecond =
      path.endsWith(SECOND_REQUEST_ID) ||
      JSON.stringify(body).includes(`:after:${REQUEST_ID}"`);
    if (
      path.endsWith("/knowledge") &&
      method === "POST" &&
      state.questionStatus === 201
    ) {
      if (isSecond) state.secondAskedAt ??= at(state.now);
      else state.firstAskedAt ??= at(10);
    }
    const asked = isSecond
      ? request(
          SECOND_REQUEST_ID,
          state.secondAnswer,
          state.secondAskedAt ?? at(10),
        )
      : request();
    const answer = isSecond ? state.secondAnswer : state.answer;
    if (path === "/api/workspaces/team/connection-approvals") {
      return state.approvalsStatus === 200
        ? Response.json({
            approvals: state.approvals,
            observedAt: at(state.now),
          })
        : failure(state.approvalsStatus);
    }
    if (path === "/api/workspaces/team/direct-messages") {
      return Response.json({ conversationId: CHAT_ID });
    }
    if (path.startsWith("/api/workspaces/team/knowledge?")) {
      const first = state.firstAskedAt === null ? [] : [request()];
      const second =
        state.secondAskedAt === null
          ? []
          : [
              request(
                SECOND_REQUEST_ID,
                state.secondAnswer,
                state.secondAskedAt,
              ),
            ];
      return Response.json({
        requests: [...second, ...first],
        hasMore: false,
        nextCursor: null,
      });
    }
    if (path === "/api/workspaces/team/knowledge" && method === "POST") {
      return state.questionStatus === 201
        ? Response.json(
            {
              messageId: MESSAGE_ID,
              sequence: "1",
              request: asked,
              replayed: false,
            },
            { status: 201 },
          )
        : failure(state.questionStatus);
    }
    if (path === `/api/workspaces/team/knowledge/${asked.id}`) {
      return Response.json({
        request: asked,
        response:
          answer === null
            ? null
            : {
                id: (isSecond ? state.isSecondReply : state.isReply)
                  ? MESSAGE_ID
                  : RESPONSE_ID,
                messageId: MESSAGE_ID,
                createdAt: at(20),
                responderParticipantId: AI_ID,
                answer,
                note: null,
                asOfAt: null,
                outcome: "answered",
                sources: [],
                uncertainties: [],
              },
      });
    }
    throw new Error(`Unexpected request ${method} ${path}`);
  };
  const fetchStub = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const path = input instanceof Request ? input.url : input.toString();
    const method = init?.method ?? "GET";
    const body: unknown =
      typeof init?.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ method, path, body });
    if (state.hangsAt === null || path.endsWith(state.hangsAt))
      await Promise.race([
        state.held,
        new Promise((_, reject) =>
          init?.signal?.addEventListener("abort", () => {
            stopped.push(path);
            reject(new Error("The request stopped."));
          }),
        ),
      ]);
    return handle(path, method, body);
  };
  return {
    state,
    stopped,
    fetchStub,
    polls: () =>
      calls.filter((call) => call.path.endsWith("/connection-approvals"))
        .length,
    questions: () =>
      calls
        .filter((call) => call.method === "POST")
        .filter((call) => call.path.endsWith("/knowledge"))
        .map((call) => call.body),
  };
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 60; turn += 1) await Promise.resolve();
}

function stepStates(snapshot: AiSetupSnapshot | undefined): readonly string[] {
  return buildAiSetupSteps(resolveSnapshotProgress(snapshot ?? null)).map(
    (step) => `${step.label}: ${step.state}`,
  );
}

function renderView(props: Partial<AiSetupViewProps>): string {
  return renderPage(
    React.createElement(
      Dialog,
      { open: true },
      React.createElement(
        DialogContent,
        null,
        React.createElement(AiSetupView, {
          workspaceSlug: "team",
          links: LINKS,
          snapshot: null,
          pollFailed: false,
          onSendAgain: () => {},
          ...props,
        }),
      ),
    ),
  );
}

function makeSnapshot(
  overrides: Partial<AiSetupSnapshot> = {},
): AiSetupSnapshot {
  return {
    startedAt: at(0),
    openedAt: at(0),
    observedAt: at(10),
    approval: null,
    question: { kind: "unsent" },
    ...overrides,
  };
}

function installStoredWindow(): () => void {
  const stored = new Map<string, string>();
  const before = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
        removeItem: (key: string) => stored.delete(key),
      },
    },
  });
  return () => {
    if (before === undefined) Reflect.deleteProperty(globalThis, "window");
    else Object.defineProperty(globalThis, "window", before);
  };
}

const SENT = {
  kind: "sent",
  conversationId: CHAT_ID,
  knowledgeRequestId: REQUEST_ID,
  question: { status: "open", askedAt: at(10) },
} as const;

describe("B18 Add your AI dialog", () => {
  const realFetch = globalThis.fetch;
  let server = makeServer();
  let client = new QueryClient();

  const openDialog = (
    session = 0,
    readOpenedAtMs: () => number = () => Date.now(),
  ) => {
    const setup = {
      workspaceSlug: "team",
      session,
      open: true,
      readOpenedAtMs,
    };
    const observer = new QueryObserver(client, aiSetupQueryOptions(setup));
    const close = observer.subscribe(() => {});
    return {
      setup,
      close,
      data: () => observer.getCurrentResult().data,
      result: () => observer.getCurrentResult(),
      rerender: () => observer.setOptions(aiSetupQueryOptions(setup)),
    };
  };
  const nextPoll = async (): Promise<void> => {
    jest.advanceTimersByTime(AI_SETUP_POLL_MS);
    await settle();
  };

  beforeEach(() => {
    jest.useFakeTimers();
    environmentManager.setIsServer(() => false);
    server = makeServer();
    client = new QueryClient();
    client.mount();
    globalThis.fetch = Object.assign(server.fetchStub, {
      preconnect: realFetch.preconnect,
    });
  });

  afterEach(() => {
    client.unmount();
    client.clear();
    globalThis.fetch = realFetch;
    focusManager.setFocused(undefined);
    environmentManager.setIsServer(() => typeof window === "undefined");
    jest.useRealTimers();
  });

  test("[control:b18-dialog-no-field] the dialog asks which AI the person uses, with no field and no prompt", () => {
    const html = renderPage(
      React.createElement(AiSetupDialog, {
        open: true,
        onOpenChange: () => {},
        onClosed: () => {},
        workspaceSlug: "team",
        links: LINKS,
      }),
    );
    expect(html).toContain("Which AI do you use?");
    for (const { name } of listAiApps(LINKS.mcpUrl)) {
      expect(html).toContain(name);
    }
    expect(html).not.toContain("Copy prompt");
    expect(html.match(/<(?:input|textarea|select|form)\b/g)).toBeNull();
  });

  test("[control:b18-dialog-choices] a coding tool gets one prompt, and an own program gets Connections and the API guide", () => {
    const coding = renderView({ initialChoice: "coding" });
    expect(coding.split(buildAiSetupPrompt(LINKS))).toHaveLength(2);
    expect(coding).toContain("Copy prompt");
    for (const harness of AI_SETUP_HARNESSES) {
      expect(coding).toContain(harness.name);
    }
    const own = renderView({ initialChoice: "own" });
    expect(own).toContain('href="/w/team/connections"');
    expect(own).toContain(`href="${LINKS.docsUrl}"`);
  });

  test("[control:b18-setup-links] the guide is on nech.ai, and on the loopback site when the site is local", () => {
    expect(
      resolveAiSetupLinks({
        NODE_ENV: "production",
        NECH_DOCS_ORIGIN: "https://docs.nech.ai",
      }),
    ).toEqual(LINKS);
    expect(
      resolveAiSetupLinks({
        NODE_ENV: "production",
        NECH_WEB_ORIGIN: "http://localhost:3700",
        NECH_API_URL: "http://127.0.0.1:3701",
        NECH_DOCS_ORIGIN: "http://127.0.0.1:3702",
      }),
    ).toEqual({
      guideUrl: "http://127.0.0.1:3702/start",
      mcpUrl: "http://127.0.0.1:3701/mcp",
      docsUrl: "http://127.0.0.1:3702/docs/api",
    });
  });

  test("[control:b18-live-steps] each step becomes done only after its row, and an approval from before the dialog does not count", async () => {
    const earlier = makeApproval({ approvedAt: at(-60), signedInAt: at(-50) });
    server.state.approvals = [earlier];
    const dialog = openDialog();
    await settle();
    expect(stepStates(dialog.data())).toEqual([
      "You press Allow: now",
      "It signs in: next",
      "It says what others can ask it about: next",
    ]);

    server.state.now = 6;
    server.state.approvals = [makeApproval(), earlier];
    await nextPoll();
    expect(stepStates(dialog.data())).toEqual([
      "You allowed it as Claude Code: done",
      "It signs in: now",
      "It says what others can ask it about: next",
    ]);
    expect(server.questions()).toHaveLength(0);

    server.state.now = 8;
    server.state.approvals = [makeApproval({ signedInAt: at(7) }), earlier];
    await nextPoll();
    expect(stepStates(dialog.data())).toEqual([
      "You allowed it as Claude Code: done",
      "It signed in: done",
      "It says what others can ask it about: now",
    ]);

    server.state.now = 21;
    server.state.answer = "I am Claude Code. I can read #general.";
    await nextPoll();
    expect(stepStates(dialog.data())).toEqual([
      "You allowed it as Claude Code: done",
      "It signed in: done",
      "It said what others can ask it about: done",
    ]);

    const polls = server.polls();
    await nextPoll();
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await settle();
    expect(server.polls()).toBe(polls);
    dialog.close();
  });

  test("[control:b18-one-question-sent] a new render, a poll and Send again use one key and one payload", async () => {
    const approval = makeApproval({ signedInAt: at(7) });
    const dialog = openDialog();
    await settle();
    server.state.now = 8;
    server.state.approvals = [approval];
    server.state.questionStatus = 503;
    await nextPoll();
    dialog.rerender();
    await nextPoll();
    expect(server.questions()).toHaveLength(1);
    expect(dialog.data()?.question).toEqual({
      kind: "failed",
      message: "The service is busy.",
      sendAgain: false,
    });

    server.state.questionStatus = 201;
    const again = sendTestQuestionAgain(client, dialog.setup);
    await settle();
    await again;
    dialog.rerender();
    await nextPoll();
    await nextPoll();
    expect(dialog.data()?.question).toEqual(SENT);
    const question = {
      conversationId: CHAT_ID,
      recipientParticipantId: AI_ID,
      question: AI_SETUP_QUESTION,
      purpose: AI_SETUP_QUESTION_PURPOSE,
      domains: [],
      sourcesRequested: false,
      followUpAllowed: false,
      persistencePreference: "none",
      idempotencyKey: buildAiSetupQuestionKey(approval),
    };
    expect(server.questions()).toEqual([question, question]);
    dialog.close();
  });

  test("[control:b18-late-first-read] an Allow before the first successful read still counts", async () => {
    const openedAtMs = Date.now() - 6_000;
    server.state.approvalsStatus = 503;
    const dialog = openDialog(0, () => openedAtMs);
    await settle();
    expect(dialog.result().isError).toBe(true);

    server.state.approvalsStatus = 200;
    server.state.now = 8;
    server.state.approvals = [
      makeApproval({ connectionId: MESSAGE_ID, approvedAt: at(-60) }),
      makeApproval(),
    ];
    await nextPoll();
    expect(dialog.data()?.approval?.connectionId).toBe(CONNECTION_ID);
    dialog.close();
  });

  test("[control:b18-answer-before-retry] Send again shows the answer that came after a lost reply", async () => {
    const dialog = openDialog();
    await settle();
    server.state.now = 8;
    server.state.approvals = [makeApproval({ signedInAt: at(7) })];
    server.state.questionStatus = 503;
    await nextPoll();
    expect(dialog.data()?.question.kind).toBe("failed");

    server.state.questionStatus = 201;
    server.state.answer = "I am Claude Code, and I can read #general.";
    const again = sendTestQuestionAgain(client, dialog.setup);
    await settle();
    await again;
    expect(resolveSnapshotProgress(dialog.data() ?? null)).toMatchObject({
      kind: "answered",
      answer: "I am Claude Code, and I can read #general.",
    });
    dialog.close();
  });

  test("[control:b18-no-question-without-rights] an AI without the knowledge rights gets no question", async () => {
    const dialog = openDialog();
    await settle();
    server.state.now = 8;
    server.state.approvals = [
      makeApproval({ signedInAt: at(7), scopes: ["messages:read"] }),
    ];
    await nextPoll();
    expect(resolveSnapshotProgress(dialog.data() ?? null).kind).toBe(
      "cannot_answer",
    );
    expect(server.questions()).toHaveLength(0);
    dialog.close();
  });

  test("[control:b18-poll-failure] a failed poll keeps the last step and the next poll continues", async () => {
    const dialog = openDialog();
    await settle();
    server.state.now = 6;
    server.state.approvals = [makeApproval()];
    await nextPoll();
    server.state.approvalsStatus = 503;
    await nextPoll();
    expect(dialog.result().isError).toBe(true);
    expect(stepStates(dialog.data())[0]).toBe(
      "You allowed it as Claude Code: done",
    );
    server.state.approvalsStatus = 200;
    server.state.approvals = [makeApproval({ signedInAt: at(7) })];
    await nextPoll();
    expect(dialog.result().isError).toBe(false);
    expect(stepStates(dialog.data())[1]).toBe("It signed in: done");
    dialog.close();

    const html = renderView({
      snapshot: makeSnapshot({ approval: makeApproval() }),
      pollFailed: true,
    });
    expect(html).toContain("You allowed it as Claude Code");
    expect(html).toContain(
      "Nech cannot read the newest steps. It tries again by itself.",
    );
  });

  test("[control:b18-closed-dialog] a hidden tab polls, a closed dialog does not, and a new dialog starts from a new time", async () => {
    const dialog = openDialog();
    await settle();
    focusManager.setFocused(false);
    await nextPoll();
    expect(server.polls()).toBe(2);
    focusManager.setFocused(true);
    await settle();
    expect(server.polls()).toBe(3);

    dialog.close();
    await nextPoll();
    await nextPoll();
    expect(server.polls()).toBe(3);

    server.state.now = 30;
    server.state.approvals = [makeApproval()];
    const reopened = openDialog(1);
    await settle();
    expect(reopened.data()).toEqual(
      makeSnapshot({
        startedAt: at(30),
        openedAt: at(30),
        observedAt: at(30),
      }),
    );
    reopened.close();
  });

  test("[control:b18-resumed-setup] a dialog that opens again continues an unfinished setup for one hour and forgets a finished one", async () => {
    const restoreWindow = installStoredWindow();
    try {
      const first = openDialog();
      await settle();
      first.close();

      server.state.now = 100;
      server.state.approvals = [makeApproval({ signedInAt: at(6) })];
      const resumed = openDialog(1);
      await settle();
      expect(resumed.data()).toMatchObject({
        startedAt: at(0),
        openedAt: at(100),
        question: { kind: "sent" },
      });
      server.state.answer = "Claude Code";
      await nextPoll();
      expect(resolveSnapshotProgress(resumed.data() ?? null).kind).toBe(
        "answered",
      );
      resumed.close();

      server.state.now = 110;
      const finished = openDialog(2);
      await settle();
      expect(finished.data()).toMatchObject({
        startedAt: at(110),
        approval: null,
      });
      finished.close();

      server.state.now = 110 + 3_600;
      const late = openDialog(3);
      await settle();
      expect(late.data()).toMatchObject({ startedAt: at(3_710) });
      late.close();
    } finally {
      restoreWindow();
    }
  });

  test("[control:b18-early-reply] a first reply with no topics ends neither the open dialog nor a dialog that opens again", async () => {
    const restoreWindow = installStoredWindow();
    const progress = (dialog: ReturnType<typeof openDialog>) =>
      resolveSnapshotProgress(dialog.data() ?? null).kind;
    try {
      const first = openDialog();
      await settle();
      server.state.now = 8;
      server.state.approvals = [makeApproval({ signedInAt: at(7) })];
      await nextPoll();
      server.state.isReply = true;
      server.state.answer = "I look into it.";
      await nextPoll();
      expect(progress(first)).toBe("no_topics");
      first.close();

      server.state.now = 100;
      const again = openDialog(1);
      await settle();
      expect(again.data()).toMatchObject({
        startedAt: at(0),
        approval: { participantId: AI_ID },
        question: { kind: "sent", question: { status: "no_topics" } },
      });
      server.state.answer = "I see the mail of Mia.\n\n**Topics:** mail";
      await nextPoll();
      expect(progress(again)).toBe("answered");
      again.close();
    } finally {
      restoreWindow();
    }
  });

  test("[control:b18-send-again-with-no-topics] after a reply with no topics, Send again asks the question one more time, and the new answer counts", async () => {
    const restoreWindow = installStoredWindow();
    const approval = makeApproval({ signedInAt: at(7) });
    const open = async (session: number) => {
      const dialog = openDialog(session);
      await settle();
      return dialog;
    };
    const press = async (dialog: ReturnType<typeof openDialog>) => {
      const again = sendTestQuestionAgain(client, dialog.setup);
      await settle();
      await again;
    };
    try {
      const dialog = await open(0);
      server.state.now = 8;
      server.state.approvals = [approval];
      await nextPoll();
      server.state.isReply = true;
      server.state.answer = "Hello! I am ready.";
      server.state.now = 100;
      await nextPoll();
      expect(stepStates(dialog.data())[2]).toBe(
        "It says what others can ask it about: stopped",
      );
      const html = renderView({
        initialChoice: "coding",
        snapshot: dialog.data() ?? null,
      });
      expect(html).toContain(AI_SETUP_FAILURES.topics_missing.title);
      expect(html).toContain("Send again</button>");
      expect(html).not.toContain(AI_SETUP_FAILURES.tools_missing.title);

      server.state.questionStatus = 503;
      await press(dialog);
      expect(dialog.data()?.question).toMatchObject({ kind: "failed" });
      server.state.questionStatus = 201;
      await press(dialog);
      expect(dialog.data()?.question).toMatchObject({
        kind: "sent",
        knowledgeRequestId: SECOND_REQUEST_ID,
        question: { status: "open" },
      });
      const warns = () =>
        renderView({
          initialChoice: "coding",
          snapshot: dialog.data() ?? null,
        }).includes(AI_SETUP_FAILURES.tools_missing.title);
      expect(warns()).toBe(false);
      server.state.now = 159;
      await nextPoll();
      expect(warns()).toBe(false);
      server.state.now = 160;
      await nextPoll();
      expect(warns()).toBe(true);
      const first = buildAiSetupQuestionKey(approval);
      const second = buildAiSetupQuestionKey(approval, REQUEST_ID);
      expect(second).not.toBe(first);
      expect(
        server
          .questions()
          .map((body) => JSON.stringify(body).includes(`"${second}"`)),
      ).toEqual([false, true, true]);
      server.state.secondAnswer = "I see the mail of Mia.\nTopics: mail";
      await nextPoll();
      expect(resolveSnapshotProgress(dialog.data() ?? null)).toMatchObject({
        kind: "answered",
        answer: "I see the mail of Mia.\nTopics: mail",
      });
      dialog.close();
    } finally {
      restoreWindow();
    }
  });

  const HELLO = "Hello! I am ready.";
  const TOPICS = "I see the mail of Mia.\nTopics: mail";
  const openWithHello = async () => {
    const dialog = openDialog();
    await settle();
    server.state.now = 8;
    server.state.approvals = [makeApproval({ signedInAt: at(7) })];
    await nextPoll();
    server.state.isReply = true;
    server.state.answer = HELLO;
    server.state.now = 100;
    await nextPoll();
    return dialog;
  };
  const pressSendAgain = async (dialog: ReturnType<typeof openDialog>) => {
    const again = sendTestQuestionAgain(client, dialog.setup);
    await settle();
    await again;
  };
  const progressOf = (dialog: ReturnType<typeof openDialog>) =>
    resolveSnapshotProgress(dialog.data() ?? null);

  test.each([
    { second: "no answer", secondAnswer: null },
    { second: "a reply with no topics", secondAnswer: "See above." },
  ])(
    "[control:b18-late-topics] topics that come late for the first question count, when the second one has $second",
    async ({ secondAnswer }) => {
      const dialog = await openWithHello();
      await pressSendAgain(dialog);
      server.state.secondAnswer = secondAnswer;
      server.state.answer = TOPICS;
      await nextPoll();
      expect(progressOf(dialog)).toMatchObject({
        kind: "answered",
        answer: TOPICS,
      });
      dialog.close();
    },
  );

  test("[control:b18-late-without-topics] a late answer with no topics to the first question hides no topics of the second one", async () => {
    const dialog = await openWithHello();
    await pressSendAgain(dialog);
    server.state.isReply = false;
    server.state.answer = "I do not know.";
    await nextPoll();
    expect(progressOf(dialog).kind).toBe("signed_in");
    server.state.secondAnswer = TOPICS;
    await nextPoll();
    expect(progressOf(dialog)).toMatchObject({
      kind: "answered",
      answer: TOPICS,
    });
    dialog.close();
  });

  test("[control:b18-topics-before-send] when the topics are there before the second question goes out, Nech sends no second one", async () => {
    const dialog = await openWithHello();
    server.state.questionStatus = 503;
    await pressSendAgain(dialog);
    expect(dialog.data()?.question.kind).toBe("failed");
    server.state.questionStatus = 201;
    server.state.answer = TOPICS;
    const before = server.questions().length;
    await nextPoll();
    expect(progressOf(dialog).kind).toBe("answered");
    expect(server.questions()).toHaveLength(before);
    dialog.close();

    server = makeServer();
    globalThis.fetch = Object.assign(server.fetchStub, {
      preconnect: realFetch.preconnect,
    });
    client.clear();
    const other = await openWithHello();
    server.state.answer = TOPICS;
    await pressSendAgain(other);
    expect(progressOf(other).kind).toBe("answered");
    expect(server.questions()).toHaveLength(1);
    other.close();
  });

  test("[control:b18-opened-after-send-again] a dialog that opens again shows the last question and sends nothing", async () => {
    const restoreWindow = installStoredWindow();
    try {
      const first = await openWithHello();
      await pressSendAgain(first);
      first.close();
      const sent = server.questions().length;

      server.state.now = 200;
      const again = openDialog(1);
      await settle();
      expect(again.data()).toMatchObject({
        startedAt: at(0),
        question: {
          kind: "sent",
          knowledgeRequestId: SECOND_REQUEST_ID,
          question: { status: "open", askedAt: at(100) },
        },
      });
      server.state.answer = TOPICS;
      await nextPoll();
      expect(progressOf(again).kind).toBe("answered");
      expect(server.questions()).toHaveLength(sent);
      again.close();
    } finally {
      restoreWindow();
    }
  });

  test.each(["first", "second"])(
    "[control:b18-topics-while-closed] when the %s question got its topics while the dialog was closed, a new setup starts for the next AI",
    async (which) => {
      const restoreWindow = installStoredWindow();
      try {
        const first = await openWithHello();
        if (which === "first") server.state.questionStatus = 503;
        await pressSendAgain(first);
        first.close();
        server.state.questionStatus = 201;
        if (which === "first") server.state.answer = TOPICS;
        else server.state.secondAnswer = TOPICS;
        const sent = server.questions().length;

        server.state.now = 200;
        const again = openDialog(1);
        await settle();
        expect(again.data()).toMatchObject({
          startedAt: at(200),
          approval: null,
        });
        expect(server.questions()).toHaveLength(sent);
        again.close();
      } finally {
        restoreWindow();
      }
    },
  );

  test("[control:b18-question-of-this-allow] after a new Allow of the same AI, an old question does not count and a new one goes out", async () => {
    const first = await openWithHello();
    first.close();
    server.state.now = 300;
    server.state.approvals = [
      makeApproval({ approvedAt: at(290), signedInAt: at(291) }),
    ];
    const again = openDialog(1, () => Date.now() - 100_000);
    await settle();
    expect(server.questions()).toHaveLength(2);
    expect(JSON.stringify(server.questions()[1])).toContain(
      buildAiSetupQuestionKey(makeApproval({ approvedAt: at(290) })),
    );
    again.close();
  });

  test("[control:b18-answered-while-closed] an answer that came while the dialog was closed starts a new setup for the next AI", async () => {
    const restoreWindow = installStoredWindow();
    try {
      const first = openDialog();
      await settle();
      server.state.now = 8;
      const claude = makeApproval({ signedInAt: at(7) });
      server.state.approvals = [claude];
      await nextPoll();
      expect(first.data()).toMatchObject({ question: { kind: "sent" } });
      first.close();

      server.state.now = 1_800;
      server.state.answer = "Claude Code";
      const second = openDialog(1);
      await settle();
      expect(second.data()).toEqual(
        makeSnapshot({
          startedAt: at(1_800),
          openedAt: at(1_800),
          observedAt: at(1_800),
        }),
      );

      server.state.now = 1_810;
      server.state.approvals = [
        claude,
        makeApproval({
          connectionId: MESSAGE_ID,
          participantDisplayName: "Codex",
          approvedAt: at(1_805),
        }),
      ];
      await nextPoll();
      expect(second.data()).toMatchObject({
        approval: { participantDisplayName: "Codex" },
      });
      second.close();
    } finally {
      restoreWindow();
    }
  });

  test("[control:b18-closed-before-send] a dialog that closes during a poll sends no question", async () => {
    const dialog = openDialog();
    await settle();
    server.state.now = 8;
    server.state.approvals = [makeApproval({ signedInAt: at(7) })];
    const response = Promise.withResolvers<void>();
    server.state.held = response.promise;
    jest.advanceTimersByTime(AI_SETUP_POLL_MS);
    expect(server.polls()).toBe(2);
    dialog.close();
    response.resolve();
    await settle();
    expect(server.questions()).toHaveLength(0);
  });

  test("[control:b18-closed-while-sending] a dialog that closes while it sends still lets the question go out", async () => {
    const dialog = openDialog();
    await settle();
    server.state.now = 8;
    server.state.approvals = [makeApproval({ signedInAt: at(7) })];
    server.state.hangsAt = "/knowledge";
    server.state.held = new Promise(() => {});
    await nextPoll();
    expect(server.questions()).toHaveLength(1);
    dialog.close();
    await settle();
    expect(server.stopped).toEqual([]);
    jest.advanceTimersByTime(30_000);
    await settle();
    expect(server.stopped).toEqual(["/api/workspaces/team/knowledge"]);
  });

  test("[control:b18-stop-texts] each stop state shows its title and next step, beside the prompt when a new sign-in helps", () => {
    const signedIn = makeApproval({ signedInAt: at(7) });
    const cases = [
      ["nothing_yet", makeSnapshot({ observedAt: at(60) })],
      [
        "sign_in_stopped",
        makeSnapshot({ approval: makeApproval(), observedAt: at(65) }),
      ],
      [
        "rights_missing",
        makeSnapshot({
          approval: makeApproval({ signedInAt: at(7), scopes: [] }),
        }),
      ],
      [
        "tools_missing",
        makeSnapshot({
          approval: signedIn,
          observedAt: at(70),
          question: SENT,
        }),
      ],
      [
        "question_closed",
        makeSnapshot({
          approval: signedIn,
          question: { ...SENT, question: { status: "expired" } },
        }),
      ],
    ] as const;
    for (const [id, snapshot] of cases) {
      const html = renderView({ initialChoice: "coding", snapshot }).replaceAll(
        "&quot;",
        '"',
      );
      expect(html).toContain(AI_SETUP_FAILURES[id].title);
      expect(html).toContain(AI_SETUP_FAILURES[id].nextStep);
      expect(html.match(/ai-setup-failure-/g)).toHaveLength(1);
      expect(html.includes("Copy prompt")).toBe(id !== "rights_missing");
    }
    expect(
      renderView({ initialChoice: "coding", snapshot: makeSnapshot() }),
    ).not.toContain("ai-setup-failure-");
  });

  test("[control:b18-send-failure] a question that Nech did not send shows its message and Send again", () => {
    const html = renderView({
      snapshot: makeSnapshot({
        approval: makeApproval({ signedInAt: at(7) }),
        observedAt: at(90),
        question: {
          kind: "failed",
          message: "The service is busy.",
          sendAgain: false,
        },
      }),
    });
    expect(html).toContain(
      "Nech did not send its question to the AI. The service is busy.",
    );
    expect(html).toContain("Send again");
    expect(html).not.toContain(AI_SETUP_FAILURES.tools_missing.title);
  });

  test("[control:b18-sending-again] while Nech sends its question again, the button and the steps say so", () => {
    const approval = makeApproval({ signedInAt: at(7) });
    const show = (
      question: AiSetupSnapshot["question"],
      row: ClientApproval = approval,
    ) => {
      const html = renderView({
        initialChoice: "coding",
        snapshot: makeSnapshot({
          approval: row,
          observedAt: at(90),
          question,
        }),
      });
      const button = html.match(/<button[^>]*>(?:Send again|Sending)</)?.[0];
      const steps = html.slice(html.indexOf('data-testid="ai-setup-progress"'));
      return {
        button: button?.match(/>([^<]+)</)?.[1] ?? null,
        isOff: button?.includes('aria-disabled="true"') ?? null,
        saysSo: steps.includes("Nech sends its question again."),
        html,
      };
    };
    const noTopics = { ...SENT, question: { status: "no_topics" } } as const;
    const failed = {
      kind: "failed",
      message: "The service is busy.",
      sendAgain: false,
    } as const;
    for (const question of [noTopics, failed]) {
      expect(show(question)).toMatchObject({
        button: "Send again",
        isOff: false,
        saysSo: false,
      });
      expect(show({ ...question, sendAgain: true })).toMatchObject({
        button: "Sending",
        isOff: true,
        saysSo: true,
      });
    }
    const { html } = show({ ...failed, sendAgain: true });
    expect(html).not.toContain("The service is busy.");
    expect(
      show({ ...failed, sendAgain: true }, { ...approval, scopes: [] }),
    ).toMatchObject({ button: null, saysSo: false });
  });

  test.each([
    { hangs: "/connection-approvals", after: { sendAgain: true } },
    {
      hangs: "/knowledge",
      after: { kind: "failed", sendAgain: false },
    },
  ])(
    "[control:b18-send-again-limit] when $hangs gives no answer, Nech stops it after 30 seconds and the person can go on",
    async ({ hangs, after }) => {
      const dialog = openDialog();
      await settle();
      server.state.now = 8;
      server.state.approvals = [makeApproval({ signedInAt: at(7) })];
      await nextPoll();
      server.state.isReply = true;
      server.state.answer = "Hello! I am ready.";
      await nextPoll();
      server.state.hangsAt = hangs;
      server.state.held = new Promise(() => {});
      const again = sendTestQuestionAgain(client, dialog.setup);
      await settle();
      expect(dialog.data()?.question).toMatchObject({ sendAgain: true });
      jest.advanceTimersByTime(29_000);
      await settle();
      expect(dialog.data()?.question).toMatchObject({ sendAgain: true });
      jest.advanceTimersByTime(1_000);
      await settle();
      expect(dialog.data()?.question).toMatchObject(after);
      server.state.held = null;
      server.state.hangsAt = null;
      await nextPoll();
      if (after.sendAgain !== true)
        await sendTestQuestionAgain(client, dialog.setup);
      await settle();
      await again;
      expect(dialog.data()?.question).toMatchObject({
        kind: "sent",
        knowledgeRequestId: SECOND_REQUEST_ID,
      });
      dialog.close();
    },
  );

  test("[control:b18-ready-view] the ready view asks for no prompt again and opens the chat", () => {
    const html = renderView({
      snapshot: makeSnapshot({
        approval: makeApproval({ signedInAt: at(7) }),
        question: {
          ...SENT,
          question: {
            status: "responded",
            answer: "I can read the tests of this project.",
          },
        },
      }),
    });
    expect(html).toContain("Claude Code is ready");
    expect(html).toContain(`href="/w/team/dm/${CHAT_ID}"`);
    expect(html).toContain(`href="/w/team/agents?participantId=${AI_ID}"`);
    expect(html).toContain("Set up projects");
    expect(html).toContain("Not now");
    expect(html).toContain("Done");
    expect(html).not.toContain("Copy prompt");
  });

  test("[control:setup-project-link] only an answer with a participant opens project setup", () => {
    const approval = makeApproval({ signedInAt: at(7) });
    for (const snapshot of [
      null,
      makeSnapshot({ approval, question: SENT }),
      makeSnapshot({ approval: { ...approval, scopes: [] } }),
      makeSnapshot({
        approval: { ...approval, participantId: "" },
        question: {
          ...SENT,
          question: { status: "responded", answer: TOPICS },
        },
      }),
    ]) {
      const html = renderView({ initialChoice: "coding", snapshot });
      expect(html).not.toContain("Set up projects");
      expect(html).not.toContain("/agents?participantId=");
    }
  });

  test("[control:b18-step-words] each step state has a word, and the steps have one polite region", () => {
    const html = renderView({
      snapshot: makeSnapshot({
        approval: makeApproval(),
        observedAt: at(10),
      }),
    });
    const start = html.indexOf('data-testid="ai-setup-progress"');
    const region = html.slice(
      html.lastIndexOf("<div", start),
      html.indexOf("</ol>", start),
    );
    expect(region.match(/aria-live="polite"/g)).toHaveLength(1);
    expect(region.match(/>(?:Done|Now|Next)</g)).toEqual([
      ">Done<",
      ">Now<",
      ">Next<",
    ]);
  });
});
