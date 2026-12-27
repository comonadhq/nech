import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { NextRequest } from "next/server";
import { GET } from "../src/app/api/workspaces/[workspaceSlug]/shell/route";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../src/lib/active-workspace";
import * as routes from "../src/lib/route-helpers";
import * as auth from "../src/lib/supabase-server";
import {
  loadWorkspaceChrome,
  loadWorkspaceShell,
} from "../src/lib/workspace-shell";

const TEAM = "11111111-1111-4111-8111-111111111111";
const LAB = "22222222-2222-4222-8222-222222222222";
const GENERAL = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";

type Role = "owner" | "admin" | "member";

const membership = (workspaceId: string, slug: string, role: Role) => ({
  workspaceId,
  workspaceSlug: slug,
  workspaceName: slug.toUpperCase(),
  participantId: PERSON,
  role,
});

const channel = (slug: string, role: Role) => ({
  conversationId: GENERAL,
  slug,
  name: slug,
  purpose: "",
  kind: "public_channel",
  viewerRole: role === "member" ? "member" : "owner",
  instructionVersion: 0,
  archivedAt: null,
  lastSequence: "7",
  lastReadSequence: "4",
  unreadCount: 3,
  unreadMentionCount: 1,
});

const shellOf = (slug: string, role: Role, channelSlug = "general") => ({
  workspace: { id: slug === "lab" ? LAB : TEAM, slug, name: slug },
  viewer: {
    participantId: PERSON,
    handle: "alice",
    displayName: "Alice",
    kind: "human",
    role,
    description: null,
    capabilities: [],
    knowledgeDomains: [],
    profileRevision: 0,
    canSend: true,
    canManageWorkspace: role !== "member",
    canCreateChannel: true,
    canCreateDm: true,
  },
  channels: [channel(channelSlug, role)],
  discoverableChannels: [],
  directMessages: [],
  participants: [],
  activeChannel: channel(channelSlug, role),
  activeConversation: null,
  messages: [],
  nextBeforeSequence: null,
});

interface ApiAnswer {
  readonly status: number;
  readonly body: unknown;
}
const ok = (body: unknown): ApiAnswer => ({ status: 200, body });
const refuse = (status: number): ApiAnswer => ({
  status,
  body: {
    error: { code: "STORAGE_UNAVAILABLE", message: `refused ${status}` },
  },
});

const TEAM_OWNER = {
  workspaces: [membership(TEAM, "team", "owner")],
  shell: () => ok(shellOf("team", "owner")),
};

let apiCalls: string[] = [];
let api: {
  readonly workspaces: ReturnType<typeof membership>[] | ApiAnswer;
  readonly shell: (query: URLSearchParams, workspaceId: string) => ApiAnswer;
} = TEAM_OWNER;
const spies: { mockRestore: () => void }[] = [];

beforeEach(() => {
  apiCalls = [];
  api = TEAM_OWNER;
  const session = spyOn(auth, "getAccessToken").mockResolvedValue({
    authenticated: true,
    accessToken: "a.b.c",
    userId: PERSON,
    email: "alice@example.test",
  });
  const answer: typeof fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      apiCalls.push(`${url.pathname}${url.search}`);
      const reply = answerOf(
        url,
        new Headers(init?.headers).get("x-nech-workspace-id") ?? "",
      );
      return Response.json(reply.body, { status: reply.status });
    },
    { preconnect: () => {} },
  );
  spies.push(session, spyOn(globalThis, "fetch").mockImplementation(answer));
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

function answerOf(url: URL, workspaceId: string): ApiAnswer {
  switch (url.pathname) {
    case "/v1/me/workspaces":
      return Array.isArray(api.workspaces)
        ? ok({ workspaces: api.workspaces })
        : api.workspaces;
    case "/v1/workspace-shell":
      return api.shell(url.searchParams, workspaceId);
    case "/v1/participants/agents":
      return ok({ agents: [] });
    case "/v1/oversight/conversations":
      return ok({ conversations: [], hasMore: false, nextCursor: null });
    default:
      throw new Error(`unexpected call of the API: ${url.pathname}`);
  }
}

