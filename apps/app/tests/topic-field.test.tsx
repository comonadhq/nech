import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { MemoryRecordDto, ParticipantProfileDto } from "@nech/contracts";
import { QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import * as React from "react";
import {
  createDecisionStore,
  DecisionStoresProvider,
} from "../src/components/home/decision-store";
import { MemoryPanel } from "../src/components/memory-client";
import type { PeopleNews } from "../src/components/people/pane-props";
import { ParticipantPane } from "../src/components/people/participant-pane";
import { createAppQueryClient } from "../src/components/providers";
import { NewRequest } from "../src/components/work/new-request";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import { NO_WORK_FILTERS } from "../src/lib/work-address";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";
import {
  DomNode,
  listNodes,
  makeEvent,
  startSmallDom,
  type DomEvent,
} from "./support/small-dom";
import { act } from "./support/watched-step";

const openRoot = startSmallDom();
let onWindow = new DomNode(0, "#window", null);
let visited: string[] = [];

const goTo = (pathname: string, search = "") =>
  Object.assign(window.location, { pathname, search });

beforeEach(() => {
  onWindow = new DomNode(0, "#window", null);
  visited = [];
  goTo("/w/northwind/agents", "?participantId=maya");
  Object.assign(window, {
    addEventListener: onWindow.addEventListener.bind(onWindow),
    removeEventListener: onWindow.removeEventListener.bind(onWindow),
  });
  Object.assign(globalThis, { CSS: { escape: String } });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "CSS");
});

