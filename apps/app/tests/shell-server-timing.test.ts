import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { NextRequest } from "next/server";
import { GET } from "../src/app/api/workspaces/[workspaceSlug]/shell/route";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../src/lib/active-workspace";
import { PROXY_TIME_HEADER } from "../src/lib/server-timing";
import * as auth from "../src/lib/supabase-server";
import { proxy } from "../src/proxy";

const TEAM = "11111111-1111-4111-8111-111111111111";
const PERSON = "44444444-4444-4444-8444-444444444444";
const API_TIMING =
  'total;dur=20.5, processor;dur=9.0, database;dur=8.1;desc="27"';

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

const MEMBERSHIPS = {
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

const AUTH_ENV = {
  SUPABASE_URL: "http://127.0.0.1:59999",
  SUPABASE_ANON_KEY: "test-anon-key",
};
const envBefore = Object.keys(AUTH_ENV).map(
  (name) => [name, process.env[name]] as const,
);
const spies: { mockRestore: () => void }[] = [];
let apiTiming: string | undefined;
let shellStatus: number;

beforeEach(() => {
  Object.assign(process.env, AUTH_ENV);
  apiTiming = API_TIMING;
  shellStatus = 200;
  const answer: typeof fetch = Object.assign(
    async (input: RequestInfo | URL) => {
      const { pathname } = new URL(
        input instanceof Request ? input.url : String(input),
      );
      const isShell = pathname === "/v1/workspace-shell";
      return Response.json(
        isShell && shellStatus !== 200
          ? { error: { code: "FORBIDDEN", message: "no" } }
          : isShell
            ? FRAME
            : MEMBERSHIPS,
        {
          status: isShell ? shellStatus : 200,
          headers:
            apiTiming === undefined ? {} : { "server-timing": apiTiming },
        },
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
  for (const [name, value] of envBefore)
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
});

const read = (headers: Record<string, string> = {}, slug = "team") =>
  GET(
    new NextRequest(`http://localhost:3700/api/workspaces/${slug}/shell`, {
      headers,
    }),
    { params: Promise.resolve({ workspaceSlug: slug }) },
  );
const timingOf = (response: Response) => response.headers.get("server-timing");
const namesIn = (response: Response) =>
  (timingOf(response) ?? "").split(", ").map((part) => part.split(";")[0]);

test("[control:web-timing-parts] a person sees the time of each part of the shell, with the numbers of the API", async () => {
  const response = await read({ [PROXY_TIME_HEADER]: `31.5;${Date.now()}` });
  expect(response.status).toBe(200);
  expect(timingOf(response)).toMatch(
    /^proxy;dur=31\.5, start;dur=\d+\.\d, session;dur=\d+\.\d, workspaces-answer;dur=\d+\.\d, workspaces-total;dur=20\.5, workspaces-processor;dur=9\.0, workspaces-database;dur=8\.1;desc="27", workspaces;dur=\d+\.\d, shell-answer;dur=\d+\.\d, shell-total;dur=20\.5, shell-processor;dur=9\.0, shell-database;dur=8\.1;desc="27", shell;dur=\d+\.\d, total;dur=\d+\.\d$/u,
  );
});

test("[control:web-timing-only-numbers] a text that is no time of a known part does not reach the person", async () => {
  apiTiming = `total;dur=3.1, secret;dur=1.0, total;desc="${PERSON}", database;dur=1.0;desc="${TEAM}", processor;dur=-1`;
  const response = await read({ [PROXY_TIME_HEADER]: `x${PERSON};1` });
  expect(namesIn(response)).toEqual([
    "session",
    "workspaces-answer",
    "workspaces-total",
    "workspaces",
    "shell-answer",
    "shell-total",
    "shell",
    "total",
  ]);
  apiTiming = undefined;
  for (const sent of [undefined, `${"9".repeat(400)}.9;1`, "9.9;1"])
    expect([
      sent,
      namesIn(
        await read(sent === undefined ? {} : { [PROXY_TIME_HEADER]: sent }),
      )[0],
    ]).toEqual([sent, "session"]);
  expect(namesIn(await read())).toEqual([
    "session",
    "workspaces-answer",
    "workspaces",
    "shell-answer",
    "shell",
    "total",
  ]);
});

test("[control:web-timing-refusal] a refusal has no time", async () => {
  expect(await read({}, "other")).toMatchObject({ status: 404 });
  expect(timingOf(await read({}, "other"))).toBeNull();
  const mismatch = await read({ [EXPECTED_WORKSPACE_ID_HEADER]: PERSON });
  expect([mismatch.status, timingOf(mismatch)]).toEqual([409, null]);
  for (const [status, answered] of [
    [403, 404],
    [500, 503],
  ] as const) {
    shellStatus = status;
    const response = await read();
    expect([response.status, timingOf(response)]).toEqual([answered, null]);
  }
  for (const [reason, answered] of [
    ["unauthenticated", 401],
    ["auth_unavailable", 503],
  ] as const) {
    spies.push(
      spyOn(auth, "getAccessToken").mockResolvedValue({
        authenticated: false,
        reason,
      }),
    );
    const response = await read();
    expect([response.status, timingOf(response)]).toEqual([answered, null]);
  }
});

test("[control:web-timing-proxy] the proxy gives its own time to the shell route, also when a person sends one", async () => {
  const client = auth.createSupabaseRouteClient(
    new NextRequest("http://localhost:3700/"),
    () => {},
  );
  Object.assign(client.auth, {
    getUser: async () => ({ data: { user: { id: PERSON } }, error: null }),
  });
  spies.push(spyOn(auth, "createSupabaseRouteClient").mockReturnValue(client));
  const sentTo = async (path: string) =>
    (
      await proxy(
        new NextRequest(`http://localhost:3700${path}`, {
          headers: { [PROXY_TIME_HEADER]: "999.9;1" },
        }),
      )
    ).headers.get(`x-middleware-request-${PROXY_TIME_HEADER}`);
  const before = Date.now();
  const [spent = "", endedAt = ""] = (
    (await sentTo("/api/workspaces/team/shell")) ?? ""
  ).split(";");
  expect(spent).toMatch(/^\d+\.\d$/u);
  expect(Number(spent)).toBeLessThan(900);
  expect(Number(endedAt)).toBeGreaterThanOrEqual(before);
});
