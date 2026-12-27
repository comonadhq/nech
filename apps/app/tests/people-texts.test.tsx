import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { ParticipantProfileDto } from "@nech/contracts";
import { toast } from "@nech/ui";
import { environmentManager, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import * as React from "react";
import { ChatMemoryProvider } from "../src/components/chat-memory-provider";
import {
  DecisionStoresProvider,
  useDecisionStores,
} from "../src/components/home/decision-store";
import type {
  ParticipantPaneProps,
  PeopleNews,
} from "../src/components/people/pane-props";
import { ParticipantPane } from "../src/components/people/participant-pane";
import { addTypedTags } from "../src/lib/tag-list";
import {
  createAppQueryClient,
  useClearUnsent,
} from "../src/components/providers";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import type { DirectoryRow } from "../src/lib/people-directory-model";
import { isRecord } from "../src/lib/shared";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";
import { act } from "./support/watched-step";

interface DomEvent {
  readonly type: string;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  readonly key?: string;
  defaultPrevented: boolean;
  target: DomNode | null;
  preventDefault: () => void;
  stopPropagation: () => void;
  composedPath: () => readonly DomNode[];
}

interface DomListener {
  readonly type: string;
  readonly run: (event: DomEvent) => void;
  readonly isCapture: boolean;
}

const listUp = (node: DomNode): readonly DomNode[] => [
  node,
  ...(node.parentNode === null ? [] : listUp(node.parentNode)),
];

const makeEvent = (type: string, key?: string): DomEvent => {
  const event: DomEvent = {
    type,
    bubbles: true,
    cancelable: true,
    ...(key === undefined ? {} : { key }),
    defaultPrevented: false,
    target: null,
    preventDefault: () => {
      event.defaultPrevented = true;
    },
    stopPropagation: () => undefined,
    composedPath: () => (event.target === null ? [] : listUp(event.target)),
  };
  return event;
};

class DomNode {
  readonly nodeName: string;
  readonly tagName: string;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly childNodes: DomNode[] = [];
  readonly attributes = new Map<string, string>();
  readonly style = {
    setProperty: () => undefined,
    removeProperty: () => "",
    getPropertyValue: () => "",
  };
  readonly oninput = null;
  readonly visibilityState = "visible";
  parentNode: DomNode | null = null;
  activeElement: DomNode | null = null;
  defaultView: unknown = null;
  nodeValue = "";
  checked = false;
  #value = "";
  #listeners: readonly DomListener[] = [];
  constructor(
    readonly nodeType: number,
    name: string,
    readonly document: DomNode | null,
  ) {
    this.nodeName = name.toUpperCase();
    this.tagName = this.nodeName;
  }
  get ownerDocument() {
    return this.document;
  }
  get value() {
    return this.#value;
  }
  set value(next: string) {
    this.#value = String(next);
  }
  set defaultValue(next: string) {
    if (this.tagName === "TEXTAREA") this.textContent = next;
  }
  get type() {
    return this.getAttribute("type") ?? "text";
  }
  set type(next: string) {
    this.setAttribute("type", next);
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes.at(-1) ?? null;
  }
  get children() {
    return this.childNodes.filter(({ nodeType }) => nodeType === 1);
  }
  get nextSibling() {
    const siblings = this.parentNode?.childNodes ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  get textContent(): string {
    return this.nodeType === 3
      ? this.nodeValue
      : this.childNodes.map((child) => child.textContent).join("");
  }
  set textContent(next: string) {
    if (this.nodeType === 3) this.nodeValue = next;
    else {
      for (const child of this.childNodes.splice(0)) child.parentNode = null;
      if (next !== "") this.appendChild(new DomNode(3, "#text", this.document));
      if (this.firstChild !== null) this.firstChild.nodeValue = next;
    }
  }
  appendChild(child: DomNode) {
    return this.insertBefore(child, null);
  }
  insertBefore(child: DomNode, next: DomNode | null) {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    const place = next === null ? -1 : this.childNodes.indexOf(next);
    this.childNodes.splice(
      place === -1 ? this.childNodes.length : place,
      0,
      child,
    );
    return child;
  }
  removeChild(child: DomNode) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
    return child;
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, String(value));
    if (name === "value") this.value = value;
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  hasAttribute(name: string) {
    return this.attributes.has(name);
  }
  toggleAttribute(name: string, isOn = !this.attributes.has(name)) {
    if (isOn) this.setAttribute(name, "");
    else this.removeAttribute(name);
    return isOn;
  }
  addEventListener(
    type: string,
    run: DomListener["run"],
    options?: boolean | { readonly capture?: boolean },
  ) {
    const isCapture =
      typeof options === "boolean" ? options : options?.capture === true;
    this.#listeners = [...this.#listeners, { type, run, isCapture }];
  }
  removeEventListener(type: string, run: DomListener["run"]) {
    this.#listeners = this.#listeners.filter(
      (one) => one.type !== type || one.run !== run,
    );
  }
  hear(event: DomEvent, isCapture: boolean) {
    for (const one of this.#listeners)
      if (one.type === event.type && one.isCapture === isCapture)
        one.run.call(this, event);
  }
  dispatchEvent(event: DomEvent) {
    event.target ??= this;
    const path = listUp(this);
    for (const node of path.toReversed()) node.hear(event, true);
    for (const node of path) node.hear(event, false);
    return !event.defaultPrevented;
  }
  contains(other: DomNode | null) {
    return other !== null && listUp(other).includes(this);
  }
  focus() {
    if (this.document !== null) this.document.activeElement = this;
  }
  blur() {}
  scrollIntoView() {}
  matches() {
    return false;
  }
  closest() {
    return null;
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  getRootNode() {
    return this.document;
  }
  compareDocumentPosition() {
    return 0;
  }
  getBoundingClientRect() {
    return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }
}

const makeDocument = () => {
  const root = new DomNode(9, "#document", null);
  const documentElement = new DomNode(1, "html", root);
  const body = new DomNode(1, "body", root);
  root.appendChild(documentElement);
  documentElement.appendChild(body);
  root.activeElement = body;
  const makeNode = (nodeType: number, name: string) => (text: string) => {
    const node = new DomNode(nodeType, name, root);
    node.nodeValue = text;
    return node;
  };
  return Object.assign(root, {
    documentElement,
    body,
    hasFocus: () => true,
    createElement: (name: string) => new DomNode(1, name, root),
    createElementNS: (_: string, name: string) => new DomNode(1, name, root),
    createTextNode: makeNode(3, "#text"),
    createComment: makeNode(8, "#comment"),
    getElementById: (id: string) =>
      listNodes(root).find((node) => node.getAttribute("id") === id) ?? null,
  });
};

class NoObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
class OtherElement {}

const listNodes = (root: DomNode): readonly DomNode[] => [
  root,
  ...root.childNodes.flatMap(listNodes),
];

const realFetch = globalThis.fetch;
const replaced = new Map<string, PropertyDescriptor | undefined>();
let dom = makeDocument();
let leavePage = async () => {};

beforeEach(() => {
  dom = makeDocument();
  const page = {
    document: dom,
    location: { origin: "http://nech.test", pathname: "/", assign: () => {} },
    navigator: { userAgent: "test" },
    Element: DomNode,
    HTMLElement: DomNode,
    Node: DomNode,
    SVGElement: OtherElement,
    HTMLIFrameElement: OtherElement,
    HTMLInputElement: DomNode,
    HTMLTextAreaElement: DomNode,
    HTMLButtonElement: OtherElement,
    HTMLSelectElement: OtherElement,
    HTMLFormElement: OtherElement,
    HTMLLabelElement: OtherElement,
    HTMLMeterElement: OtherElement,
    HTMLOutputElement: OtherElement,
    HTMLProgressElement: OtherElement,
    MutationObserver: NoObserver,
    ResizeObserver: NoObserver,
    requestAnimationFrame: (run: () => void) => {
      run();
      return 0;
    },
    cancelAnimationFrame: () => {},
    getComputedStyle: () => ({ fontSize: "16px" }),
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    matchMedia: () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
    IS_REACT_ACT_ENVIRONMENT: false,
  };
  dom.defaultView = page;
  environmentManager.setIsServer(() => false);
  for (const [name, value] of Object.entries({ ...page, window: page })) {
    replaced.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      value,
      configurable: true,
      writable: true,
    });
  }
});