async function read(slug: string, query = "", expectedWorkspaceId?: string) {
  const response = await GET(
    new NextRequest(
      `http://localhost:3700/api/workspaces/${slug}/shell${query}`,
      expectedWorkspaceId === undefined
        ? {}
        : { headers: { [EXPECTED_WORKSPACE_ID_HEADER]: expectedWorkspaceId } },
    ),
    { params: Promise.resolve({ workspaceSlug: slug }) },
  );
  return { status: response.status, text: await response.text() };
}

test("[control:shell-route-calls] one read of the page frame makes two calls to the API", async () => {
  expect((await read("team")).status).toBe(200);
  expect(apiCalls).toEqual(["/v1/me/workspaces", "/v1/workspace-shell"]);
});

test("[control:address-live-membership] only the same accessible Workspace can tell a stale page where to go", async () => {
  async function currentAddress() {
    const response = await GET(
      new NextRequest("http://localhost:3700/api/workspaces/team/shell", {
        headers: { [EXPECTED_WORKSPACE_ID_HEADER]: TEAM },
      }),
      { params: Promise.resolve({ workspaceSlug: "team" }) },
    );
    return [response.status, response.headers.get("x-nech-new-workspace-slug")];
  }
  const moved = membership(TEAM, "studio", "member");
  const replacement = membership(LAB, "team", "owner");
  api = { ...TEAM_OWNER, workspaces: [moved] };
  expect(await currentAddress()).toEqual([409, "studio"]);
  api = { ...TEAM_OWNER, workspaces: [replacement, moved] };
  expect(await currentAddress()).toEqual([409, "studio"]);
  expect(apiCalls).toEqual(["/v1/me/workspaces", "/v1/me/workspaces"]);
  api = { ...TEAM_OWNER, workspaces: [] };
  expect(await currentAddress()).toEqual([404, null]);
  api = { workspaces: [replacement], shell: () => ok(shellOf("lab", "owner")) };
  expect(await currentAddress()).toEqual([409, null]);
  api = { ...TEAM_OWNER, shell: () => refuse(404) };
  expect(await currentAddress()).toEqual([404, null]);
});

test("[control:address-refresh-membership] a refresh needs current membership by ID even when the person can open the old address", async () => {
  const expected = spyOn(
    routes,
    "readExpectedWorkspaceHeader",
  ).mockResolvedValue(TEAM);
  spies.push(expected);
  const replacement = membership(LAB, "team", "owner");
  const original = membership(TEAM, "studio", "member");
  const loaded: string[] = [];
  api = {
    workspaces: [replacement, original],
    shell: (_, id) => {
      loaded.push(id);
      return ok(
        id === TEAM ? shellOf("studio", "member") : shellOf("lab", "owner"),
      );
    },
  };
  expect(await loadWorkspaceChrome("team")).toMatchObject({
    kind: "ok",
    viewerRole: "member",
    view: { workspace: { id: TEAM, slug: "studio" } },
  });
  expect(await loadWorkspaceShell("team")).toMatchObject({
    kind: "ok",
    view: { workspace: { id: TEAM, slug: "team" } },
  });
  expect(new Set(loaded)).toEqual(new Set([TEAM]));
  loaded.length = 0;
  api = { ...api, workspaces: [replacement] };
  expect(await loadWorkspaceShell("team")).toEqual({ kind: "not_found" });
  expected.mockResolvedValue("invalid");
  expect(await loadWorkspaceChrome("team")).toEqual({ kind: "not_found" });
  expect(loaded).toEqual([]);
  expected.mockResolvedValue(null);
  expect(await loadWorkspaceChrome("team")).toMatchObject({
    kind: "ok",
    viewerRole: "owner",
    view: { workspace: { id: LAB } },
  });
});

