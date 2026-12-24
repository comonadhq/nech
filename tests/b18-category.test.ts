import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  parseResourceUri,
  planResourceRead,
  resourcePlanKey,
  type ResourceRefResult,
  type ResourceUriText,
} from "@nech/domain";
import {
  classifyConnectRequest,
  connectHeadersFor,
  type ConnectRequestShape,
  type ConnectRoute,
} from "../apps/app/src/lib/connect-route";

const conversationId = "abcdef01-1234-5678-abcd-0123456789ab";
const root = "abcd0002-4321-8765-cdef-9876543210ab";
const base = "nech://conversations/" + conversationId;
const feed = base + "/messages";
const thread = base + "/threads/" + root;
const inboxQuery = "nech://inbox?unreadOnly=false&afterCursor=0";
const threadQuery = thread + "?afterSequence=8&limit=1";
const resources = [
  {
    uri: inboxQuery,
    key: "nech://inbox",
    plan: {
      door: "inbox.poll",
      uri: inboxQuery,
      input: { limit: 50, unreadOnly: false, afterCursor: "0" },
    },
  },
  {
    uri: feed.replace(conversationId, conversationId.toUpperCase()),
    key: feed,
    plan: {
      door: "messages.list",
      uri: feed,
      input: { limit: 50, conversationId },
    },
  },
  {
    uri: threadQuery,
    key: thread,
    plan: {
      door: "messages.listThread",
      uri: threadQuery,
      input: {
        limit: 1,
        afterSequence: "8",
        conversationId,
        threadRootMessageId: root,
      },
    },
  },
  {
    uri: feed + "?limit=101",
    key: "invalid:",
    plan: { door: "none", reason: "invalid_uri" },
  },
];

const token = "nech_inv_" + "a".repeat(43);
const pathname = "/connect/" + token;
const headers = {
  "Cache-Control": "no-store, private, max-age=0",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "frame-ancestors 'none'",
  Vary: "Accept",
};
const requests = [
  {
    input: { method: "GET", pathname, accept: null },
    route: { kind: "page", token },
    expected: headers,
  },
  {
    input: { method: "HEAD", pathname, accept: "text/html, application/json" },
    route: { kind: "manifest", token },
    expected: headers,
  },
  {
    input: { method: "GET", pathname: "/connect/_", accept: null },
    route: { kind: "passthrough" },
    expected: headers,
  },
  {
    input: { method: "GET", pathname: "/connect/bad", accept: null },
    route: { kind: "not_found", format: "page" },
    expected: headers,
  },
  {
    input: { method: "POST", pathname, accept: null },
    route: { kind: "method_not_allowed" },
    expected: { ...headers, Allow: "GET, HEAD" },
  },
] as const;

function identity<T>(value: T): T {
  return value;
}

function resourceKey(uri: ResourceUriText) {
  return resourcePlanKey(planResourceRead(parseResourceUri(uri)));
}

function requestHeaders(input: ConnectRequestShape) {
  return connectHeadersFor(classifyConnectRequest(input));
}

function withoutEffects(run: () => void) {
  const effects: string[] = [];
  const reject = (name: string): never => {
    effects.push(name);
    throw new Error(`Unexpected effect ${name}`);
  };
  const spies = [
    spyOn(Date, "now").mockImplementation(() => reject("clock")),
    spyOn(Math, "random").mockImplementation(() => reject("random")),
    spyOn(crypto, "randomUUID").mockImplementation(() => reject("uuid")),
    spyOn(fs, "readFileSync").mockImplementation(() => reject("read")),
    spyOn(fs, "writeFileSync").mockImplementation(() => reject("write")),
    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(() => reject("fetch"), {
        preconnect: globalThis.fetch.preconnect,
      }),
    ),
  ];
  try {
    run();
    expect(effects).toEqual([]);
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

function checkIdentity(side: "left" | "right") {
  function check<A, B>(arrow: (input: A) => B, input: A): B {
    const direct = arrow(input);
    const composed =
      side === "left" ? identity(arrow(input)) : arrow(identity(input));
    expect(composed).toEqual(direct);
    return direct;
  }

  for (const { uri, key, plan } of resources) {
    const result = check(parseResourceUri, uri);
    const read = check(planResourceRead, result);
    expect<unknown>(read).toEqual(plan);
    expect(check(resourcePlanKey, read)).toEqual(key);
    expect(check(resourceKey, uri)).toEqual(key);
  }
  for (const { input, route, expected } of requests) {
    const classified = check(classifyConnectRequest, input);
    expect(classified).toEqual(route);
    expect(check(connectHeadersFor, classified)).toEqual(expected);
    expect(check(requestHeaders, input)).toEqual(expected);
  }
}

test("[control:b18-category-id-left] left identity preserves all five arrows and both composites without effects", () => {
  withoutEffects(() => checkIdentity("left"));
});

test("[control:b18-category-id-right] right identity preserves all five arrows and both composites without effects", () => {
  withoutEffects(() => checkIdentity("right"));
});

test("[control:b18-category-assoc] regrouping preserves resource keys and Connect headers without effects", () => {
  const keyFromRef = (ref: ResourceRefResult) =>
    resourcePlanKey(planResourceRead(ref));
  const planFromUri = (uri: ResourceUriText) =>
    planResourceRead(parseResourceUri(uri));
  const headersFromRoute = (route: ConnectRoute) =>
    connectHeadersFor(identity(route));
  const routeFromRequest = (input: ConnectRequestShape) =>
    identity(classifyConnectRequest(input));

  withoutEffects(() => {
    for (const { uri, key } of resources) {
      const left = keyFromRef(parseResourceUri(uri));
      const right = resourcePlanKey(planFromUri(uri));
      expect(left).toEqual(right);
      expect(left).toEqual(key);
    }
    for (const { input, expected } of requests) {
      const left = headersFromRoute(classifyConnectRequest(input));
      const right = connectHeadersFor(routeFromRequest(input));
      expect(left).toEqual(right);
      expect(left).toEqual(expected);
    }
  });
});
