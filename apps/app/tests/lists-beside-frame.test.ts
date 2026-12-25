import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import * as auth from "../src/lib/supabase-server";
import { loadWorkspaceChrome } from "../src/lib/workspace-shell";

const TEAM = "11111111-1111-4111-8111-111111111111";
const PERSON = "44444444-4444-4444-8444-444444444444";
const OTHER = "55555555-5555-4555-8555-555555555555";
const AGENT = "66666666-6666-4666-8666-666666666666";

const FRAME = {
  workspace: { id: TEAM, slug: "team", name: "Team" },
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
};

const agent = (ownerParticipantId: string | null, active: boolean) => ({
  participantId: AGENT,
  handle: "alice-ai",
  displayName: "AI of Alice",
  kind: "agent",
  role: "member",
  active,
  ownerParticipantId,
  description: null,
  capabilities: [],
  knowledgeDomains: [],
  profileRevision: 0,
});

type Call = "workspaces" | "frame" | "agents" | "list";
const CALLS: Readonly<Record<string, Call>> = {
  "/v1/me/workspaces": "workspaces",
  "/v1/workspace-shell": "frame",
  "/v1/participants/agents": "agents",
  "/v1/oversight/conversations": "list",
};

let steps: string[] = [];
let statuses: Partial<Record<Call, number>> = {};
let silent: readonly Call[] = [];
let agents: readonly ReturnType<typeof agent>[] = [];
const spies: { mockRestore: () => void }[] = [];

function bodyOf(call: Call): unknown {
  switch (call) {
    case "workspaces":
      return {
        workspaces: [
          {
            workspaceId: TEAM,
            workspaceSlug: "team",
            workspaceName: "Team",
            participantId: PERSON,
            role: "owner",
          },
        ],
      };
    case "frame":
      return FRAME;
    case "agents":
      return { agents, hasMore: false, nextCursor: null };
    case "list":
      return { conversations: [], hasMore: false, nextCursor: null };
    default: {
      const unhandled: never = call;
      return unhandled;
    }
  }
}

beforeEach(() => {
  steps = [];
  statuses = {};
  silent = [];
  agents = [];
  const answer: typeof fetch = Object.assign(
    async (input: RequestInfo | URL) => {
      const { pathname } = new URL(String(input));
      const call = CALLS[pathname];
      if (call === undefined) throw new Error(`unexpected call: ${pathname}`);
      steps.push(`ask ${call}`);
      const status = statuses[call] ?? 200;
      if (silent.includes(call)) await new Promise(() => undefined);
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
  spies.push(
    spyOn(auth, "getAccessToken").mockResolvedValue({
      authenticated: true,
      accessToken: "a.b.c",
      userId: PERSON,
      email: "alice@example.test",
    }),
    spyOn(globalThis, "fetch").mockImplementation(answer),
  );
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

test("[control:lists-beside-frame] the layout asks for the agents and the oversight list before its frame arrives", async () => {
  expect((await loadWorkspaceChrome("team")).kind).toBe("ok");
  const frame = steps.indexOf("answer frame");
  expect(frame).toBeGreaterThan(-1);
  for (const call of ["agents", "list"]) {
    expect(steps.indexOf(`ask ${call}`)).toBeGreaterThan(-1);
    expect(steps.indexOf(`ask ${call}`)).toBeLessThan(frame);
    expect(steps.filter((step) => step === `ask ${call}`)).toHaveLength(1);
  }
});

test("[control:lists-refusal-at-once] a refusal of the frame waits for no list", async () => {
  silent = ["agents", "list"];
  for (const [status, refusal] of [
    [401, { kind: "unauthenticated" }],
    [403, { kind: "not_found" }],
    [404, { kind: "not_found" }],
    [503, { kind: "unavailable", message: "frame 503" }],
  ] as const) {
    statuses = { frame: status };
    expect(
      await Promise.race([
        loadWorkspaceChrome("team"),
        Bun.sleep(500).then(() => "no answer"),
      ]),
    ).toEqual(refusal);
  }
});

test("[control:lists-same-content] the sidebar knows only an active agent of this person, and a list that fails leaves it out", async () => {
  const oversight = async () => {
    const outcome = await loadWorkspaceChrome("team");
    return outcome.kind === "ok" ? outcome.initialOversight : outcome;
  };
  for (const [present, hasOwnedAgents] of [
    [[], false],
    [[agent(PERSON, true)], true],
    [[agent(PERSON, false)], false],
    [[agent(OTHER, true)], false],
    [[agent(null, true)], false],
  ] as const) {
    agents = present;
    expect(await oversight()).toEqual({ hasOwnedAgents, conversations: [] });
  }
  for (const failed of ["agents", "list"] as const) {
    statuses = { [failed]: 503 };
    expect(await oversight()).toBeUndefined();
  }
});

test("[control:lists-no-workspace] a person with no session and an unknown Workspace cause no list", async () => {
  expect(await loadWorkspaceChrome("unknown")).toEqual({ kind: "not_found" });
  statuses = { workspaces: 401 };
  expect(await loadWorkspaceChrome("team")).toEqual({
    kind: "unauthenticated",
  });
  await Bun.sleep(5);
  expect(new Set(steps)).toEqual(
    new Set(["ask workspaces", "answer workspaces"]),
  );
});