test("[control:shell-route-fallback] an unknown Channel address costs one more call, for the first Channel", async () => {
  api = {
    ...TEAM_OWNER,
    shell: (query) =>
      query.has("channelSlug") ? refuse(404) : ok(shellOf("team", "owner")),
  };
  expect((await read("team", "?channel=gone")).status).toBe(200);
  expect(apiCalls).toEqual([
    "/v1/me/workspaces",
    "/v1/workspace-shell?channelSlug=gone",
    "/v1/workspace-shell",
  ]);
});

test("[control:shell-route-answer] each person gets the answer of the API and the list of their Workspaces", async () => {
  const both = [
    membership(TEAM, "team", "member"),
    membership(LAB, "lab", "owner"),
  ];
  const people = [
    ["team", "owner", [membership(TEAM, "team", "owner")]],
    ["team", "admin", [membership(TEAM, "team", "admin")]],
    ["team", "member", [membership(TEAM, "team", "member")]],
    ["team", "member", both],
    ["lab", "owner", both],
  ] as const;
  for (const [slug, role, workspaces] of people) {
    api = {
      workspaces: [...workspaces],
      shell: (_query, workspaceId) =>
        ok(shellOf(workspaceId === LAB ? "lab" : "team", role)),
    };
    expect(await read(slug)).toEqual({
      status: 200,
      text: JSON.stringify({
        ...shellOf(slug, role),
        memberships: workspaces,
      }),
    });
  }
});

test("[control:shell-route-filters] the filters of the address reach the API", async () => {
  const filters = [
    ["?channel=general&unread=1", "?channelSlug=general&includeUnread=true"],
    [`?conversationId=${GENERAL}&strict=1`, `?conversationId=${GENERAL}`],
    [
      `?conversationId=${GENERAL}&members=1`,
      `?conversationId=${GENERAL}&messageLimit=1`,
    ],
    ["?directory=1", "?messageLimit=1&includeDirectory=true"],
    ["?channel=NOT_A_SLUG", ""],
  ] as const;
  for (const [address, sent] of filters) {
    apiCalls = [];
    expect((await read("team", address)).status).toBe(200);
    expect(apiCalls.at(-1)).toBe(`/v1/workspace-shell${sent}`);
  }
});

test("[control:shell-route-refusals] each refusal keeps its status and its text", async () => {
  const error = (status: number, code: string, message: string) => ({
    status,
    text: JSON.stringify({ error: { code, message } }),
  });
  const signIn = error(401, "UNAUTHENTICATED", "authentication required");
  const missing = error(
    404,
    "CONVERSATION_UNAVAILABLE",
    "workspace or conversation not found",
  );
  const offline = error(503, "STORAGE_UNAVAILABLE", "refused 503");

  expect(await read("unknown")).toEqual(missing);
  expect(await read("team", "?channel=NOT_A_SLUG&strict=1")).toEqual(missing);
  expect(await read("team", "", LAB)).toEqual(
    error(
      409,
      "CONFLICT",
      "workspace slug now points to a different workspace; reload the page",
    ),
  );

  for (const [status, answer] of [
    [401, signIn],
    [503, offline],
  ] as const) {
    api = { ...TEAM_OWNER, workspaces: refuse(status) };
    expect(await read("team")).toEqual(answer);
  }
  for (const [status, address, answer] of [
    [401, "", signIn],
    [403, "", missing],
    [404, "?channel=gone&strict=1", missing],
    [400, "?channel=gone&strict=1", missing],
    [503, "", offline],
  ] as const) {
    api = {
      ...TEAM_OWNER,
      shell: (query) =>
        address === "" || query.has("channelSlug")
          ? refuse(status)
          : ok(shellOf("team", "owner")),
    };
    expect(await read("team", address)).toEqual(answer);
  }

  for (const [reason, answer] of [
    ["unauthenticated", signIn],
    [
      "auth_unavailable",
      error(
        503,
        "STORAGE_UNAVAILABLE",
        "Authentication service is temporarily unavailable.",
      ),
    ],
  ] as const) {
    apiCalls = [];
    spyOn(auth, "getAccessToken").mockResolvedValue({
      authenticated: false,
      reason,
    });
    expect(await read("team")).toEqual(answer);
    expect(apiCalls).toEqual([]);
  }
});
