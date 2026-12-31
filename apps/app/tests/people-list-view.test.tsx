import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type {
  ConnectionSummaryDto,
  ParticipantProfileDto,
  ReadWorkResponseDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { CompactButton, ListPage, ListRow, PageBar } from "@nech/ui";
import { environmentManager, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import * as React from "react";
import { ChatMemoryProvider } from "../src/components/chat-memory-provider";
import { DecisionStoresProvider } from "../src/components/home/decision-store";
import { useListFocus } from "../src/components/list-page/use-list-focus";
import { PeopleClient } from "../src/components/people/people-client";
import { WorkClient } from "../src/components/work/work-client";
import { createAppQueryClient } from "../src/components/providers";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import type { ContactRow } from "../src/lib/contacts-model";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";
import { act } from "./support/watched-step";

interface DomEvent {
  readonly type: string;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  readonly detail: number;
  readonly relatedTarget: DomNode | null;
  defaultPrevented: boolean;
  target: DomNode | null;
  preventDefault: () => void;
  stopPropagation: () => void;
  composedPath: () => readonly DomNode[];
}

const makeEvent = (
  type: string,
  relatedTarget: DomNode | null = null,
): DomEvent => {
  const event: DomEvent = {
    type,
    bubbles: true,
    cancelable: true,
    detail: 0,
    relatedTarget,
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

const PANE_REM = 26.25;
const window_ = { widthPx: 1200, remPx: 16 };

const listUp = (node: DomNode): readonly DomNode[] => [
  node,
  ...(node.parentNode === null ? [] : listUp(node.parentNode)),
];
const listNodes = (root: DomNode): readonly DomNode[] => [
  root,
  ...root.childNodes.flatMap(listNodes),
];

const ATTRIBUTE = /\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]/gu;
const TAG = /^[\w-]+/u;

function fitsPart(node: DomNode, part: string): boolean {
  const tag = TAG.exec(part)?.[0];
  if (part.replace(TAG, "").replace(ATTRIBUTE, "") !== "") return false;
  return (
    node.nodeType === 1 &&
    (tag === undefined || tag.toUpperCase() === node.tagName) &&
    [...part.matchAll(ATTRIBUTE)].every(([, name = "", value]) =>
      value === undefined
        ? node.hasAttribute(name)
        : node.getAttribute(name) === value,
    )
  );
}

function fits(node: DomNode, selector: string): boolean {
  return selector.split(",").some((one) => {
    const parts = one.trim().split(/\s+/u);
    const last = parts.pop() ?? "";
    if (!fitsPart(node, last)) return false;
    const above = listUp(node).slice(1);
    return parts.toReversed().every((part) => {
      const place = above.findIndex((up) => fitsPart(up, part));
      above.splice(0, place + 1);
      return place !== -1;
    });
  });
}

const WIDTH_RULE =
  /^((?:@(?:min|max)-\[[\d.]+rem\]\/(?:list|page):)+)?(?:\[&_:is\((.+)\)\]:)?(hidden|block|flex|grid|inline-flex|inline|contents|invisible|visible)$/u;

function isWidthOf(conditions: string, page: number, list: number): boolean {
  return [
    ...conditions.matchAll(/@(min|max)-\[([\d.]+)rem\]\/(list|page):/gu),
  ].every(([, side, rem, box]) => {
    const width = box === "page" ? page : list;
    return side === "min" ? width >= Number(rem) : width < Number(rem);
  });
}

function isSeen(node: DomNode): boolean {
  const path = listUp(node).filter(({ nodeType }) => nodeType === 1);
  const hasPane = path.some(
    (one) =>
      one.getAttribute("data-slot") === "list-page" &&
      one.firstChild?.childNodes.some((part) =>
        fits(part, "[data-slot=list-pane]"),
      ),
  );
  const page = window_.widthPx / window_.remPx;
  const list = hasPane && page >= 60 ? page - PANE_REM : page;
  return path.every((one, place) => {
    if (one.hasAttribute("hidden")) return false;
    const looks = { display: "block", visibility: "visible" };
    for (const token of one.className.split(/\s+/u)) {
      if (token === "sr-only") return false;
      const [, conditions = "", below, look = ""] =
        WIDTH_RULE.exec(token) ?? [];
      if (look === "" || !isWidthOf(conditions, page, list)) continue;
      if (below !== undefined) {
        if (path.slice(0, place).some((child) => fits(child, below)))
          return false;
      } else if (look === "visible" || look === "invisible")
        looks.visibility = look;
      else if (conditions !== "" || looks.display === "block")
        looks.display = look;
    }
    return looks.display !== "hidden" && looks.visibility === "visible";
  });
}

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
    getPropertyPriority: () => "",
  };
  readonly oninput = null;
  readonly visibilityState = "visible";
  parentNode: DomNode | null = null;
  activeElement: DomNode | null = null;
  defaultView: unknown = null;
  nodeValue = "";
  scrollLeft = 0;
  scrollTop = 0;
  #value = "";
  #isChecked = false;
  #listeners: readonly {
    readonly type: string;
    readonly run: (event: DomEvent) => void;
    readonly isCapture: boolean;
  }[] = [];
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
  get checked() {
    return this.#isChecked;
  }
  set checked(next: boolean) {
    this.#isChecked = next;
  }
  get className() {
    return this.getAttribute("class") ?? "";
  }
  get type() {
    return this.getAttribute("type") ?? "text";
  }
  set type(next: string) {
    this.setAttribute("type", next);
  }
  get tabIndex() {
    return Number(this.getAttribute("tabindex") ?? 0);
  }
  get dataset() {
    return { listRow: this.getAttribute("data-list-row") ?? undefined };
  }
  get isConnected() {
    return listUp(this).at(-1)?.nodeType === 9;
  }
  get isContentEditable() {
    return false;
  }
  get disabled() {
    return this.hasAttribute("disabled");
  }
  get clientWidth() {
    return Math.round(window_.widthPx);
  }
  get offsetParent() {
    return this.checkVisibility() ? this.parentNode : null;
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
  get parentElement() {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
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
    if (this.nodeType === 3) {
      this.nodeValue = next;
      return;
    }
    for (const child of this.childNodes.toReversed()) this.removeChild(child);
    if (next === "") return;
    const text = new DomNode(3, "#text", this.document);
    text.nodeValue = next;
    this.appendChild(text);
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
    if (this.document !== null && child.contains(this.document.activeElement))
      this.document.activeElement = dom.body;
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
    return child;
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name.toLowerCase(), String(value));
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
    run: (event: DomEvent) => void,
    options?: boolean | { readonly capture?: boolean },
  ) {
    const isCapture =
      typeof options === "boolean" ? options : options?.capture === true;
    this.#listeners = [...this.#listeners, { type, run, isCapture }];
  }
  removeEventListener(type: string, run: (event: DomEvent) => void) {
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
    const page = this.document;
    const takesFocus =
      ["A", "BUTTON", "INPUT", "TEXTAREA"].includes(this.tagName) ||
      this.hasAttribute("tabindex");
    const before = page?.activeElement ?? null;
    if (page === null || before === this) return;
    if (!takesFocus || !this.isConnected || !this.checkVisibility()) return;
    page.activeElement = this;
    before?.dispatchEvent(makeEvent("focusout", this));
    this.dispatchEvent(makeEvent("focusin", before));
  }
  blur() {}
  scrollIntoView() {}
  scrollTo() {}
  checkVisibility() {
    return isSeen(this);
  }
  matches(selector: string) {
    return fits(this, selector);
  }
  closest(selector: string) {
    return listUp(this).find((node) => fits(node, selector)) ?? null;
  }
  querySelector(selector: string) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  querySelectorAll(selector: string) {
    return listNodes(this)
      .slice(1)
      .filter((node) => fits(node, selector));
  }
  getRootNode() {
    return this.document;
  }
  compareDocumentPosition() {
    return 0;
  }
  getAnimations() {
    return [];
  }
  getClientRects() {
    return [this.getBoundingClientRect()];
  }
  getBoundingClientRect() {
    const width = window_.widthPx;
    return { top: 0, left: 0, right: width, bottom: 0, width, height: 0 };
  }
}