afterEach(async () => {
  await leavePage();
  await Bun.sleep(5);
  globalThis.fetch = realFetch;
  environmentManager.setIsServer(() => true);
  for (const [name, before] of replaced)
    if (before === undefined) Reflect.deleteProperty(globalThis, name);
    else Object.defineProperty(globalThis, name, before);
  replaced.clear();
});

const id = (part: number) =>
  `50000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const [ALICE, MAYA, CLAUDE, OSCAR] = [id(1), id(2), id(3), id(4)];
const [WORKSPACE, CHAT] = [id(90), id(20)];

const PEOPLE = [
  ["Alice Morgan", ALICE],
  ["Maya Ortiz", MAYA],
  ["Oscar Lind", OSCAR],
] as const;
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
  knowledgeDomains: ["offers"],
  profileRevision: 3,
  primaryProvider: null,
  active: true,
};
const alice = { ...maya, participantId: ALICE, displayName: "Alice Morgan" };
const claude: ParticipantProfileDto = {
  ...maya,
  participantId: CLAUDE,
  displayName: "Claude",
  kind: "agent",
  ownerParticipantId: ALICE,
  primaryProvider: "claude",
};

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
    const path = pathname.replace("/api/workspaces/northwind", "");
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
  globalThis.fetch = Object.assign(serve, { preconnect: realFetch.preconnect });
  return {
    calls,
    store: (next: ParticipantProfileDto) =>
      stored.set(next.participantId, next),
    count: (name: string) => calls.filter((call) => call.name === name).length,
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
      <p data-testid="news">{news?.text}</p>
      <button type="button" onClick={news?.action?.onPress}>
        {news?.action?.label}
      </button>
    </>
  );
}

function SignOut() {
  const clearUnsent = useClearUnsent();
  return (
    <button type="button" onClick={() => clearUnsent("signed-out")}>
      Sign out
    </button>
  );
}

const CHROME = {
  workspaceSlug: "northwind",
  status: "unavailable",
  outcome: { kind: "not_found" },
} as const;

let isReading = () => false;
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 200 && isReading(); turn += 1) await Bun.sleep(5);
    await Bun.sleep(15);
  });

async function openApp(first: Shown | null) {
  const { createRoot } = await import("react-dom/client");
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const client = createAppQueryClient();
  isReading = () => client.isFetching() > 0;
  const show = (shown: Shown | null) =>
    act(async () =>
      root.render(
        <AppRouterContext.Provider value={ROUTER}>
          <NuqsTestingAdapter>
            <QueryClientProvider client={client}>
              <ChatMemoryProvider>
                <DecisionStoresProvider>
                  <WorkspaceChromeProvider value={CHROME}>
                    <SignOut />
                    {shown === null ? null : <PeoplePage shown={shown} />}
                  </WorkspaceChromeProvider>
                </DecisionStoresProvider>
              </ChatMemoryProvider>
            </QueryClientProvider>
          </NuqsTestingAdapter>
        </AppRouterContext.Provider>,
      ),
    );
  leavePage = () => act(async () => root.unmount());
  const find = (name: string) =>
    listNodes(dom.body).find(
      (node) =>
        ["BUTTON", "INPUT", "TEXTAREA"].includes(node.tagName) &&
        [
          node.getAttribute("aria-label") ?? node.textContent,
          node.getAttribute("name"),
        ].includes(name),
    );
  const get = (name: string) => {
    const node = find(name);
    if (node === undefined)
      throw new Error(`No control "${name}" in: ${dom.body.textContent}`);
    return node;
  };
  const send = async (node: DomNode, ...events: readonly DomEvent[]) => {
    await act(async () => {
      for (const event of events) node.dispatchEvent(event);
    });
    await settle();
  };
  await show(first);
  await settle();
  return {
    find,
    get,
    text: () => dom.body.textContent,
    show: async (shown: Shown | null) => {
      await show(shown);
      await settle();
    },
    press: (name: string) => send(get(name), makeEvent("click")),
    submit: async (testId: string) => {
      const form = listNodes(dom.body).find(
        (node) => node.getAttribute("data-testid") === testId,
      );
      if (form === undefined) throw new Error(`No form ${testId}`);
      await send(form, makeEvent("submit"));
    },
    type: (name: string, text: string) => {
      const field = get(name);
      Reflect.set(DomNode.prototype, "value", text, field);
      return send(field, makeEvent("input"), makeEvent("change"));
    },
    key: (name: string, key: string) =>
      send(get(name), makeEvent("keydown", key)),
    leaveField: (name: string) => send(get(name), makeEvent("focusout")),
  };
}

const ASK_MAYA = "Ask Maya Ortiz a question";
const ASK_CLAUDE = "Ask Claude a question";
const EDIT = "Edit what others can ask you";
const QUESTION = "Which offer did Acme take?";
const MAYA_HREF = `/w/northwind/agents?participantId=${MAYA}`;

function waitForAnswer() {
  const { promise, resolve } = Promise.withResolvers<Response>();
  return {
    promise,
    end: (status: number) => resolve(new Response("{}", { status })),
  };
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

describe("a text of the page", () => {
  test("[control:people-text-stays] a question is there again after the person was on a different page, and a sign-out takes it away", async () => {
    startServer([maya]);
    const app = await openApp({ participantId: MAYA });
    await app.type(ASK_MAYA, QUESTION);
    await app.show(null);
    await app.show({ participantId: MAYA });
    expect(app.get(ASK_MAYA).value).toBe(QUESTION);
    await app.show(null);
    await app.press("Sign out");
    await app.show({ participantId: MAYA });
    expect(app.get(ASK_MAYA).value).toBe("");
  });

  test("[control:people-text-not-sent] a question that failed after the person left says so and leads back", async () => {
    const late = waitForAnswer();
    startServer([maya], ({ name }) =>
      name === "POST /direct-messages" ? late.promise : null,
    );
    const { listShown, gone } = spyOnToasts();
    const app = await openApp({ participantId: MAYA });
    await app.type(ASK_MAYA, QUESTION);
    await app.submit("ask-field");
    await app.show(null);
    late.end(403);
    await settle();
    const [text, options] = listShown()[0] ?? [];
    expect(text).toBe(
      "Not done yet. Maya Ortiz cannot get your question now. Your text is still here. (Your question to Maya Ortiz)",
    );
    expect(options?.action?.label).toBe("Open");
    await act(async () => {
      options?.action?.onAction?.(undefined, { source: "mouse" });
    });
    expect(visited.at(-1)).toBe(MAYA_HREF);
    await app.show({ participantId: MAYA });
    expect(app.get(ASK_MAYA).value).toBe(QUESTION);
    expect(app.text()).toContain("Maya Ortiz cannot get your question now.");
    expect(gone).toHaveBeenCalledWith(options?.id);
  });

  test("[control:people-text-not-sent-on-its-way] a person who comes back reads that the question is on its way, and cannot send it twice", async () => {
    const late = waitForAnswer();
    const server = startServer([maya], ({ name }) =>
      name === "POST /knowledge" ? late.promise : null,
    );
    const { listShown } = spyOnToasts();
    const app = await openApp({ participantId: MAYA });
    await app.type(ASK_MAYA, QUESTION);
    await app.submit("ask-field");
    await app.show(null);
    await app.show({ participantId: MAYA });
    expect(app.text()).toContain("Your question is on its way.");
    await app.submit("ask-field");
    late.end(503);
    await settle();
    expect(app.text()).toContain("The result is unknown.");
    expect(server.count("POST /knowledge")).toBe(1);
    expect(listShown()).toEqual([]);
  });

  test("[control:people-text-not-saved] a save that failed after the person left says so", async () => {
    const late = waitForAnswer();
    startServer([alice], ({ name }) =>
      name === "PATCH /participants/me" ? late.promise : null,
    );
    const { listShown } = spyOnToasts();
    const app = await openApp({ participantId: ALICE });
    await app.press(EDIT);
    await app.type("description", "I know the rent.");
    await app.submit("profile-form");
    await app.show(null);
    late.end(503);
    await settle();
    expect(listShown()[0]?.[0]).toBe(
      "The result is unknown. Open it, and try again. (Your profile)",
    );
    await app.show({ participantId: ALICE });
    expect(app.get("description").value).toBe("I know the rent.");
  });
});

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

describe("who can read a question", () => {
  test("[control:people-new-person] the row of the list knows a new person before the pane reads the profile again", async () => {
    startServer([claude]);
    const app = await openApp({
      participantId: CLAUDE,
      ai: row({ ownerParticipantId: OSCAR, personName: "Oscar Lind" }),
    });
    expect(app.text()).not.toContain("Your AI");
    expect(app.text()).toContain("Claude, Oscar Lind");
    expect(app.text()).toContain("Claude and Oscar Lind can read this.");
  });

  test("[control:people-new-person-question] a question to an own AI stops when the AI got a new person, and the next press sends it", async () => {
    const server = startServer([claude]);
    const app = await openApp({ participantId: CLAUDE, ai: row() });
    await app.type(ASK_CLAUDE, QUESTION);
    server.store({ ...claude, ownerParticipantId: OSCAR });
    await app.submit("ask-field");
    expect(server.count("POST /direct-messages")).toBe(0);
    expect(app.get(ASK_CLAUDE).value).toBe(QUESTION);
    expect(app.text()).toContain(
      "Claude belongs to Oscar Lind now, who can read this too. Nech did not send it.",
    );
    expect(app.text()).toContain("Claude and Oscar Lind can read this.");
    await app.submit("ask-field");
    expect(server.count("POST /direct-messages")).toBe(1);
  });

  test("[control:people-new-person-lost-answer] after a lost answer, a second send stops too, and the result stays unknown", async () => {
    const server = startServer([claude], ({ name }) =>
      name === "POST /knowledge" ? "no answer" : null,
    );
    const app = await openApp({ participantId: CLAUDE });
    await app.type(ASK_CLAUDE, QUESTION);
    await app.submit("ask-field");
    server.store({ ...claude, ownerParticipantId: null });
    await app.press("Send again");
    expect(server.count("POST /knowledge")).toBe(1);
    expect(app.text()).toContain("The result is unknown.");
    expect(app.text()).toContain(
      "Claude is not your AI any more. Nech did not send it again.",
    );
  });

  test("[control:people-question-gone] a question that the person discards after a lost answer can come back with its key, and never over a newer one", async () => {
    const server = startServer([maya], ({ name }) =>
      name === "POST /knowledge" ? "no answer" : null,
    );
    const app = await openApp({ participantId: MAYA });
    await app.type(ASK_MAYA, QUESTION);
    await app.submit("ask-field");
    await app.press("Discard");
    expect(app.get(ASK_MAYA).value).toBe("");
    expect(app.text()).toContain(
      "Your text is gone. Nech does not know if the question arrived. The page Knowledge shows each question that did.",
    );
    await app.type(ASK_MAYA, "Which van is free?");
    await app.press("Bring back");
    expect(app.get(ASK_MAYA).value).toBe("Which van is free?");
    expect(app.text()).toContain(
      "You have a newer text here. Nech did not replace it.",
    );
    await app.type(ASK_MAYA, "");
    await app.press("Bring back");
    expect(app.get(ASK_MAYA).value).toBe(QUESTION);
    await app.press("Send again");
    const keys = server.calls.flatMap(({ name, body }) =>
      name === "POST /knowledge" && isRecord(body) ? [body.idempotencyKey] : [],
    );
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  test("[control:people-new-person-not-read] nothing goes to an own AI when Nech cannot read whose AI it is", async () => {
    let isDown = false;
    const server = startServer([claude], ({ name }) =>
      isDown && name.startsWith("GET /participants/") ? "no answer" : null,
    );
    const app = await openApp({ participantId: CLAUDE });
    await app.type(ASK_CLAUDE, QUESTION);
    isDown = true;
    await app.submit("ask-field");
    expect(server.count("POST /direct-messages")).toBe(0);
    expect(app.text()).toContain("Nech did not send your question.");
  });

  test("[control:people-new-person-each-minute] the pane reads the profile again each minute", async () => {
    const minutes: (() => void)[] = [];
    const timer = spyOn(globalThis, "setInterval");
    const server = startServer([claude]);
    const app = await openApp({ participantId: CLAUDE });
    for (const [run, ms] of timer.mock.calls)
      if (ms === 60_000 && typeof run === "function") minutes.push(() => run());
    timer.mockRestore();
    server.store({ ...claude, ownerParticipantId: OSCAR });
    await act(async () => {
      for (const run of minutes) run();
    });
    await settle();
    expect(app.text()).toContain("Claude and Oscar Lind can read this.");
  });
});

describe("the form of a profile", () => {
  const openForm = async (
    answer: Parameters<typeof startServer>[1],
    text = "I know the rent.",
  ) => {
    const server = startServer([alice], answer);
    const app = await openApp({ participantId: ALICE });
    await app.press(EDIT);
    if (text !== "") await app.type("description", text);
    return { server, app };
  };
  const loseSave = ({ name }: Call) =>
    name === "PATCH /participants/me" ? "no answer" : null;

  test("[control:people-discard-unknown] after a lost answer, Discard looks if the server has the text", async () => {
    const { server, app } = await openForm(loseSave);
    await app.submit("profile-form");
    expect(app.text()).toContain("The result is unknown.");
    server.store({
      ...alice,
      description: "I know the rent.",
      profileRevision: 4,
    });
    await app.press("Discard");
    expect(app.text()).toContain(
      "Nech saved your changes already, so it could not discard them.",
    );
    expect(app.text()).not.toContain("Your changes are gone.");
    expect(app.find("description")).toBeUndefined();
    expect(app.text()).toContain("I know the rent.");
  });

  test("[control:people-discard-unknown-topics] topics and a text that the server stores in its own form are never called gone or changed by somebody", async () => {
    const { server, app } = await openForm(loseSave, "I know\u200b the rent. ");
    await app.type("Topics", "Customer success");
    await app.submit("profile-form");
    expect(app.text()).toContain("The result is unknown.");
    server.store({
      ...alice,
      description: "I know the rent.",
      knowledgeDomains: ["customer-success", "offers"],
      profileRevision: 4,
    });
    await app.press("Discard");
    expect(app.text()).toContain(
      "Nech saved your changes already, so it could not discard them.",
    );
    expect(app.text()).not.toContain("Your changes are gone.");
    expect(app.find("description")).toBeUndefined();
  });

  test("[control:people-save-again-saved] a second save of topics that the server has already is saved, and nobody else changed them", async () => {
    let isDown = true;
    const { server, app } = await openForm(({ name }) => {
      if (name !== "PATCH /participants/me") return null;
      return isDown ? "no answer" : new Response("{}", { status: 409 });
    }, "");
    await app.type("Topics", "customer success");
    await app.submit("profile-form");
    server.store({
      ...alice,
      knowledgeDomains: ["customer-success", "offers"],
      profileRevision: 4,
    });
    isDown = false;
    await app.press("Save again");
    expect(app.text()).toContain("Your profile is saved.");
    expect(app.text()).not.toContain("Somebody changed this profile.");
  });

  test("[control:people-discard-unknown-gone] a text that the server does not have is gone, and it can come back", async () => {
    const { app } = await openForm(loseSave);
    await app.submit("profile-form");
    await app.press("Discard");
    expect(app.text()).toContain("Your changes are gone.");
    await app.press("Bring back");
    expect(app.get("description").value).toBe("I know the rent.");
  });

  test("[control:people-discard-unknown-not-read] when Nech cannot look, it says that it does not know, and the text stays", async () => {
    let isDown = false;
    const { app } = await openForm((call) =>
      isDown ? "no answer" : loseSave(call),
    );
    await app.submit("profile-form");
    isDown = true;
    await app.press("Discard");
    expect(app.text()).toContain(
      "Nech does not know if your changes are saved.",
    );
    expect(app.text()).not.toContain("Your changes are gone.");
    expect(app.get("description").value).toBe("I know the rent.");
  });

  test("[control:people-bring-back] Bring back never replaces a newer text", async () => {
    const { app } = await openForm(() => null, "The first text");
    await app.press("Discard");
    await app.press(EDIT);
    await app.type("description", "A second and longer text");
    await app.press("Bring back");
    expect(app.get("description").value).toBe("A second and longer text");
    expect(app.text()).toContain("You have a newer text here.");
    await app.type("description", alice.description ?? "");
    await app.press("Bring back");
    expect(app.get("description").value).toBe("The first text");
  });

  const saveAll = ({ name, body }: Call) => {
    if (name !== "PATCH /participants/me") return null;
    const { expectedRevision, ...changes } = isRecord(body) ? body : {};
    return Response.json({
      participant: {
        ...alice,
        ...changes,
        profileRevision: Number(expectedRevision) + 1,
      },
    });
  };
  const savedTopics = ({ calls }: { readonly calls: readonly Call[] }) =>
    calls
      .filter(({ name }) => name.startsWith("PATCH"))
      .map(({ body }) => (isRecord(body) ? body.knowledgeDomains : body));

  test("[control:people-topic-typed] a topic that did not end with Enter is in the save, also with two words", async () => {
    const { server, app } = await openForm(saveAll, "");
    await app.type("Topics", "Customer success");
    await app.submit("profile-form");
    expect(savedTopics(server)).toEqual([["customer-success", "offers"]]);
    expect(app.text()).toContain("Your profile is saved.");
  });

  test("[control:people-topic-typed-enter] Enter makes a topic and does not send the form", async () => {
    const { server, app } = await openForm(saveAll, "");
    await app.type("Topics", "late parcels");
    await app.key("Topics", "Enter");
    expect(app.find("Remove late parcels")).toBeDefined();
    expect(app.get("Topics").value).toBe("");
    expect(savedTopics(server)).toEqual([]);
  });

  test("[control:people-topic-words] words become topics, and what cannot be one stays with its reason", () => {
    expect(
      addTypedTags(
        { tags: ["offers"], typed: " Late Parcels, offers, Zürich " },
        32,
      ),
    ).toEqual({
      tags: ["offers", "late-parcels", "zurich"],
      rest: "",
      problem: null,
    });
    const long = "a".repeat(65);
    expect(
      addTypedTags(
        { tags: [], typed: `${long.slice(1)}, ${long}, 請求書` },
        32,
      ),
    ).toEqual({
      tags: [long.slice(1)],
      rest: `${long}, 請求書`,
      problem: `Nech cannot save ${long}, 請求書. Use only the letters a to z, digits and hyphens, and 64 characters at most.`,
    });
    const many = Array.from({ length: 31 }, (_, place) => `topic-${place}`);
    expect(addTypedTags({ tags: many, typed: "one, two" }, 32)).toEqual({
      tags: [...many, "one"],
      rest: "two",
      problem: "Nech keeps 32 here at most. Remove one before you add two.",
    });
  });

  test("[control:people-topic-typed-other-row] a typed topic stays when the person opens a different row", async () => {
    const { app } = await openForm(saveAll, "");
    await app.type("Topics", "pricing");
    await app.show({ participantId: MAYA });
    await app.show({ participantId: ALICE });
    expect(app.get("Topics").value).toBe("pricing");
  });

  test("[control:people-topic-typed-impossible] a word that is no topic stays in the field and says what is possible", async () => {
    const { server, app } = await openForm(saveAll, "");
    await app.type("Topics", "pricing, c++");
    await app.leaveField("Topics");
    expect(app.get("Remove pricing")).toBeDefined();
    expect(app.get("Topics").value).toBe("c++");
    const rule =
      "Nech cannot save c++. Use only the letters a to z, digits and hyphens, and 64 characters at most.";
    expect(app.text()).toContain(rule);
    expect(app.text().split(rule)).toHaveLength(2);
    await app.submit("profile-form");
    expect(app.text().split(rule)).toHaveLength(2);
    expect(app.text()).toContain("Change the word in Topics first.");
    expect(savedTopics(server)).toEqual([]);
  });
});
