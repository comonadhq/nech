import { describe, expect, spyOn, test } from "bun:test";
import type { ParticipantProfileDto } from "@nech/contracts";
import { toast } from "@nech/ui";
import { QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import * as React from "react";
import {
  AiTopicsDraftsProvider,
  startAiTopicsDraft,
  type AiTopicsDraft,
  type AiTopicsDrafts,
} from "../src/components/ai-topics/ai-topics-draft";
import {
  ChatMemoryProvider,
  useChatMemory,
  useLibraryUploads,
} from "../src/components/chat-memory-provider";
import { useSignOutQuestion } from "../src/components/chrome/sign-out-question";
import {
  DecisionStoresProvider,
  useDecisionStores,
  type DecisionStore,
} from "../src/components/home/decision-store";
import { HomeClient } from "../src/components/home/home-client";
import { AskQuestion } from "../src/components/knowledge/ask-question-dialog";
import { KnowledgePanel } from "../src/components/knowledge-client";
import { NewRequest } from "../src/components/work/new-request";
import { useWorkNews } from "../src/components/work/use-work-news";
import type { KnowledgeDraft } from "../src/components/knowledge/knowledge-answer-form";
import type {
  ParticipantPaneProps,
  PeopleNews,
} from "../src/components/people/pane-props";
import { ParticipantPane } from "../src/components/people/participant-pane";
import {
  EMPTY_ASK,
  startProfileDraft,
} from "../src/components/people/profile-draft";
import { usePeopleDirectory } from "../src/components/agents/use-people-directory";
import { createAppQueryClient } from "../src/components/providers";
import {
  useNewWork,
  type CreateWork,
} from "../src/components/work/use-new-work";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import { createDecisionDraft } from "../src/lib/approvals-model";
import {
  threadScopeOf,
  type ChatMemory,
  type ChatScope,
} from "../src/lib/chat-memory";
import { NOT_SENT } from "../src/lib/draft-save";
import { EMPTY_HELD_DRAFT } from "../src/lib/held-draft";
import { createItemMemory } from "../src/lib/item-memory";
import { EMPTY_HANDOFF } from "../src/lib/new-handoff";
import type { QuestionDraft } from "../src/lib/new-question";
import { EMPTY_REQUEST, type NewRequestDraft } from "../src/lib/new-work";
import { startNewWork, type NewWorkState } from "../src/lib/new-work-state";
import {
  groupPeopleDirectory,
  type DirectoryRow,
} from "../src/lib/people-directory-model";
import { isRecord } from "../src/lib/shared";
import { EMPTY_TAG_LIST } from "../src/lib/tag-list";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";
import { startSmallDom } from "./support/small-dom";
import { act } from "./support/watched-step";

const openRoot = startSmallDom();

const id = (part: number) =>
  `60000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const [ALICE, MAYA, CLAUDE, OSCAR, DANA] = [id(1), id(2), id(3), id(4), id(5)];
const [WORKSPACE, CHAT] = [id(90), id(20)];

const PEOPLE = [
  ["Alice Morgan", ALICE],
  ["Maya Ortiz", MAYA],
  ["Oscar Lind", OSCAR],
  ["Dana Reed", DANA],
] as const;
const OFFICE = {
  groupPath: null,
  archivedAt: null,
  conversationId: CHAT,
  instructionVersion: 0,
  kind: "public_channel",
  lastReadSequence: "0",
  lastSequence: "0",
  name: "Office",
  purpose: "",
  slug: "office",
  unreadCount: 0,
  unreadMentionCount: 0,
  viewerRole: "member",
} as const;
const VIEW: WorkspaceShellView = {
  workspace: { id: WORKSPACE, slug: "northwind", name: "Northwind Studio" },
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
  channels: [OFFICE],
  discoverableChannels: [],
  directMessages: [],
  participants: PEOPLE.map(([displayName, participantId]) => ({
    participantId,
    displayName,
    handle: displayName.slice(0, 4).toLowerCase(),
    kind: "human",
    role: "member",
  })),
  activeChannel: null,
  activeConversation: null,
  messages: [],
  nextBeforeSequence: null,
  memberships: [],
};

const maya: ParticipantProfileDto = {
  participantId: MAYA,
  handle: "maya",
  displayName: "Maya Ortiz",
  kind: "human",
  role: "member",
  ownerParticipantId: null,
  description: "I know the offers.",
  capabilities: [],
  knowledgeDomains: [],
  profileRevision: 3,
  primaryProvider: null,
  active: true,
};
const claude: ParticipantProfileDto = {
  ...maya,
  participantId: CLAUDE,
  handle: "claude",
  displayName: "Claude",
  kind: "agent",
  ownerParticipantId: ALICE,
  primaryProvider: "claude",
};
const claudeOfOscar = { ...claude, ownerParticipantId: OSCAR };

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
  worksThrough: ["Claude"],
  state: "quiet",
  openRequestCount: 0,
  lastMessageAt: null,
  invitedById: null,
  invitedByName: null,
  searchText: "",
  ...over,
});

interface Call {
  readonly name: string;
  readonly body: unknown;
}
type Answer = Response | "no answer" | Promise<Response>;

function startServer(
  profiles: readonly ParticipantProfileDto[],
  answer: (call: Call) => Answer | null = () => null,
) {
  const calls: Call[] = [];
  const stored = new Map(profiles.map((one) => [one.participantId, one]));
  const serve = async (input: string | URL | Request, init?: RequestInit) => {
    const { pathname } = new URL(
      input instanceof Request ? input.url : input,
      "http://nech.test",
    );
    const path = pathname.replace(/^\/api\/workspaces\/[a-z]+/, "");
    const body: unknown =
      typeof init?.body === "string" ? JSON.parse(init.body) : null;
    const call = { name: `${init?.method ?? "GET"} ${path}`, body };
    calls.push(call);
    const own = answer(call);
    if (own === "no answer") throw new TypeError("network");
    if (own !== null) return own;
    const participant = stored.get(path.replace("/participants/", ""));
    if (call.name.startsWith("GET") && participant !== undefined)
      return Response.json({ participant });
    return call.name === "POST /direct-messages"
      ? Response.json({ conversationId: CHAT })
      : new Response("{}", { status: 500 });
  };
  globalThis.fetch = Object.assign(serve, {
    preconnect: globalThis.fetch.preconnect,
  });
  return {
    store: (next: ParticipantProfileDto) =>
      stored.set(next.participantId, next),
    count: (name: string) => calls.filter((call) => call.name === name).length,
    keys: () =>
      calls.flatMap(({ name, body }) =>
        name === "POST /knowledge" && isRecord(body)
          ? [body.idempotencyKey]
          : [],
      ),
  };
}

const visited: string[] = [];
const ROUTER = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  push: (href: string) => void visited.push(href),
  replace: () => {},
  prefetch: () => {},
  bfcacheId: "test",
};
const CHROME = {
  workspaceSlug: "northwind",
  status: "unavailable",
  outcome: { kind: "not_found" },
} as const;

async function openApp(first: React.ReactNode) {
  const client = createAppQueryClient();
  const wrap = (page: React.ReactNode) => (
    <AppRouterContext.Provider value={ROUTER}>
      <NuqsTestingAdapter hasMemory>
        <QueryClientProvider client={client}>
          <ChatMemoryProvider>
            <DecisionStoresProvider>
              <WorkspaceChromeProvider value={CHROME}>
                {page}
              </WorkspaceChromeProvider>
            </DecisionStoresProvider>
          </ChatMemoryProvider>
        </QueryClientProvider>
      </NuqsTestingAdapter>
    </AppRouterContext.Provider>
  );
  const root = await openRoot(wrap(first), () => client.isFetching() > 0);
  return { ...root, show: (next: React.ReactNode) => root.show(wrap(next)) };
}

interface Shown extends Partial<ParticipantPaneProps> {
  readonly participantId: string;
}

function PeoplePage({ shown }: { readonly shown: Shown }) {
  const { profiles } = useDecisionStores().find(WORKSPACE, ALICE);
  const [news, setNews] = React.useState<PeopleNews | null>(null);
  return (
    <>
      <ParticipantPane
        key={shown.participantId}
        view={VIEW}
        headingRef={null}
        nowMs={Date.parse("2026-12-26T09:00:00.000Z")}
        hrefOf={() => "?open"}
        onOpen={() => undefined}
        onClose={() => undefined}
        onNews={setNews}
        onChanged={async () => undefined}
        drafts={profiles}
        person={null}
        ai={null}
        trouble={null}
        tasks={null}
        connections={[]}
        {...shown}
      />
      <p>{news?.text}</p>
      <button type="button" onClick={news?.action?.onPress}>
        {news?.action?.label}
      </button>
    </>
  );
}

const pane = (shown: Shown) => <PeoplePage shown={shown} />;
const QUESTION = "Which offer did Acme take?";
const ASK_MAYA = "Ask Maya Ortiz a question";
const ASK_CLAUDE = "Ask Claude a question";
const PURPOSE = "The offer";

type App = Awaited<ReturnType<typeof openApp>>;

async function writeInDialog(app: App) {
  await app.press("More options");
  await app.type("Question", QUESTION);
  await app.type("Purpose", PURPOSE);
}

describe("who can read a question", () => {
  test("[control:question-person-of-dialog] the dialog names who can read a question to an own AI, and stops when the AI got a new person", async () => {
    const server = startServer([claude]);
    const app = await openApp(pane({ participantId: CLAUDE }));
    await writeInDialog(app);
    server.store(claudeOfOscar);
    await app.press("Send question");
    expect(server.count("POST /direct-messages")).toBe(0);
    expect(app.get("Question").value).toBe(QUESTION);
    expect(app.text()).toContain(
      "Claude belongs to Oscar Lind now, who can read this too. Nech did not send it.",
    );
    await app.press("Send question");
    expect(server.count("POST /knowledge")).toBe(1);
  });

  test("[control:question-person-of-other-ai] a question to an AI of somebody else stops when the AI got a different person", async () => {
    const server = startServer([claudeOfOscar]);
    const app = await openApp(pane({ participantId: CLAUDE }));
    await app.type(ASK_CLAUDE, QUESTION);
    server.store({ ...claude, ownerParticipantId: DANA });
    await app.submit("ask-field");
    expect(server.count("POST /direct-messages")).toBe(0);
    expect(app.get(ASK_CLAUDE).value).toBe(QUESTION);
    expect(app.text()).toContain(
      "Claude belongs to Dana Reed now, who can read this too. Nech did not send it.",
    );
    expect(app.text()).toContain("Claude and Dana Reed can read this.");
    await app.submit("ask-field");
    expect(server.count("POST /knowledge")).toBe(1);
  });
});

const HOME_WITH_CLAUDE: WorkspaceShellView = {
  ...VIEW,
  participants: [
    ...VIEW.participants,
    {
      participantId: CLAUDE,
      displayName: "Claude",
      handle: "claude",
      kind: "agent",
      role: "member",
    },
  ],
};

describe("who can read a question to an AI that the person chooses", () => {
  const openWithClaude = async (answer?: Parameters<typeof startServer>[1]) => {
    const server = startServer([claudeOfOscar], (call) =>
      call.name === "GET /reports"
        ? Response.json(EMPTY_HOME)
        : (answer?.(call) ?? null),
    );
    const app = await openApp(
      <HomePage view={HOME_WITH_CLAUDE} askedId={CLAUDE} />,
    );
    await app.press("Write it");
    await app.press("Ask");
    return { server, app };
  };

  test("[control:question-person-of-chosen] the dialog names the person of the chosen AI, and stops when it is a different one", async () => {
    const { server, app } = await openWithClaude();
    expect(app.text()).toContain(
      "Claude, Oscar Lind and everybody in this chat can read this.",
    );
    server.store({ ...claude, ownerParticipantId: DANA });
    await app.press("Send question");
    expect(server.count("POST /knowledge")).toBe(0);
    expect(app.get("Question").value).toBe(QUESTION);
    expect(app.text()).toContain(
      "Claude belongs to Dana Reed now, who can read this too. Nech did not send it.",
    );
    expect(app.text()).toContain(
      "Claude, Dana Reed and everybody in this chat can read this.",
    );
    await app.press("Send question");
    expect(server.count("POST /knowledge")).toBe(1);
  });

  test("[control:question-person-not-read] with a profile that Nech cannot read, the dialog names nobody and sends nothing", async () => {
    let isDown = true;
    const { server, app } = await openWithClaude(({ name }) =>
      isDown && name.startsWith("GET /participants/") ? "no answer" : null,
    );
    expect(app.text()).toContain("Nech does not know yet who can read this.");
    await app.press("Send question");
    expect(app.text()).toContain(
      "Nech did not send your question. Check your connection and try again.",
    );
    isDown = false;
    await app.press("Send question");
    expect(server.count("POST /knowledge")).toBe(0);
    expect(app.text()).toContain(
      "Look who can read this first. Nech did not send it.",
    );
    expect(app.text()).toContain(
      "Claude, Oscar Lind and everybody in this chat can read this.",
    );
    await app.press("Send question");
    expect(server.count("POST /knowledge")).toBe(1);
  });
});

function PaneFromList() {
  const { participants } = usePeopleDirectory("northwind");
  const ai =
    groupPeopleDirectory({
      participants: participants ?? [],
      viewerParticipantId: ALICE,
      nowMs: 0,
    })
      .flatMap(({ rows }) => rows)
      .find(({ participantId }) => participantId === CLAUDE) ?? null;
  return <PeoplePage shown={{ participantId: CLAUDE, ai }} />;
}

test("[control:question-person-in-list] an old list does not hold back the second press", async () => {
  let hasList = true;
  const server = startServer([claudeOfOscar], ({ name }) => {
    if (name !== "GET /shell") return null;
    return hasList
      ? Response.json({
          ...VIEW,
          participants: [
            ...VIEW.participants,
            {
              participantId: CLAUDE,
              displayName: "Claude",
              handle: "claude",
              kind: "agent",
              role: "member",
              directory: {
                capabilities: [],
                description: null,
                guest: null,
                lastMessageAt: null,
                openRequestCount: 0,
                ownerDisplayName: "Oscar Lind",
                ownerParticipantId: OSCAR,
                providers: ["claude"],
              },
            },
          ],
        })
      : "no answer";
  });
  const app = await openApp(<PaneFromList />);
  expect(app.text()).toContain("Claude and Oscar Lind can read this.");
  await app.type(ASK_CLAUDE, QUESTION);
  server.store({ ...claude, ownerParticipantId: DANA });
  hasList = false;
  await app.submit("ask-field");
  expect(server.count("POST /knowledge")).toBe(0);
  expect(app.text()).toContain("Claude, Dana Reed");
  expect(app.text()).toContain("Claude and Dana Reed can read this.");
  await app.submit("ask-field");
  expect(server.count("POST /knowledge")).toBe(1);
});

describe("a second send after a lost answer", () => {
  const loseThenEndSession = () => {
    let isSignedIn = true;
    const server = startServer([maya], ({ name }) =>
      name === "POST /knowledge"
        ? "no answer"
        : name === "POST /direct-messages" && !isSignedIn
          ? new Response("{}", { status: 401 })
          : null,
    );
    return {
      server,
      endSession: () => {
        isSignedIn = false;
      },
      startSession: () => {
        isSignedIn = true;
      },
    };
  };

  test("[control:question-key-stays-field] a refusal before the question keeps the key and the unknown result", async () => {
    const { server, endSession, startSession } = loseThenEndSession();
    const app = await openApp(pane({ participantId: MAYA }));
    await app.type(ASK_MAYA, QUESTION);
    await app.submit("ask-field");
    endSession();
    await app.press("Send again");
    expect(app.text()).toContain("The result is unknown.");
    expect(app.text()).toContain("Nech did not send it again.");
    expect(app.text()).not.toContain("Nech did not send your question.");
    startSession();
    await app.press("Send again");
    expect(server.keys()).toHaveLength(2);
    expect(new Set(server.keys()).size).toBe(1);
  });

  test("[control:question-key-stays-dialog] the dialog keeps the key and the unknown result too, and shows the reason", async () => {
    const { server, endSession, startSession } = loseThenEndSession();
    const app = await openApp(pane({ participantId: MAYA }));
    await writeInDialog(app);
    await app.press("Send question");
    endSession();
    await app.press("Send again");
    expect(app.text()).toContain("The result is unknown.");
    expect(app.text()).toContain("Nech did not send it again.");
    startSession();
    await app.press("Send again");
    expect(server.keys()).toHaveLength(2);
    expect(new Set(server.keys()).size).toBe(1);
  });
});

const loseThenRefuse = (code: string, status: number) => {
  const answers: ("no answer" | Response)[] = [
    "no answer",
    Response.json({ error: { code, message: "refused" } }, { status }),
  ];
  return startServer([maya], ({ name }) =>
    name === "POST /knowledge"
      ? (answers.shift() ?? Response.json({ request: { id: id(40) } }))
      : null,
  );
};

describe("a refusal that proves that nothing is stored", () => {
  test("[control:question-refused-for-good-field] the field opens again, and the next question has a new key", async () => {
    const server = loseThenRefuse("INVALID_INPUT", 400);
    const app = await openApp(pane({ participantId: MAYA }));
    await app.type(ASK_MAYA, QUESTION);
    await app.submit("ask-field");
    expect(app.text()).toContain("The result is unknown.");
    await app.press("Send again");
    expect(app.text()).not.toContain("The result is unknown.");
    expect(app.text()).toContain(
      "Maya Ortiz cannot get your question now. Your text is still here.",
    );
    await app.type(ASK_MAYA, "Which van is free?");
    await app.submit("ask-field");
    expect(new Set(server.keys()).size).toBe(2);
  });

  test("[control:question-refused-for-good-dialog] the dialog opens again too", async () => {
    const server = loseThenRefuse("CONFLICT", 409);
    const app = await openApp(pane({ participantId: MAYA }));
    await writeInDialog(app);
    await app.press("Send question");
    await app.press("Send again");
    expect(app.text()).not.toContain("The result is unknown.");
    await app.press("Send question");
    expect(server.keys()).toHaveLength(3);
    expect(new Set(server.keys()).size).toBe(2);
  });
});

test("[control:question-key-stays-new-person] after a lost answer, a new person of the AI keeps the key and the unknown result in the dialog", async () => {
  let isLost = true;
  const server = startServer([claude], ({ name }) =>
    name === "POST /knowledge" && isLost ? "no answer" : null,
  );
  const app = await openApp(pane({ participantId: CLAUDE }));
  await writeInDialog(app);
  await app.press("Send question");
  server.store(claudeOfOscar);
  isLost = false;
  await app.press("Send again");
  expect(server.keys()).toHaveLength(1);
  expect(app.text()).toContain("The result is unknown.");
  expect(app.text()).toContain(
    "Claude belongs to Oscar Lind now, who can read this too. Nech did not send it again.",
  );
  await app.press("Send again");
  expect(server.keys()).toHaveLength(2);
  expect(new Set(server.keys()).size).toBe(1);
});

function WorkForm({ create }: { readonly create: CreateWork }) {
  const [memory] = React.useState(createItemMemory<NewWorkState<string>>);
  const work = useNewWork({
    memory,
    draftId: "new",
    empty: "",
    workspaceSlug: "northwind",
    create,
    onSent: () => undefined,
    onNotSent: () => undefined,
    onDiscarded: () => undefined,
  });
  return (
    <>
      <button
        type="button"
        onClick={() =>
          work.send({ directMessageWith: null, payload: {} }, "Rent")
        }
      >
        Send
      </button>
      <button type="button" onClick={work.sendAgain}>
        Send again
      </button>
      <p>{`${work.isUnknown ? "unknown" : "known"} ${work.refusal}`}</p>
    </>
  );
}

const refuse = (status: number, code: string) => ({
  ok: false as const,
  status,
  raw: { error: { code, message: "no" } },
});

test.each([
  [
    "a lost right",
    refuse(403, "FORBIDDEN"),
    "unknown This person or AI cannot get it in this chat now. Nech did not send it again.",
    true,
  ],
  [
    "an ended session",
    { ok: false as const, status: 401 },
    "unknown Nech did not send it again. Try again in a minute.",
    true,
  ],
  [
    "a file that is gone, which the server looks at after the key",
    refuse(404, "ARTEFACT_UNAVAILABLE"),
    "known A file that goes with it is not there any more. Remove it.",
    false,
  ],
] as const)(
  "[control:question-key-stays-work] after a lost answer, a form of Work takes %s for what it is",
  async (_, refusal, text, isSameKey) => {
    const answers = [{ ok: false as const, status: null }, refusal];
    const keys: string[] = [];
    const app = await openApp(
      <WorkForm
        create={async ({ idempotencyKey }) => {
          keys.push(idempotencyKey);
          return answers.shift() ?? { ok: true, itemId: id(40) };
        }}
      />,
    );
    await app.press("Send");
    await app.press("Send again");
    expect(app.text()).toContain(text);
    await app.press(isSameKey ? "Send again" : "Send");
    expect(keys).toHaveLength(3);
    expect(keys[2] === keys[1]).toBe(isSameKey);
  },
);

describe("an AI that can read nothing now", () => {
  const ENDED = { ai: row({ worksThrough: [] }), participantId: CLAUDE };
  const NO_ACCESS = "It has no access now, so it cannot read a question.";

  test("[control:question-field-stays] a typed question stays on the page, and the person can change, discard and bring it back", async () => {
    const server = startServer([claude]);
    const app = await openApp(pane({ participantId: CLAUDE, ai: row() }));
    await app.type(ASK_CLAUDE, QUESTION);
    await app.show(pane(ENDED));
    expect(app.get(ASK_CLAUDE).value).toBe(QUESTION);
    expect(app.text()).toContain(NO_ACCESS);
    expect(app.isOff("Send the question")).toBe(true);
    await app.submit("ask-field");
    expect(server.count("POST /direct-messages")).toBe(0);
    await app.type(ASK_CLAUDE, "");
    expect(app.has(ASK_CLAUDE)).toBe(true);
    await app.type(ASK_CLAUDE, "Which van is free?");
    await app.press("Discard");
    expect(app.has(ASK_CLAUDE)).toBe(false);
    expect(app.text()).toContain(NO_ACCESS);
    await app.press("Bring back");
    expect(app.get(ASK_CLAUDE).value).toBe("Which van is free?");
  });

  test("[control:question-field-emptied] an emptied field is gone when the person comes back", async () => {
    startServer([claude]);
    const app = await openApp(pane({ participantId: CLAUDE, ai: row() }));
    await app.type(ASK_CLAUDE, QUESTION);
    await app.show(pane(ENDED));
    await app.type(ASK_CLAUDE, "");
    await app.show(null);
    await app.show(pane(ENDED));
    expect(app.has(ASK_CLAUDE)).toBe(false);
    expect(app.text()).toContain(NO_ACCESS);
  });

  test("[control:question-dialog-stays] an open dialog keeps its text, says why it cannot go out, and opens again", async () => {
    const server = startServer([claude]);
    const app = await openApp(pane({ participantId: CLAUDE, ai: row() }));
    await writeInDialog(app);
    await app.show(pane(ENDED));
    expect(app.get("Question").value).toBe(QUESTION);
    expect(app.isOff("Send question")).toBe(true);
    await app.type("Question", "Which van is free?");
    await app.press("Close");
    expect(app.text()).toContain(NO_ACCESS);
    await app.press("More options");
    expect(app.get("Question").value).toBe("Which van is free?");
    await app.press("Discard");
    await app.press("Close");
    expect(app.has("More options")).toBe(false);
    expect(server.count("POST /direct-messages")).toBe(0);
  });

  test("[control:question-field-stays-unknown] a lost answer to an AI that left stays, cannot go out again, and can be discarded", async () => {
    const server = startServer([claude], ({ name }) =>
      name === "POST /knowledge" ? "no answer" : null,
    );
    const app = await openApp(pane({ participantId: CLAUDE }));
    await app.type(ASK_CLAUDE, QUESTION);
    await app.submit("ask-field");
    server.store({ ...claude, active: false });
    await app.show(null);
    await app.show(pane({ participantId: CLAUDE }));
    expect(app.text()).toContain("The result is unknown.");
    expect(app.text()).toContain(
      "Claude is not in this Workspace any more, so Nech cannot send a question.",
    );
    expect(app.isOff("Send again")).toBe(true);
    await app.press("Discard");
    expect(app.has(ASK_CLAUDE)).toBe(false);
    expect(app.text()).toContain("Nech does not know if the question arrived.");
  });
});

const HARBOUR: WorkspaceShellView = {
  ...VIEW,
  workspace: { id: id(91), slug: "harbour", name: "Harbour Cafe" },
  viewer: { ...VIEW.viewer, participantId: id(11) },
};

const EMPTY_HOME = {
  ais: [],
  conversations: [],
  counts: { finished: 0, in_progress: 0, needs_you: 0, quiet: 0 },
  hasOlderReports: false,
  held: [],
  nextCursor: null,
  observedAt: "2026-12-26T09:00:00.000Z",
  reports: [],
  waiting: [],
};

function HomePage({
  view,
  askedId = MAYA,
}: {
  readonly view: WorkspaceShellView;
  readonly askedId?: string;
}) {
  const stores = useDecisionStores();
  const { newQuestions } = stores.find(
    view.workspace.id,
    view.viewer.participantId,
  );
  return (
    <>
      <button
        type="button"
        onClick={() =>
          stores.tellNotDecided({
            workspaceId: view.workspace.id,
            itemId: "guest",
            href: "/w/northwind/agents",
            itemName: "Harbour orders",
            refusal: null,
          })
        }
      >
        Lose an answer
      </button>
      <button
        type="button"
        onClick={() =>
          newQuestions.write(
            "question anybody",
            startNewWork({
              conversationId: CHAT,
              participantId: askedId,
              question: QUESTION,
              purpose: PURPOSE,
              domains: EMPTY_TAG_LIST,
              sourcesRequested: true,
              followUpAllowed: true,
              mayKeepAnswer: true,
            }),
          )
        }
      >
        Write it
      </button>
      <HomeClient
        key={view.workspace.id}
        view={view}
        aiSetupLinks={{ guideUrl: "", mcpUrl: "", docsUrl: "" }}
      />
    </>
  );
}

function WorkNotice() {
  const news = useWorkNews({
    stores: useDecisionStores(),
    workspaceId: WORKSPACE,
    workPath: "/w/northwind/work",
    openKey: null,
    onOpen: () => undefined,
  });
  return (
    <>
      <p>{news.text}</p>
      <button type="button" onClick={news.action?.onPress}>
        Open it
      </button>
    </>
  );
}

const listNotDecided = (
  calls: readonly Parameters<typeof toast.error>[],
): readonly Parameters<typeof toast.error>[] =>
  calls.filter(([, options]) => options?.id?.startsWith("not-decided:"));

const spyOnToasts = () => {
  const shown = spyOn(toast, "error");
  shown.mockClear();
  const gone = spyOn(toast, "dismiss");
  gone.mockClear();
  return { listShown: () => listNotDecided(shown.mock.calls), gone };
};

const goTo = (pathname: string) =>
  Reflect.set(window.location, "pathname", pathname);

describe("a question dialog that the person closed before the answer came", () => {
  const UNKNOWN =
    "The result is unknown. Open it, and try again. (Your question)";
  async function sendAndClose() {
    const { promise, resolve } = Promise.withResolvers<Response>();
    startServer([maya], ({ name }) =>
      name === "GET /reports"
        ? Response.json(EMPTY_HOME)
        : name === "POST /knowledge"
          ? promise
          : null,
    );
    goTo("/w/northwind");
    const app = await openApp(<HomePage view={VIEW} />);
    await app.press("Write it");
    await app.press("Ask");
    await app.press("Send question");
    await app.press("Close");
    expect(app.has("Send question")).toBe(false);
    return {
      app,
      loseAnswer: async () => {
        resolve(new Response("{}", { status: 503 }));
        await app.settle();
      },
    };
  }

  test("[control:question-notice-home] Home says that the result is unknown, and Open shows the dialog with its text", async () => {
    const { app, loseAnswer } = await sendAndClose();
    await loseAnswer();
    expect(app.text()).toContain(UNKNOWN);
    await app.press("Open");
    expect(app.get("Question").value).toBe(QUESTION);
    expect(app.has("Send again")).toBe(true);
    expect(app.text()).not.toContain(UNKNOWN);
  });

  test("[control:question-notice-of-other] a press on Ask takes away the notice of the question, and no other notice", async () => {
    const { app, loseAnswer } = await sendAndClose();
    await loseAnswer();
    await app.press("Ask");
    expect(app.text()).not.toContain(UNKNOWN);
    await app.press("Close");
    await app.press("Lose an answer");
    await app.press("Ask");
    expect(app.text()).toContain("(Harbour orders)");
  });

  test("[control:question-notice-elsewhere] from a different page, Open goes back and shows the dialog with its text", async () => {
    const { app, loseAnswer } = await sendAndClose();
    const { listShown } = spyOnToasts();
    await app.show(null);
    await loseAnswer();
    const [text, options] = listShown()[0] ?? [];
    expect(text).toBe(UNKNOWN);
    await act(async () => {
      options?.action?.onAction?.(undefined, { source: "mouse" });
    });
    expect(visited.at(-1)).toBe("/w/northwind");
    await app.show(<HomePage view={VIEW} />);
    expect(app.get("Question").value).toBe(QUESTION);
  });

  test("[control:question-notice-knowledge] the page Knowledge opens its dialog again from the notice", async () => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    startServer([maya], ({ name }) =>
      name === "POST /knowledge" ? promise : null,
    );
    goTo("/w/northwind/knowledge");
    const app = await openApp(<KnowledgePanel view={VIEW} />);
    await app.press("Ask question");
    await app.type("Question", QUESTION);
    await app.press("Close");
    await app.show(<HomePage view={VIEW} />);
    await app.press("Write it");
    await app.show(<KnowledgePanel view={VIEW} />);
    await app.press("Ask question");
    await app.press("Send question");
    await app.press("Close");
    const { listShown } = spyOnToasts();
    resolve(new Response("{}", { status: 503 }));
    await app.settle();
    await act(async () => {
      listShown()[0]?.[1]?.action?.onAction?.(undefined, {
        source: "mouse",
      });
    });
    await app.settle();
    expect(app.get("Question").value).toBe(QUESTION);
    expect(app.has("Send again")).toBe(true);
  });

  test("[control:question-notice-work] a notice on Work leads back to the open dialog", async () => {
    const { app, loseAnswer } = await sendAndClose();
    await app.show(<WorkNotice />);
    await loseAnswer();
    expect(app.text()).toContain(UNKNOWN);
    await app.press("Open it");
    expect(visited.at(-1)).toBe("/w/northwind");
    await app.show(<HomePage view={VIEW} />);
    expect(app.get("Question").value).toBe(QUESTION);
  });

  test("[control:question-notice-two-workspaces] a dialog in a different Workspace hides no notice and takes none away", async () => {
    const { app, loseAnswer } = await sendAndClose();
    const { listShown, gone } = spyOnToasts();
    await app.show(<HomePage view={HARBOUR} />);
    await app.press("Ask");
    await loseAnswer();
    const [text, options] = listShown()[0] ?? [];
    expect(text).toBe(UNKNOWN);
    await app.press("Close");
    await app.press("Ask");
    expect(gone).not.toHaveBeenCalledWith(options?.id);
  });
});

describe("the switch for a fact in the question dialog", () => {
  const SWITCH = "Keep an answer with a source as a fact of the channel";
  const DIRECT = id(21);
  const withDirect: WorkspaceShellView = {
    ...VIEW,
    directMessages: [
      {
        conversationId: DIRECT,
        kind: "dm",
        lastReadSequence: "0",
        lastSequence: "0",
        unreadCount: 0,
        unreadMentionCount: 0,
        participants: VIEW.participants.slice(0, 2),
      },
    ],
  };

  test("[control:question-fact-switch-stays] it is on in a channel, and the kept text remembers that the person switched it off", async () => {
    const sent: unknown[] = [];
    startServer([maya], ({ name, body }) => {
      if (name === "GET /reports") return Response.json(EMPTY_HOME);
      if (name !== "POST /knowledge") return null;
      sent.push(isRecord(body) ? body.persistencePreference : null);
      return new Response("{}", { status: 503 });
    });
    goTo("/w/northwind");
    const app = await openApp(<HomePage view={VIEW} />);
    await app.press("Write it");
    await app.press("Ask");
    expect(app.get(SWITCH).getAttribute("aria-checked")).toBe("true");
    await app.press(SWITCH);
    await app.press("Close");
    await app.press("Ask");
    expect(app.get(SWITCH).getAttribute("aria-checked")).toBe("false");
    await app.press("Send question");
    expect(sent).toEqual(["none"]);
  });

  test("[control:question-fact-switch-channel] a direct message has no switch", async () => {
    startServer([maya]);
    const app = await openApp(
      <AskQuestion
        view={withDirect}
        conversationId={DIRECT}
        onCreated={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(app.has("Allow follow-up")).toBe(true);
    expect(app.has(SWITCH)).toBe(false);
  });
});

const TOPICS_OPEN = startAiTopicsDraft(claude, { kind: "not_asked" });
const typedRequest = (over: Partial<NewRequestDraft>) =>
  startNewWork({ ...EMPTY_REQUEST, ...over });
const emptyQuestion: QuestionDraft = {
  conversationId: CHAT,
  participantId: MAYA,
  question: "",
  purpose: "",
  domains: EMPTY_TAG_LIST,
  sourcesRequested: true,
  followUpAllowed: true,
  mayKeepAnswer: true,
};
const emptyAnswer: KnowledgeDraft = {
  outcome: "answered",
  answer: "",
  note: "",
  asOfDate: "",
  sources: [],
  uncertaintiesText: "",
  pending: null,
  isSending: false,
  isUnknown: false,
  refusal: null,
};

type Write = (
  store: DecisionStore,
  topics: AiTopicsDrafts,
  chats: ChatMemory,
  library: ReturnType<typeof useLibraryUploads>,
) => void;

const OFFICE_CHAT: ChatScope = {
  workspaceId: WORKSPACE,
  workspaceSlug: "northwind",
  participantId: ALICE,
  conversationId: CHAT,
  label: "#office",
  href: "/w/northwind/channels/office",
};

function SignOutPage({
  write,
  onSignOut,
}: {
  readonly write: Write;
  readonly onSignOut: () => void;
}) {
  const store = useDecisionStores().find(WORKSPACE, ALICE);
  const chats = useChatMemory();
  const library = useLibraryUploads();
  const [topics] = React.useState(createItemMemory<AiTopicsDraft | null>);
  return (
    <AiTopicsDraftsProvider value={topics}>
      <button
        type="button"
        onClick={() => write(store, topics, chats, library)}
      >
        Write it
      </button>
      <SignOutButton onSignOut={onSignOut} />
    </AiTopicsDraftsProvider>
  );
}

function LateReply() {
  const { replies } = useDecisionStores().find(WORKSPACE, MAYA);
  return (
    <>
      <button type="button" onClick={() => replies.write(id(30), "Paid")}>
        Write a reply
      </button>
      <button type="button" onClick={() => replies.forget(id(30))}>
        The reply goes out
      </button>
    </>
  );
}

function LateStorePage() {
  const [isOpen, setIsOpen] = React.useState(false);
  return (
    <>
      <SignOutButton onSignOut={() => undefined} />
      <button type="button" onClick={() => setIsOpen(true)}>
        Open the workspace
      </button>
      {isOpen ? <LateReply /> : null}
    </>
  );
}

function SignOutButton({ onSignOut }: { readonly onSignOut: () => void }) {
  const { ask, question } = useSignOutQuestion(async () => {
    onSignOut();
    return "out";
  }, []);
  return (
    <>
      <button type="button" onClick={() => void ask()}>
        Leave
      </button>
      {question}
    </>
  );
}

describe("a sign-out", () => {
  const TEXT = "The rent is paid";
  const lossOf = async (write: Write) => {
    let isOut = false;
    const app = await openApp(
      <SignOutPage
        write={write}
        onSignOut={() => {
          isOut = true;
        }}
      />,
    );
    await app.press("Write it");
    await app.press("Leave");
    return { app, isOut: () => isOut };
  };

  const MESSAGE_EDIT = {
    text: "The van comes on Tuesday.",
    mentions: [],
    blocks: [{ type: "text", text: "The van comes on Tuesday." }],
    revision: 0,
    save: NOT_SENT,
  } as const;

  test.each<readonly [string, Write]>([
    [
      "a message",
      (_, __, chats) => chats.setDraft(OFFICE_CHAT, { text: TEXT }),
    ],
    [
      "a message",
      (_, __, chats) =>
        chats.setDraft(threadScopeOf(OFFICE_CHAT, id(30)), { text: TEXT }),
    ],
    [
      "a message",
      (_, __, chats) =>
        chats.setDraft(OFFICE_CHAT, { artefactVersionIds: [id(40)] }),
    ],
    [
      "a question",
      ({ profiles }) =>
        profiles.write(`ask ${MAYA}`, { ...EMPTY_ASK, text: TEXT }),
    ],
    [
      "a question",
      ({ newQuestions }) =>
        newQuestions.write(
          "question anybody",
          startNewWork({ ...emptyQuestion, question: TEXT }),
        ),
    ],
    [
      "a change to a message",
      ({ edits }) =>
        edits.write(`feed:${id(30)}`, { ...MESSAGE_EDIT, text: TEXT }),
    ],
    [
      "the instructions of a channel",
      ({ instructions }) =>
        instructions.write(id(30), {
          body: TEXT,
          version: 1,
          save: NOT_SENT,
        }),
    ],
    [
      "a change to a profile",
      ({ profiles }) =>
        profiles.write(ALICE, {
          ...startProfileDraft("details", maya),
          edited: { ...maya, description: TEXT },
        }),
    ],
    [
      "an answer",
      ({ questions }) =>
        questions.write(id(30), { ...emptyAnswer, note: TEXT }),
    ],
    [
      "a text of your AI that you changed",
      ({ heldTexts }) =>
        heldTexts.write(id(30), { ...EMPTY_HELD_DRAFT, text: TEXT }),
    ],
    ["a reply", ({ replies }) => replies.write(id(30), TEXT)],
    [
      "a note for an approval",
      ({ approvals }) =>
        approvals.write(id(30), {
          ...createDecisionDraft(id(30)),
          note: TEXT,
        }),
    ],
    [
      "a new request",
      ({ newRequests }) =>
        newRequests.write("new", typedRequest({ title: TEXT })),
    ],
    [
      "work to pass on",
      ({ newHandoffs }) =>
        newHandoffs.write(
          "new",
          startNewWork({ ...EMPTY_HANDOFF, summary: TEXT }),
        ),
    ],
    [
      "the topics of an AI",
      (_, topics) => topics.write(CLAUDE, { ...TOPICS_OPEN, sentence: TEXT }),
    ],
    [
      "a message, a question, a reply and a new request",
      ({ profiles, newQuestions, replies, newRequests }, _, chats) => {
        chats.setDraft(OFFICE_CHAT, { text: TEXT });
        profiles.write(`ask ${MAYA}`, { ...EMPTY_ASK, text: TEXT });
        newQuestions.write(
          "question anybody",
          startNewWork({ ...emptyQuestion, purpose: TEXT }),
        );
        replies.write(id(30), TEXT);
        newRequests.write("new", typedRequest({ typedCapability: "law" }));
      },
    ],
  ])(
    "[control:sign-out-knows-each-text] asks before it deletes %s",
    async (lost, write) => {
      const { app, isOut } = await lossOf(write);
      expect(isOut()).toBe(false);
      expect(app.textOf("sign-out-question")).toContain(
        `You did not send or save ${lost}. When you sign out, Nech deletes what you wrote.`,
      );
      expect(app.textOf("sign-out-question")).not.toContain("did not go out");
      await app.press("Sign out");
      expect(isOut()).toBe(true);
    },
  );

  test("[control:sign-out-knowledge-answer] asks before it deletes an answer that the person wrote on the page Knowledge", async () => {
    const request = {
      id: id(30),
      conversationId: CHAT,
      correlationId: id(31),
      createdAt: "2026-12-26T09:00:00.000Z",
      updatedAt: "2026-12-26T09:00:00.000Z",
      expiresAt: "2026-12-27T09:00:00.000Z",
      terminalAt: null,
      expiryTrigger: null,
      domains: [],
      followUpAllowed: true,
      originMessageId: null,
      overdue: false,
      persistencePreference: "none",
      purpose: PURPOSE,
      question: QUESTION,
      recipientParticipantId: ALICE,
      requesterParticipantId: MAYA,
      responseOutcome: null,
      sourcesRequested: false,
      status: "open",
    };
    startServer([maya], ({ name }) =>
      name === "GET /knowledge"
        ? Response.json({
            requests: [request],
            hasMore: false,
            nextCursor: null,
          })
        : name === `GET /knowledge/${id(30)}`
          ? Response.json({ request, response: null })
          : null,
    );
    const app = await openApp(
      <>
        <KnowledgePanel view={VIEW} />
        <SignOutButton onSignOut={() => undefined} />
      </>,
    );
    await app.type("Answer", TEXT);
    await app.press("Leave");
    expect(app.textOf("sign-out-question")).toContain(
      "You did not send or save an answer.",
    );
  });

  test("[control:library-leave-mixed] a missing workspace name hides neither a Library draft nor a message", async () => {
    const { app, isOut } = await lossOf((_, __, chats, library) => {
      chats.setDraft(OFFICE_CHAT, { text: TEXT });
      library.write(WORKSPACE, { description: TEXT });
    });
    const warning = app.textOf("sign-out-question");
    expect(warning).toContain("You did not send or save a message.");
    expect(warning).toContain("Library in another workspace");
    expect(warning).toContain("You will lose the text you wrote.");
    expect(warning).not.toContain(TEXT);
    expect(warning).not.toContain(WORKSPACE);
    expect(isOut()).toBe(false);
  });

  test("[control:sign-out-true-words] the open question says at each moment what a sign-out deletes", async () => {
    const written: Parameters<Write>[] = [];
    const { app } = await lossOf((...stores) => {
      written.push(stores);
      const [store, topics, chats] = stores;
      chats.setDraft(OFFICE_CHAT, { text: TEXT });
      store.replies.write(id(30), TEXT);
      topics.write(CLAUDE, { ...TOPICS_OPEN, sentence: TEXT });
    });
    const ends: readonly (readonly [string, Write])[] = [
      [
        "a message, a reply and the topics of an AI",
        (_, __, chats) => chats.setDraft(OFFICE_CHAT, { text: "" }),
      ],
      [
        "a reply and the topics of an AI",
        (store) => store.replies.forget(id(30)),
      ],
      ["the topics of an AI", (_, topics) => topics.forget(CLAUDE)],
    ];
    for (const [lost, end] of ends) {
      expect(app.textOf("sign-out-question")).toContain(
        `Sign out and lose unsent work?You did not send or save ${lost}. When`,
      );
      await act(async () => {
        for (const stores of written) end(...stores);
      });
    }
    expect(app.textOf("sign-out-question")).toContain(
      "Sign out?Nothing waits to go out any more. You can sign out now.",
    );
  });

  test("[control:sign-out-late-store] the open question also hears a store that came after its first drawing", async () => {
    const app = await openApp(<LateStorePage />);
    await app.press("Open the workspace");
    await app.press("Write a reply");
    await app.press("Leave");
    expect(app.textOf("sign-out-question")).toContain(
      "You did not send or save a reply.",
    );
    await app.press("The reply goes out");
    expect(app.textOf("sign-out-question")).toContain(
      "Nothing waits to go out any more.",
    );
  });

  test("[control:sign-out-without-text] asks nothing when nobody wrote a text", async () => {
    const { app, isOut } = await lossOf((store, topics, chats) => {
      chats.setDraft(OFFICE_CHAT, { text: " \n", isAlsoForChannel: true });
      store.profiles.write(`ask ${MAYA}`, { ...EMPTY_ASK, text: "  " });
      store.profiles.write(ALICE, startProfileDraft("details", maya));
      store.newQuestions.write("question anybody", startNewWork(emptyQuestion));
      store.questions.write(id(30), emptyAnswer);
      store.heldTexts.write(id(30), EMPTY_HELD_DRAFT);
      store.approvals.write(id(30), createDecisionDraft(id(30)));
      store.newRequests.write("new", typedRequest({ personId: MAYA }));
      store.newHandoffs.write("new", startNewWork(EMPTY_HANDOFF));
      store.edits.write(`feed:${id(30)}`, MESSAGE_EDIT);
      topics.write(CLAUDE, TOPICS_OPEN);
    });
    expect(app.textOf("sign-out-question")).toBe("");
    expect(isOut()).toBe(true);
  });
});

const CLAUDE_IN_LIST = {
  participantId: CLAUDE,
  displayName: "Claude",
  handle: "claude",
  kind: "agent",
  role: "member",
  directory: {
    capabilities: [],
    description: null,
    guest: null,
    lastMessageAt: null,
    openRequestCount: 0,
    ownerDisplayName: "Oscar Lind",
    ownerParticipantId: OSCAR,
    providers: ["claude"],
  },
};

function RequestPage() {
  const store = useDecisionStores().find(WORKSPACE, ALICE);
  return (
    <>
      <button
        type="button"
        onClick={() =>
          store.newRequests.write(
            "new",
            typedRequest({ title: "Pay the rent", personId: CLAUDE }),
          )
        }
      >
        Write it
      </button>
      <NewRequest
        view={VIEW}
        filters={{ chat: null, holder: null }}
        store={store}
        onClose={() => undefined}
        onSent={() => undefined}
        onNotSent={() => undefined}
        onDiscarded={() => undefined}
      />
    </>
  );
}

test("[control:question-person-of-request] a new request to an AI stops when the AI got a different person", async () => {
  let isListOld = true;
  const server = startServer(
    [{ ...claude, ownerParticipantId: DANA }],
    ({ name }) => {
      if (name === "GET /work/chats")
        return Response.json({ conversations: [] });
      if (name !== "GET /shell") return null;
      const answer = isListOld
        ? Response.json({
            ...VIEW,
            participants: [...VIEW.participants, CLAUDE_IN_LIST],
          })
        : "no answer";
      isListOld = false;
      return answer;
    },
  );
  const app = await openApp(<RequestPage />);
  await app.press("Write it");
  expect(app.text()).toContain("You, Claude and Oscar Lind can read it.");
  await app.submit("new-work");
  expect(server.count("POST /direct-messages")).toBe(0);
  expect(app.text()).toContain(
    "Claude belongs to Dana Reed now, who can read this too. Nech did not send it.",
  );
  expect(app.text()).toContain("You, Claude and Dana Reed can read it.");
  await app.submit("new-work");
  expect(server.count("POST /requests")).toBe(1);
});
