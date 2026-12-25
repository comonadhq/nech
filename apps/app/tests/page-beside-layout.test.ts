import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import * as auth from "../src/lib/supabase-server";
import { loadWorkspaceShell } from "../src/lib/workspace-shell";

const TEAM = "11111111-1111-4111-8111-111111111111";
const PERSON = "44444444-4444-4444-8444-444444444444";

const MEMBERSHIPS = [
  {
    workspaceId: TEAM,
    workspaceSlug: "team",
    workspaceName: "Team",
    participantId: PERSON,
    role: "owner",
  },
] as const;

const frameOf = (reader: "layout" | "page") => ({
  workspace: { id: TEAM, slug: "team", name: `Team for the ${reader}` },
  viewer: {
    participantId: PERSON,
    handle: "alice",
    displayName: "Alice",
    kind: "human",
    role: "owner",
    description: null,
    capabilities: [],
    knowledgeDomains: [],
    profileRevision: 0,
    canSend: true,
    canManageWorkspace: true,
    canCreateChannel: true,
    canCreateDm: true,
  },
  channels: [],
  discoverableChannels: [],
  directMessages: [],
  participants: [],
  activeChannel: null,
  activeConversation: null,
  messages: [],
  nextBeforeSequence: null,
});

type Call = "workspaces" | "layout" | "page" | "page again" | "agents" | "list";
type Refusal = "unauthenticated" | "not_found" | "unavailable";

let steps: string[] = [];
let statuses: Partial<Record<Call, number>> = {};
let silent: Call | undefined;
const spies: { mockRestore: () => void }[] = [];

function callOf(url: URL): Call {
  switch (url.pathname) {
    case "/v1/me/workspaces":
      return "workspaces";
    case "/v1/participants/agents":
      return "agents";
    case "/v1/oversight/conversations":
      return "list";
    case "/v1/workspace-shell":
      if (url.searchParams.get("messageLimit") === "1") return "layout";
      return url.searchParams.has("channelSlug") ? "page" : "page again";
    default:
      throw new Error(`unexpected call of the API: ${url.pathname}`);
  }
}

function bodyOf(call: Call): unknown {
  switch (call) {
    case "workspaces":
      return { workspaces: MEMBERSHIPS };
    case "agents":
      return { agents: [] };
    case "list":
      return { conversations: [], hasMore: false, nextCursor: null };
    case "layout":
    case "page":
    case "page again":
      return frameOf(call === "layout" ? "layout" : "page");
    default: {
      const unhandled: never = call;
      return unhandled;
    }
  }
}

beforeEach(() => {
  steps = [];
  statuses = {};
  silent = undefined;
  const session = spyOn(auth, "getAccessToken").mockResolvedValue({
    authenticated: true,
    accessToken: "a.b.c",
    userId: PERSON,
    email: "alice@example.test",
  });
  const answer: typeof fetch = Object.assign(
    async (input: RequestInfo | URL) => {
      const call = callOf(new URL(String(input)));
      steps.push(`ask ${call}`);
      const status = statuses[call] ?? 200;
      if (call === silent) await new Promise(() => undefined);
      await Bun.sleep(1);
      steps.push(`answer ${call}`);
      return status === 200
        ? Response.json(bodyOf(call))
        : Response.json(
            { error: { code: "FORBIDDEN", message: `${call} ${status}` } },
            { status },
          );
    },
    { preconnect: () => {} },
  );
  spies.push(session, spyOn(globalThis, "fetch").mockImplementation(answer));
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

const open = (allowFallback = false) =>
  loadWorkspaceShell(
    "team",
    { channelSlug: "general", messageLimit: 50, includeUnread: true },
    { allowFallback },
  );

test("[control:page-beside-layout] a page asks for its frame before the frame of the layout arrives", async () => {
  expect((await open()).kind).toBe("ok");
  expect(steps.indexOf("ask page")).toBeGreaterThan(-1);
  expect(steps.indexOf("ask page")).toBeLessThan(
    steps.indexOf("answer layout"),
  );
});

test("[control:page-shows-own-frame] a page shows its own frame, and not the frame of the layout", async () => {
  expect(await open()).toMatchObject({
    kind: "ok",
    view: {
      workspace: { name: "Team for the page" },
      memberships: MEMBERSHIPS,
    },
  });
});

test("[control:page-refusals] each pair of refusals gives the answer of the layout first, and then of the page", async () => {
  const layoutRefusals = [
    [401, "unauthenticated"],
    [403, "not_found"],
    [404, "not_found"],
    [500, "unavailable"],
    [503, "unavailable"],
  ] as const satisfies readonly (readonly [number, Refusal])[];
  const pageRefusals = [
    [200, "ok"],
    [400, "not_found"],
    [401, "unauthenticated"],
    [403, "not_found"],
    [404, "not_found"],
    [503, "unavailable"],
  ] as const;
  for (const [page, kind] of pageRefusals) {
    statuses = { page };
    expect(await open()).toMatchObject(
      kind === "unavailable" ? { kind, message: `page ${page}` } : { kind },
    );
    for (const [layout, refusal] of layoutRefusals) {
      statuses = { layout, page };
      expect(await open()).toEqual(
        refusal === "unavailable"
          ? { kind: refusal, message: `layout ${layout}` }
          : { kind: refusal },
      );
    }
  }
});

test("[control:page-refusal-at-once] a refusal of the layout does not wait for a slow frame of the page", async () => {
  silent = "page";
  for (const [layout, kind] of [
    [401, "unauthenticated"],
    [403, "not_found"],
    [503, "unavailable"],
  ] as const) {
    statuses = { layout };
    const first = await Promise.race([
      open(),
      Bun.sleep(500).then(() => ({ kind: "no answer" })),
    ]);
    expect(first.kind).toBe(kind);
  }
});

test("[control:page-fallback] an unknown Channel gives the first Channel only when the address permits it", async () => {
  for (const page of [400, 404]) {
    statuses = { page };
    expect((await open(true)).kind).toBe("ok");
    expect(steps.filter((step) => step === "ask page again")).toHaveLength(1);
    steps = [];
    expect((await open(false)).kind).toBe("not_found");
    expect(steps).not.toContain("ask page again");
    steps = [];
  }
});

test("[control:page-no-session] a person with no session calls no API, and an unknown Workspace reads no frame", async () => {
  const session = spyOn(auth, "getAccessToken");
  for (const [reason, answer] of [
    ["unauthenticated", { kind: "unauthenticated" }],
    [
      "auth_unavailable",
      {
        kind: "unavailable",
        message: "Authentication service is temporarily unavailable.",
      },
    ],
  ] as const) {
    session.mockResolvedValue({ authenticated: false, reason });
    expect(await open()).toEqual(answer);
  }
  expect(steps).toEqual([]);

  session.mockResolvedValue({
    authenticated: true,
    accessToken: "a.b.c",
    userId: PERSON,
    email: "alice@example.test",
  });
  statuses = { workspaces: 401 };
  expect(await open()).toEqual({ kind: "unauthenticated" });
  statuses = { workspaces: 503 };
  expect(await open()).toEqual({
    kind: "unavailable",
    message: "workspaces 503",
  });
  statuses = {};
  expect(await loadWorkspaceShell("unknown")).toEqual({ kind: "not_found" });
  await Bun.sleep(5);
  expect(steps.filter((step) => /layout|page/u.test(step))).toEqual([]);
});