const id = (part: number) =>
  `60000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const [ALICE, MAYA, WORKSPACE, CHAT, VAN] = [
  id(1),
  id(2),
  id(90),
  id(20),
  id(30),
];

const VIEW: WorkspaceShellView = {
  workspace: { id: WORKSPACE, slug: "northwind", name: "Northwind Studio" },
  viewer: {
    participantId: ALICE,
    handle: "alice",
    displayName: "Alice Morgan",
    kind: "human",
    role: "admin",
    description: null,
    capabilities: [],
    knowledgeDomains: [],
    profileRevision: 0,
    canSend: true,
    canCreateChannel: true,
    canCreateDm: true,
    canManageWorkspace: true,
  },
  channels: [],
  discoverableChannels: [],
  directMessages: [],
  participants: [],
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
  knowledgeDomains: ["offers"],
  profileRevision: 3,
  primaryProvider: null,
  active: true,
};
const alice = { ...maya, participantId: ALICE, displayName: "Alice Morgan" };

const van: MemoryRecordDto = {
  id: VAN,
  workspaceId: WORKSPACE,
  scope: "conversation",
  conversationId: CHAT,
  ownerParticipantId: null,
  kind: "fact",
  origin: "direct",
  replacesMemoryId: null,
  supersededByMemoryId: null,
  title: "The blue van",
  summary: null,
  body: "It is free on Monday.",
  tags: ["van"],
  knowledgeDomains: [],
  status: "active",
  confirmedAt: null,
  confirmedByParticipantId: null,
  currentVersion: 1,
  createdAt: "2026-12-24T09:00:00.000Z",
  updatedAt: "2026-12-24T09:00:00.000Z",
  terminalAt: null,
};

type Answer = Response | "no answer" | Promise<Response>;

function startServer(answer: (call: string) => Answer | null = () => null) {
  const calls: string[] = [];
  const serve = async (input: string | URL | Request, init?: RequestInit) => {
    const { pathname, search } = new URL(
      input instanceof Request ? input.url : input,
      "http://nech.test",
    );
    const call = `${init?.method ?? "GET"} ${pathname.replace("/api/workspaces/northwind", "")}${search}`;
    calls.push(call);
    const own = answer(call);
    if (own === "no answer") throw new TypeError("network");
    if (own !== null) return own;
    const participant = [alice, maya].find(
      ({ participantId }) => call === `GET /participants/${participantId}`,
    );
    if (participant !== undefined) return Response.json({ participant });
    if (call === `GET /memories/${VAN}?includeFact=true`)
      return Response.json({
        record: van,
        latestSources: [],
        openConflict: null,
      });
    if (call.startsWith("GET /memories?"))
      return Response.json({
        records: [van],
        nextCursor: null,
        hasMore: false,
      });
    return new Response("{}", { status: 500 });
  };
  globalThis.fetch = Object.assign(serve, { preconnect: fetch.preconnect });
  return {
    calls,
    count: (call: string) => calls.filter((one) => one === call).length,
  };
}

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

async function openPage(first: React.ReactElement) {
  const client = createAppQueryClient();
  const wrap = (page: React.ReactElement) => (
    <AppRouterContext.Provider value={ROUTER}>
      <NuqsTestingAdapter>
        <QueryClientProvider client={client}>
          <DecisionStoresProvider>
            <WorkspaceChromeProvider value={CHROME}>
              {page}
            </WorkspaceChromeProvider>
          </DecisionStoresProvider>
        </QueryClientProvider>
      </NuqsTestingAdapter>
    </AppRouterContext.Provider>
  );
  const app = await openRoot(wrap(first), () => client.isFetching() > 0);
  const send = async (node: DomNode | undefined, ...events: DomEvent[]) => {
    await act(async () => {
      for (const event of events) node?.dispatchEvent(event);
    });
    await app.settle();
  };
  const listAround = (name: string) => {
    const root = app.get(name).getRootNode();
    return root === null ? [] : listNodes(root);
  };
  return {
    ...app,
    show: (page: React.ReactElement) => app.show(wrap(page)),
    key: (name: string, key: string) =>
      send(app.get(name), makeEvent("keydown", key)),
    leaveField: (name: string) => send(app.get(name), makeEvent("focusout")),
    listBoxes: (name: string) =>
      listAround(name).filter(
        (node) => node.getAttribute("role") === "checkbox",
      ),
    pressBox: (box: DomNode | undefined) => send(box, makeEvent("click")),
    pressSubmitFrom: async (name: string, testId: string) => {
      const field = app.get(name);
      const form = listAround(name).find(
        (node) => node.getAttribute("data-testid") === testId,
      );
      if (form === undefined) throw new Error(`No form ${testId}`);
      await act(async () => {
        onWindow.hear(makeEvent("pointerdown"), true);
        field.dispatchEvent(makeEvent("focusout"));
        onWindow.hear(makeEvent("pointerup"), true);
        form.dispatchEvent(makeEvent("submit"));
      });
      await app.settle();
    },
  };
}

const DRAFTS = () => createDecisionStore().profiles;

function PersonOnPage({
  participantId,
  drafts,
  isOpen = true,
}: {
  readonly participantId: string;
  readonly drafts: ReturnType<typeof DRAFTS>;
  readonly isOpen?: boolean;
}) {
  const [news, setNews] = React.useState<PeopleNews | null>(null);
  return (
    <>
      {isOpen ? (
        <ParticipantPane
          view={VIEW}
          headingRef={null}
          nowMs={Date.parse("2026-12-26T09:00:00.000Z")}
          hrefOf={() => "?open"}
          onOpen={() => undefined}
          onClose={() => undefined}
          onNews={setNews}
          onChanged={async () => undefined}
          drafts={drafts}
          participantId={participantId}
          person={null}
          ai={null}
          trouble={null}
          tasks={null}
          connections={[]}
        />
      ) : null}
      <p>{news?.text}</p>
      <button type="button" onClick={news?.action?.onPress}>
        {news?.action?.label}
      </button>
    </>
  );
}

const SKILLS = "What they must know, if anything";
const TOO_LONG = "Your text has 501 characters. The limit is 500.";

describe("the reason of a wrong field of a profile", () => {
  const openForm = async () => {
    startServer();
    const app = await openPage(
      <PersonOnPage participantId={ALICE} drafts={DRAFTS()} />,
    );
    await app.press("Edit what others can ask you");
    return app;
  };

  test.each([
    [
      "Your name after the @",
      "Alice Morgan",
      "Use 2 to 32 small letters or digits. A word such as all or here is not free.",
      "Change the name after the @ first.",
    ],
    ["description", "a".repeat(501), TOO_LONG, "Make the text shorter first."],
    [
      "Skills that a task can ask for",
      "c++",
      "Nech cannot save c++. Use only the letters a to z, digits and hyphens, and 64 characters at most.",
      "Change the word in Skills first.",
    ],
  ])(
    "[control:people-reason-once] the reason of %s stands only below it, and the foot names what to change",
    async (field, text, reason, nextStep) => {
      const app = await openForm();
      await app.type(field, text);
      await app.pressSubmitFrom(field, "profile-form");
      expect(app.text().split(reason)).toHaveLength(2);
      expect(app.text().split(nextStep)).toHaveLength(2);
    },
  );

  test("[control:people-reason-each] each wrong field has its reason, and a reason goes when its own field is right", async () => {
    const app = await openForm();
    await app.type("Topics", "c++");
    await app.leaveField("Topics");
    await app.type("description", "a".repeat(501));
    expect(app.text()).toContain("Change the word in Topics first.");
    await app.pressSubmitFrom("description", "profile-form");
    expect(app.text()).toContain("Nech cannot save c++.");
    expect(app.text()).toContain("Make the text shorter first.");
    await app.type("description", "I know the rent.");
    expect(app.text()).not.toContain(TOO_LONG);
    expect(app.text()).toContain("Nech cannot save c++.");
    expect(app.text()).toContain("Change the word in Topics first.");
  });

  test("[control:people-reason-nothing] the form says that nothing changed until something changes", async () => {
    const app = await openForm();
    await app.type("Topics", "offers");
    await app.pressSubmitFrom("Topics", "profile-form");
    expect(app.get("Topics").value).toBe("");
    expect(app.text()).toContain("You changed nothing.");
    await app.type("Topics", "rent");
    expect(app.text()).not.toContain("You changed nothing.");
  });
});

describe("the reason of a field stays while a typed topic ends late", () => {
  test("[control:topic-late-step-profile] Save with a topic in work and a text that is too long shows the reason until the text is right", async () => {
    startServer();
    const app = await openPage(
      <PersonOnPage participantId={ALICE} drafts={DRAFTS()} />,
    );
    await app.press("Edit what others can ask you");
    await app.type("description", "a".repeat(501));
    await app.type("Topics", "pricing, c++");
    await app.pressSubmitFrom("Topics", "profile-form");
    expect(app.has("Remove pricing")).toBe(true);
    expect(app.text()).toContain(TOO_LONG);
    expect(app.text()).toContain("Nech cannot save c++.");
    await app.type("Topics", "");
    expect(app.text()).toContain(TOO_LONG);
    expect(app.text()).not.toContain("Nech cannot save c++.");
    await app.type("description", "a".repeat(500));
    expect(app.text()).not.toContain("The limit is 500.");
  });

  test("[control:topic-late-step-request] Send with a skill in work and an empty task shows the reason until the task has a text", async () => {
    startServer();
    const app = await openPage(
      <NewRequest
        view={VIEW}
        filters={NO_WORK_FILTERS}
        store={createDecisionStore()}
        onClose={() => undefined}
        onSent={() => undefined}
        onNotSent={() => undefined}
        onDiscarded={() => undefined}
      />,
    );
    await app.press("The first one who can");
    await app.type(SKILLS, "car insurance");
    await app.pressSubmitFrom(SKILLS, "new-work");
    expect(app.has("Remove car-insurance")).toBe(true);
    expect(app.text()).toContain("Write what you need.");
    await app.type("details", "The van has no insurance.");
    expect(app.text()).toContain("Write what you need.");
    await app.type("Task", "Insure the van");
    expect(app.text()).not.toContain("Write what you need.");
  });
});

describe("a filter of Memory", () => {
  const FREE_ON_FRIDAY = "It is free on Friday.";
  async function openEditor() {
    const server = startServer();
    const app = await openPage(
      <MemoryPanel view={VIEW} conversationId={CHAT} />,
    );
    await app.press("The blue van · active · v1");
    await app.press("Update");
    await app.type("Body", FREE_ON_FRIDAY);
    const reads = () =>
      server.calls.filter((call) => call.startsWith("GET /memories?"));
    return { app, reads };
  }

  test.each(["Filter tags", "Filter knowledge domains"])(
    "[control:memory-filter-leave] a word that the person leaves in %s stays there, filters nothing and closes nothing",
    async (field) => {
      const { app, reads } = await openEditor();
      const before = reads().length;
      await app.type(field, "bus");
      await app.leaveField(field);
      expect(app.get("Body").value).toBe(FREE_ON_FRIDAY);
      expect(app.get(field).value).toBe("bus");
      expect(app.has("Remove bus")).toBe(false);
      expect(reads()).toHaveLength(before);
    },
  );

  test("[control:memory-filter-enter] Enter and a comma filter the list, and the text in the open editor stays", async () => {
    const { app, reads } = await openEditor();
    await app.type("Filter tags", "bus");
    await app.key("Filter tags", "Enter");
    expect(app.has("Remove bus")).toBe(true);
    expect(reads().at(-1)).toContain("tags=bus");
    expect(app.get("Body").value).toBe(FREE_ON_FRIDAY);
    await app.type("Filter knowledge domains", "travel");
    await app.key("Filter knowledge domains", ",");
    expect(reads().at(-1)).toContain("knowledgeDomains=travel");
    expect(app.get("Body").value).toBe(FREE_ON_FRIDAY);
  });

  test("[control:memory-filter-search] the search and a check box keep the text in the open editor too", async () => {
    const { app, reads } = await openEditor();
    await app.type("Search memories", "van");
    expect(app.get("Body").value).toBe(FREE_ON_FRIDAY);
    await app.type("Search memories", "");
    const boxes = app.listBoxes("Search memories");
    expect(boxes).toHaveLength(10);
    for (const box of [boxes[3], boxes[5]]) {
      const before = reads().length;
      await app.pressBox(box);
      expect(reads().length).toBeGreaterThan(before);
      expect(app.get("Body").value).toBe(FREE_ON_FRIDAY);
    }
  });

  test("[control:memory-form-leave] in the form of a memory a typed tag counts when the person leaves the field", async () => {
    const { app } = await openEditor();
    await app.type("Tags", "Late parcels");
    await app.leaveField("Tags");
    expect(app.has("Remove late-parcels")).toBe(true);
    expect(app.get("Tags").value).toBe("");
  });
});

describe("Open in chat", () => {
  const OPEN = "Open in chat";
  const FAILED = "Nech could not open the chat.";
  const MAKE_CHAT = "POST /direct-messages";
  const CHAT_HREF = `/w/northwind/dm/${CHAT}`;
  const made = () => Response.json({ conversationId: CHAT });

  function openMaya(answer: () => Answer) {
    const server = startServer((call) =>
      call === MAKE_CHAT ? answer() : null,
    );
    const drafts = DRAFTS();
    const pageWith = (isOpen: boolean) => (
      <PersonOnPage participantId={MAYA} drafts={drafts} isOpen={isOpen} />
    );
    return openPage(pageWith(true)).then((app) => ({
      app,
      server,
      closePane: () => {
        goTo("/w/northwind/agents");
        return app.show(pageWith(false));
      },
    }));
  }

  test("[control:people-open-chat-again] Try again opens the chat also when the pane is closed, and says each result", async () => {
    let answer: Answer = "no answer";
    const { app, server, closePane } = await openMaya(() => answer);
    await app.press(OPEN);
    expect(app.text()).toContain(FAILED);
    await closePane();
    const late = Promise.withResolvers<Response>();
    answer = late.promise;
    await app.press("Try again");
    expect(app.text()).not.toContain(FAILED);
    expect(app.has("Try again")).toBe(false);
    late.resolve(new Response("{}", { status: 503 }));
    await app.settle();
    expect(app.text()).toContain(FAILED);
    expect(visited).toEqual([]);
    answer = made();
    await app.press("Try again");
    expect(visited).toEqual([CHAT_HREF]);
    expect(server.count(MAKE_CHAT)).toBe(3);
  });

  test("[control:people-open-chat-closed] a chat that is ready after the person closed the pane waits for a press", async () => {
    const late = Promise.withResolvers<Response>();
    const { app, closePane } = await openMaya(() => late.promise);
    await app.press(OPEN);
    await closePane();
    late.resolve(made());
    await app.settle();
    expect(visited).toEqual([]);
    expect(app.text()).toContain("The chat is ready.");
    await app.press("Open chat");
    expect(visited).toEqual([CHAT_HREF]);
  });

  test("[control:people-open-chat-left] a late chat does not move a person who went to a different page", async () => {
    let answer: Answer = "no answer";
    const { app, closePane } = await openMaya(() => answer);
    await app.press(OPEN);
    await closePane();
    const late = Promise.withResolvers<Response>();
    answer = late.promise;
    await app.press("Try again");
    goTo("/w/northwind/work");
    await app.show(<p>Work</p>);
    late.resolve(made());
    await app.settle();
    expect(visited).toEqual([]);
  });
});
