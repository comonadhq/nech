import { afterEach, beforeEach } from "bun:test";
import { environmentManager } from "@tanstack/react-query";
import * as React from "react";
import { act } from "./watched-step";

export interface DomEvent {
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

export const makeEvent = (type: string, key?: string): DomEvent => {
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

export class DomNode {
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
  readonly clientWidth = 1_200;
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
  readonly scrollHeight = 0;
  get parentElement(): DomNode | null {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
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
  readonly takeRecords = () => [];
  observe() {}
  unobserve() {}
  disconnect() {}
}
class OtherElement {}
const OTHER_ELEMENTS = Object.fromEntries(
  "SVG HTMLIFrame HTMLButton HTMLFieldSet HTMLSelect HTMLForm HTMLLabel HTMLMeter HTMLOutput HTMLProgress"
    .split(" ")
    .map((name) => [`${name}Element`, OtherElement]),
);

export const listNodes = (root: DomNode): readonly DomNode[] => [
  root,
  ...root.childNodes.flatMap(listNodes),
];

export function startSmallDom() {
  const realFetch = globalThis.fetch;
  const replaced = new Map<string, PropertyDescriptor | undefined>();
  let dom = makeDocument();
  let leavePage = async () => {};

  beforeEach(() => {
    dom = makeDocument();
    const page = {
      document: dom,
      history: { pushState: () => {}, replaceState: () => {}, back: () => {} },
      location: {
        origin: "http://nech.test",
        href: "http://nech.test/",
        pathname: "/",
        search: "",
        assign: () => {},
      },
      navigator: { userAgent: "test" },
      Element: DomNode,
      HTMLElement: DomNode,
      Node: DomNode,
      HTMLInputElement: DomNode,
      HTMLTextAreaElement: DomNode,
      ...OTHER_ELEMENTS,
      MutationObserver: NoObserver,
      MouseEvent: class extends Event {},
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

  return async (first: React.ReactElement, isReading: () => boolean) => {
    const { createRoot } = await import("react-dom/client");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    leavePage = () => act(async () => root.unmount());
    const settle = () =>
      act(async () => {
        for (let turn = 0; turn < 200 && isReading(); turn += 1)
          await Bun.sleep(5);
        await Bun.sleep(15);
      });
    const show = async (next: React.ReactElement) => {
      await act(async () => root.render(next));
      await settle();
    };
    const findAll = (name: string) => {
      const nodes = listNodes(dom.body);
      const labelled = nodes
        .filter(
          ({ tagName, textContent }) =>
            tagName === "LABEL" && textContent === name,
        )
        .map((label) => label.getAttribute("for"));
      return nodes.filter(
        (node) =>
          ["BUTTON", "INPUT", "TEXTAREA"].includes(node.tagName) &&
          (labelled.includes(node.getAttribute("id") ?? "") ||
            [
              node.getAttribute("aria-label") ?? node.textContent,
              node.getAttribute("name"),
            ].includes(name)),
      );
    };
    const findPlaces = (testId: string) =>
      listNodes(dom.body).filter(
        (node) => node.getAttribute("data-testid") === testId,
      );
    const get = (name: string) => {
      const node = findAll(name).at(-1);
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
    return {
      show,
      settle,
      get,
      has: (name: string) => findAll(name).length > 0,
      isOff: (name: string) => get(name).hasAttribute("disabled"),
      text: () => dom.body.textContent,
      textOf: (testId: string) =>
        findPlaces(testId)
          .map(({ textContent }) => textContent)
          .join(" "),
      press: (name: string) => send(get(name), makeEvent("click")),
      submit: async (testId: string) => {
        const [form] = findPlaces(testId);
        if (form === undefined) throw new Error(`No form ${testId}`);
        await send(form, makeEvent("submit"));
      },
      type: (name: string, text: string) => {
        const field = get(name);
        Reflect.set(DomNode.prototype, "value", text, field);
        return send(field, makeEvent("input"), makeEvent("change"));
      },
    };
  };
}