const makeDocument = () => {
  const root = new DomNode(9, "#document", null);
  const documentElement = new DomNode(1, "html", root);
  const body = new DomNode(1, "body", root);
  root.appendChild(documentElement);
  documentElement.appendChild(body);
  root.activeElement = body;
  const makeText = (nodeType: number, name: string) => (text: string) => {
    const node = new DomNode(nodeType, name, root);
    node.nodeValue = text;
    return node;
  };
  return Object.assign(root, {
    documentElement,
    body,
    hasFocus: () => true,
    elementFromPoint: () => null,
    createElement: (name: string) => new DomNode(1, name, root),
    createElementNS: (_: string, name: string) => new DomNode(1, name, root),
    createTextNode: makeText(3, "#text"),
    createComment: makeText(8, "#comment"),
    getElementById: (id: string) =>
      listNodes(root).find((node) => node.getAttribute("id") === id) ?? null,
  });
};

class OtherElement {}
class NoObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
const measuring = new Set<() => void>();
class SizeObserver {
  constructor(readonly measure: () => void) {}
  observe() {
    measuring.add(this.measure);
  }
  unobserve() {}
  disconnect() {
    measuring.delete(this.measure);
  }
}

const realFetch = globalThis.fetch;
const replaced = new Map<string, PropertyDescriptor | undefined>();
let dom = makeDocument();
let leavePage = async () => {};

beforeEach(() => {
  dom = makeDocument();
  Object.assign(window_, { widthPx: 1200, remPx: 16 });
  const location = {
    origin: "http://nech.test",
    href: "http://nech.test/w/northwind/agents",
    pathname: "/w/northwind/agents",
    assign: () => {},
  };
  const goTo = (_: unknown, __: string, href: string) => {
    location.href = new URL(href, location.href).href;
  };
  const page = {
    document: dom,
    location,
    history: { state: null, pushState: goTo, replaceState: goTo, back() {} },
    navigator: { userAgent: "test" },
    CSS: { escape: (text: string) => text },
    Element: DomNode,
    HTMLElement: DomNode,
    Node: DomNode,
    HTMLButtonElement: DomNode,
    HTMLInputElement: DomNode,
    HTMLTextAreaElement: DomNode,
    SVGElement: OtherElement,
    HTMLIFrameElement: OtherElement,
    HTMLSelectElement: OtherElement,
    HTMLFormElement: OtherElement,
    HTMLFieldSetElement: OtherElement,
    HTMLSlotElement: OtherElement,
    HTMLDetailsElement: OtherElement,
    HTMLAnchorElement: OtherElement,
    HTMLOptionElement: OtherElement,
    ShadowRoot: OtherElement,
    HTMLDialogElement: OtherElement,
    HTMLLabelElement: OtherElement,
    HTMLMeterElement: OtherElement,
    HTMLOutputElement: OtherElement,
    HTMLProgressElement: OtherElement,
    MutationObserver: NoObserver,
    IntersectionObserver: NoObserver,
    ResizeObserver: SizeObserver,
    requestAnimationFrame: (run: () => void) => {
      run();
      return 0;
    },
    cancelAnimationFrame: () => {},
    getComputedStyle: () => ({
      fontSize: `${window_.remPx}px`,
      getPropertyValue: () => "",
    }),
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
  leavePage = async () => {};
  await Bun.sleep(5);
  measuring.clear();
  globalThis.fetch = realFetch;
  environmentManager.setIsServer(() => true);
  for (const [name, before] of replaced)
    if (before === undefined) Reflect.deleteProperty(globalThis, name);
    else Object.defineProperty(globalThis, name, before);
  replaced.clear();
});

const id = (part: number) =>
  `51000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const [ALICE, MAYA, CLAUDE, NEW_AI] = [id(1), id(2), id(3), id(4)];
const [HARBOUR, OLD, OLDER] = [id(5), id(6), id(7)];
const [WORKSPACE, OFFERS] = [id(90), id(20)];

const participant = (
  participantId: string,
  displayName: string,
  kind: WorkspaceShellParticipantDto["kind"],
  directory: Partial<NonNullable<WorkspaceShellParticipantDto["directory"]>>,
): WorkspaceShellParticipantDto => ({
  participantId,
  displayName,
  handle: displayName.toLowerCase().replaceAll(" ", "-"),
  kind,
  role: "member",
  primaryProvider: null,
  directory: {
    ownerParticipantId: null,
    ownerDisplayName: null,
    description: null,
    capabilities: [],
    knowledgeDomains: [],
    providers: [],
    lastMessageAt: null,
    openRequestCount: 0,
    guest: null,
    ...directory,
  },
});
const ofAlice = { ownerParticipantId: ALICE, ownerDisplayName: "Alice Morgan" };
const PEOPLE = [
  participant(ALICE, "Alice Morgan", "human", {}),
  participant(MAYA, "Maya Ortiz", "human", { knowledgeDomains: ["offers"] }),
  participant(CLAUDE, "Claude", "agent", {
    ...ofAlice,
    knowledgeDomains: ["invoices"],
    lastMessageAt: "2026-12-26T08:00:00.000Z",
  }),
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
  channels: [
    {
      groupPath: null,
      conversationId: OFFERS,
      kind: "public_channel",
      slug: "offers",
      name: "Offers",
      purpose: "",
      instructionVersion: 0,
      archivedAt: null,
      viewerRole: "owner",
      lastSequence: "0",
      lastReadSequence: "0",
      unreadCount: 0,
      unreadMentionCount: 0,
    },
  ],
  discoverableChannels: [],
  directMessages: [],
  participants: [],
  activeChannel: null,
  activeConversation: null,
  messages: [],
  nextBeforeSequence: null,
  memberships: [],
};

const contact = (
  participantId: string,
  displayName: string,
  status: ContactRow["status"],
) => ({
  id: participantId,
  participantId,
  displayName,
  handle: displayName.toLowerCase().replaceAll(" ", "-"),
  conversationId: OFFERS,
  createdAt: "2026-12-20T09:00:00.000Z",
  domain: null,
  domainStatus: "unverified",
  historyMode: "none",
  pinnedThreadRootId: null,
  hardExpiresAt: null,
  scopes: ["messages:read"],
  status,
});

const claudeAccess: ConnectionSummaryDto = {
  activeInboundSecretCount: 0,
  activeOutboundSecretCount: 0,
  connectionId: id(30),
  createdAt: "2026-12-20T09:00:00.000Z",
  destinationUrl: null,
  ownerParticipantId: ALICE,
  participantDisplayName: "Claude",
  participantId: CLAUDE,
  participantKind: "agent",
  provider: "claude",
  revokeReason: "agent_owner_changed",
  revokedAt: null,
  status: "active",
  transport: "mcp",
  updatedAt: "2026-12-20T09:00:00.000Z",
  workspaceId: WORKSPACE,
};

const maya: ParticipantProfileDto = {
  participantId: MAYA,
  handle: "maya-ortiz",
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
const NO_WORK: ReadWorkResponseDto = {
  observedAt: "2026-12-26T09:00:00.000Z",
  groups: [],
  numbers: { waiting: 0, inHands: 0, openToClaim: 0, fits: 0 },
  stateCounts: {
    needs_you: 0,
    in_progress: 0,
    silent: 0,
    waits_for_others: 0,
    not_started: 0,
    finished: 0,
    closed: 0,
    declined: 0,
    failed: 0,
    cancelled: 0,
    expired: 0,
  },
  openCounts: null,
  hasMoreOpenItems: false,
};

const ANSWERS: Readonly<Record<string, () => unknown>> = {
  shell: () => ({ ...VIEW, participants: PEOPLE }),
  contacts: () => ({
    contacts: [
      contact(HARBOUR, "Harbour Bot", "pending_approval"),
      contact(OLD, "Old Bot", "revoked"),
      contact(OLDER, "Older Bot", "blocked"),
    ],
  }),
  invitations: () => ({ invitations: [] }),
  connections: () => ({ connections: [claudeAccess] }),
  deliveries: () => ({ items: [], hasMore: false, nextBeforeDeliveryId: null }),
  work: () => NO_WORK,
  [`participants/${MAYA}`]: () => ({ participant: maya }),
};
type Answer = Response | Promise<Response> | null;

function startServer(answer: (path: string) => Answer = () => null) {
  const serve = async (input: string | URL | Request) => {
    const { pathname } = new URL(
      input instanceof Request ? input.url : input,
      "http://nech.test",
    );
    const path = pathname.replace("/api/workspaces/northwind/", "");
    await Bun.sleep(2);
    const own = answer(path);
    if (own !== null) return own;
    const known = ANSWERS[path];
    return known === undefined
      ? new Response("{}", { status: 500 })
      : Response.json(known());
  };
  globalThis.fetch = Object.assign(serve, { preconnect: realFetch.preconnect });
}

const ROUTER = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  push: () => {},
  replace: () => {},
  prefetch: () => {},
  bfcacheId: "test",
};
const CHROME = {
  workspaceSlug: "northwind",
  status: "unavailable",
  outcome: { kind: "not_found" },
} as const;
const AI_SETUP_LINKS = {
  guideUrl: "https://nech.test/guide",
  mcpUrl: "https://nech.test/mcp",
  docsUrl: "https://nech.test/docs",
};

async function openPage(children: React.ReactNode, search = "") {
  const { createRoot } = await import("react-dom/client");
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const client = createAppQueryClient();
  const settle = () =>
    act(async () => {
      await Bun.sleep(5);
      for (let turn = 0; turn < 200 && client.isFetching() > 0; turn += 1)
        await Bun.sleep(5);
      await Bun.sleep(5);
    });
  const rest = () => act(() => Bun.sleep(25));
  leavePage = () => act(async () => root.unmount());
  await act(async () =>
    root.render(
      <AppRouterContext.Provider value={ROUTER}>
        <NuqsTestingAdapter hasMemory searchParams={search}>
          <QueryClientProvider client={client}>
            <ChatMemoryProvider>
              <DecisionStoresProvider>
                <WorkspaceChromeProvider value={CHROME}>
                  {children}
                </WorkspaceChromeProvider>
              </DecisionStoresProvider>
            </ChatMemoryProvider>
          </QueryClientProvider>
        </NuqsTestingAdapter>
      </AppRouterContext.Provider>,
    ),
  );
  await settle();
  const seen = () => listNodes(dom.body).filter((node) => node.nodeType === 1);
  const find = (name: string) =>
    seen().find(
      (node) =>
        ["A", "BUTTON", "INPUT"].includes(node.tagName) &&
        (node.getAttribute("aria-label") ?? node.textContent).trim() === name &&
        isSeen(node),
    );
  const get = (name: string) => {
    const node = find(name);
    if (node === undefined)
      throw new Error(`No control "${name}" in: ${dom.body.textContent}`);
    return node;
  };
  return {
    has: (name: string) => find(name) !== undefined,
    get,
    focused: () => {
      const focused = dom.activeElement;
      const name = focused?.getAttribute("aria-label") ?? focused?.textContent;
      return focused === dom.body || focused === null
        ? "nothing"
        : `${focused.tagName} ${name}`;
    },
    rest,
    settle,
    press: async (name: string, { rests = false } = {}) => {
      const node = get(name);
      await act(async () => {
        node.focus();
      });
      await act(async () => {
        node.dispatchEvent(makeEvent("click"));
        await Bun.sleep(1);
      });
      await (rests ? rest() : settle());
    },
    resize: (size: { readonly widthPx: number; readonly remPx?: number }) =>
      act(async () => {
        Object.assign(window_, size);
        for (const measure of measuring) measure();
      }),
  };
}

const openPeople = (search = "") =>
  openPage(<PeopleClient view={VIEW} aiSetupLinks={AI_SETUP_LINKS} />, search);

const nodesOf = (selector: string) => dom.body.querySelectorAll(selector);
const rowOf = (participantId: string) =>
  nodesOf(`[data-list-row="${participantId}"]`)[0]?.closest(
    "[data-slot=list-row]",
  ) ?? null;
const hasRow = (participantId: string) => rowOf(participantId) !== null;
const countSeen = (row: DomNode | null, text: string) =>
  row === null
    ? 0
    : listNodes(row).filter(
        (node) =>
          node.nodeType === 3 &&
          node.nodeValue === text &&
          node.parentNode !== null &&
          isSeen(node.parentNode),
      ).length;
const paneTitle = () =>
  nodesOf("[data-slot=list-pane] h2")[0]?.textContent ?? null;
const noticeText = () => nodesOf("[data-slot=notice-line] [role=status]")[0];

function hold() {
  const { promise, resolve } = Promise.withResolvers<Response>();
  return {
    promise,
    send: (body: unknown) => resolve(Response.json(body)),
    fail: () => resolve(new Response("{}", { status: 503 })),
  };
}

const STEPS = [32, 40, 46, 60, 40 + PANE_REM, 46 + PANE_REM, 60 + PANE_REM];
const WIDTHS = [
  ...STEPS.flatMap((step) => [step - 0.02, step]),
  ...Array.from({ length: 21 }, (_, place) => 20 + place * 5),
].toSorted((a, b) => a - b);

describe("the list of People and AI on the page", () => {
  test.each([
    ["no open item", ""],
    ["an open item", "?panel=links"],
  ])(
    "[control:people-note-each-width] with %s, what needs the person stands in its row one time at each width",
    async (_, search) => {
      startServer();
      const app = await openPeople(search);
      const wrong: string[] = [];
      for (const rem of WIDTHS) {
        if (search !== "" && rem < 40) continue;
        await app.resize({ widthPx: rem * 16 });
        const seen = [
          countSeen(rowOf(CLAUDE), "connect it again"),
          countSeen(rowOf(HARBOUR), "Decide"),
        ];
        if (seen.some((count) => count !== 1))
          wrong.push(`${rem}rem: ${seen.join(" and ")}`);
      }
      expect(wrong).toEqual([]);
    },
  );

  test.each([16, 20, 24])(
    "[control:people-large-text] with text of %d px, the page has its switch and its search at each width",
    async (remPx) => {
      startServer();
      const app = await openPeople();
      const wrong: string[] = [];
      for (const rem of WIDTHS) {
        const widthPx = rem * remPx;
        await app.resize({ widthPx, remPx });
        const seen = ["All", "Yours", "Guests", "Who knows about"].filter(
          (name) => !app.has(name),
        );
        if (seen.length > 0) wrong.push(`${widthPx}px has no ${seen.join()}`);
      }
      expect(wrong).toEqual([]);
    },
  );

  test("[control:people-large-text-invite] with large text, Invite stands in the menu when the bar has no place for it", async () => {
    startServer();
    const app = await openPeople();
    await app.resize({ widthPx: 640, remPx: 24 });
    expect(app.has("Invite")).toBe(false);
    await app.press("More");
    expect(nodesOf("[role=menuitem]")[0]?.textContent).toBe("Invite");
  });

  test("[control:people-hide-stopped] Hide closes the guests with no access also with a filter", async () => {
    startServer();
    const app = await openPeople("?show=guests");
    expect(hasRow(OLD)).toBe(true);
    await app.press("Guests with no access 2 Hide");
    expect(hasRow(OLD)).toBe(false);
    await app.press("Guests with no access 2 Show");
    expect(hasRow(OLD)).toBe(true);
  });

  test("[control:people-hide-keeps-open-row] Hide leaves the row of the open guest in the list", async () => {
    startServer();
    const app = await openPeople(`?participantId=${OLD}`);
    expect(hasRow(OLDER)).toBe(true);
    await app.press("Guests with no access 2 Hide");
    expect(hasRow(OLDER)).toBe(false);
    expect(rowOf(OLD)?.getAttribute("data-current")).toBe("true");
    expect(paneTitle()).toBe("Old Bot");
  });

  test("[control:people-try-again-focus] Try again keeps the focus on the page, also when the second read fails", async () => {
    const secondRead = hold();
    let answer: () => Answer = () => new Response("{}", { status: 503 });
    startServer((path) => (path === "shell" ? answer() : null));
    const app = await openPeople();
    answer = () => secondRead.promise;
    await app.press("Try again", { rests: true });
    expect(app.has("Try again")).toBe(false);
    expect(app.focused()).toBe("H1 People and AI");
    secondRead.fail();
    await app.settle();
    expect(app.has("Try again")).toBe(true);
    expect(app.focused()).toBe("H1 People and AI");
    answer = () => null;
    await app.press("Try again");
    expect(app.focused()).toBe("H1 People and AI");
    expect(hasRow(CLAUDE)).toBe(true);
  });

  test("[control:people-no-need-focus] the filter that goes away with the last need gives the focus to the title", async () => {
    startServer((path) =>
      path === "contacts"
        ? Response.json({ contacts: [] })
        : path === "connections"
          ? Response.json({ connections: [] })
          : null,
    );
    const app = await openPeople("?only=needs_you");
    await app.press("0 need you");
    expect(app.has("0 need you")).toBe(false);
    expect(app.focused()).toBe("H1 People and AI");
  });
});

describe("a control of the page that goes away under the focus", () => {
  const failOnce = (failing: string) => {
    let isDown = true;
    startServer((path) => {
      if (path !== failing || !isDown) return null;
      isDown = false;
      return new Response("{}", { status: 503 });
    });
  };

  test.each([
    [
      "Remove the filter Needs you",
      "?only=needs_you",
      1200,
      "H1 People and AI",
    ],
    ["Clear filters", "?about=piano", 1200, "H1 People and AI"],
    ["Try again", "", 1200, "H1 People and AI"],
    ["Try again", `?participantId=${MAYA}`, 390, "H2 Maya Ortiz"],
  ])(
    "[control:people-leaving-control-focus] %s at %p gives the focus to what the person sees",
    async (name, search, widthPx, next) => {
      failOnce("connections");
      const app = await openPeople(search);
      await app.resize({ widthPx });
      await app.press(name);
      expect(app.has(name)).toBe(false);
      expect(app.focused()).toBe(next);
    },
  );
});

function OneRowPage() {
  const [isWaiting, setIsWaiting] = React.useState(true);
  const { listRef, summaryRef } = useListFocus({ openId: null, hasRows: true });
  return (
    <ListPage bar={<PageBar title="Home" titleRef={summaryRef} />}>
      <div ref={listRef}>
        <ListRow
          id="van"
          title="Which van?"
          link={<a href="#van" />}
          cells={
            isWaiting ? (
              <CompactButton onClick={() => setIsWaiting(false)}>
                Answer
              </CompactButton>
            ) : null
          }
        />
      </div>
    </ListPage>
  );
}

test("[control:list-row-button-focus] a button that leaves its row gives the focus to the row", async () => {
  const app = await openPage(<OneRowPage />);
  await app.press("Answer");
  expect(app.focused()).toBe("A Which van?");
});

describe("Work, with the same list", () => {
  test("[control:work-large-text] with large text, Work has its switch at each width", async () => {
    startServer();
    const app = await openPage(<WorkClient view={VIEW} />);
    const wrong: string[] = [];
    for (const rem of WIDTHS) {
      await app.resize({ widthPx: rem * 24, remPx: 24 });
      if (!app.has("Requests") || !app.has("Approvals"))
        wrong.push(`${rem}rem`);
    }
    expect(wrong).toEqual([]);
  });

  test("[control:work-try-again-focus] Try again on Work after a failed first read gives the focus to the title", async () => {
    const secondRead = hold();
    let answer: () => Answer = () => new Response("{}", { status: 503 });
    startServer((path) => (path === "work" ? answer() : null));
    const app = await openPage(<WorkClient view={VIEW} />);
    answer = () => secondRead.promise;
    await app.press("Try again", { rests: true });
    expect(app.has("Try again")).toBe(false);
    expect(app.focused()).toBe("H1 Work");
    secondRead.fail();
    await app.settle();
    expect(app.focused()).toBe("H1 Work");
  });
});

describe("the page after Add your AI", () => {
  const people = (names: readonly WorkspaceShellParticipantDto[]) => ({
    ...VIEW,
    participants: names,
  });
  async function closeSetup() {
    const [directory, guests] = [hold(), hold()];
    let isClosing = false;
    startServer((path) => {
      if (path === "connection-approvals")
        return Response.json({
          observedAt: new Date().toISOString(),
          approvals: [
            {
              clientIdUri: null,
              clientName: "ChatGPT",
              redirectUri: "https://chatgpt.test/callback",
              connectionId: id(31),
              participantId: NEW_AI,
              participantDisplayName: "ChatGPT",
              provider: "chatgpt",
              scopes: ["messages:read"],
              approvedAt: new Date(Date.now() + 60_000).toISOString(),
              signedInAt: null,
              codeExpiresAt: new Date(Date.now() + 120_000).toISOString(),
            },
          ],
        });
      if (!isClosing) return null;
      if (path === "shell") return directory.promise;
      return path === "contacts" ? guests.promise : null;
    });
    const app = await openPeople();
    await app.press("Add your AI");
    isClosing = true;
    await app.press("Close", { rests: true });
    expect(paneTitle()).toBeNull();
    return {
      app,
      readPeople: async () => {
        directory.send(
          people([...PEOPLE, participant(NEW_AI, "ChatGPT", "agent", ofAlice)]),
        );
        await app.rest();
      },
      readGuests: async () => {
        guests.send(ANSWERS.contacts?.());
        await app.rest();
      },
    };
  }

  test("[control:people-new-ai-soon] the new AI opens when the people are read, and does not wait for the guests", async () => {
    const { readPeople } = await closeSetup();
    await readPeople();
    expect(paneTitle()).toBe("ChatGPT");
  });

  test("[control:people-new-ai-typing] a person who writes in a field stays there, and the notice leads to the new AI", async () => {
    const { app, readPeople, readGuests } = await closeSetup();
    app.get("Who knows about").focus();
    await readPeople();
    await readGuests();
    expect(app.focused()).toBe("INPUT Who knows about");
    expect(paneTitle()).toBeNull();
    expect(noticeText()?.textContent).toBe("ChatGPT is in Nech now.");
    await app.press("Open", { rests: true });
    expect(paneTitle()).toBe("ChatGPT");
    expect(app.focused()).toBe("H2 ChatGPT");
  });

  test("[control:people-new-ai-other-item] an item that the person opened in the meantime stays open", async () => {
    const { app, readPeople, readGuests } = await closeSetup();
    await app.press("Maya Ortiz", { rests: true });
    await readPeople();
    await readGuests();
    expect(paneTitle()).toBe("Maya Ortiz");
    expect(noticeText()?.textContent).toBe(
      "ChatGPT is in Nech now. One row changed.",
    );
  });

  test("[control:people-new-ai-other-page] a person who went to a different page keeps its address", async () => {
    const { readPeople, readGuests } = await closeSetup();
    window.location.href = "http://nech.test/w/northwind";
    await leavePage();
    leavePage = async () => {};
    await readPeople();
    await readGuests();
    expect(window.location.href).toBe("http://nech.test/w/northwind");
  });
});
