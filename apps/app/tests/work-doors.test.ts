import { expect, spyOn, test } from "bun:test";
import type {
  OpenWorkItemResponseDto,
  ReadWorkResponseDto,
} from "@nech/contracts";
import { NextRequest } from "next/server";
import { GET as readWork } from "../src/app/api/workspaces/[workspaceSlug]/work/route";
import { GET as openWorkItem } from "../src/app/api/workspaces/[workspaceSlug]/work/[kind]/[itemId]/route";
import { GET as listWorkChats } from "../src/app/api/workspaces/[workspaceSlug]/work/chats/route";
import * as api from "../src/lib/api-client";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import * as auth from "../src/lib/supabase-server";
import { buildWorkQuery, NO_WORK_FILTERS } from "../src/lib/work-address";

const id = (n: number) =>
  `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const AT = "2026-12-25T21:00:00.000Z";
const claude = {
  participantId: id(2),
  displayName: "Claude",
  kind: "agent",
  primaryProvider: "claude",
  ownerParticipantId: id(1),
  ownerDisplayName: "Alice Morgan",
} as const;
const alice = {
  participantId: id(1),
  displayName: "Alice Morgan",
  kind: "human",
  primaryProvider: null,
  ownerParticipantId: null,
  ownerDisplayName: null,
} as const;
const office = {
  conversationId: id(20),
  kind: "public_channel",
  channelSlug: "office",
  channelName: "office",
  archived: false,
} as const;
const item = {
  itemId: id(100),
  kind: "request",
  title: "Insurance for the workshop",
  status: "needs_input",
  group: "needs_you",
  conversation: office,
  starter: alice,
  holder: claude,
  waitsForParticipantId: id(1),
  goneSide: null,
  changedAt: AT,
  request: {
    awaiting: "requester",
    isClaimable: false,
    requiredCapabilities: ["contracts"],
    expiresAt: AT,
    leaseExpiresAt: null,
  },
} as const satisfies OpenWorkItemResponseDto["item"];
const list: ReadWorkResponseDto = {
  observedAt: AT,
  groups: [
    {
      group: "needs_you",
      count: 1,
      rows: [
        {
          ...item,
          nextAction: "provide_input",
          line: { kind: "question", text: "Which offer do you want?" },
        },
      ],
    },
  ],
  numbers: { waiting: 1, inHands: 0, openToClaim: 0, fits: 0 },
  stateCounts: {
    needs_you: 1,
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
  openCounts: {
    conversations: [{ id: id(20), count: 1 }],
    holders: [{ id: id(2), count: 1 }],
    starters: [{ id: id(1), count: 1 }],
    kinds: { request: 1, handoff: 0 },
  },
  hasMoreOpenItems: false,
};
const opened: OpenWorkItemResponseDto = {
  observedAt: AT,
  item,
  requiresReview: true,
  origin: { messageId: id(30), threadRootMessageId: id(30) },
  isWorkspaceWritable: true,
  actions: [
    { action: "provide_input", refusal: null },
    { action: "claim", refusal: "missing_capabilities" },
  ],
  missingCapabilities: ["contracts"],
};

const at = (path: string) =>
  new NextRequest(`${getCanonicalWebOrigin()}/api/workspaces/team/${path}`);
const inTeam = <More extends object>(more: More) => ({
  params: Promise.resolve({ workspaceSlug: "team", ...more }),
});

async function ask(body: unknown, call: () => Promise<Response>, status = 200) {
  const asked: string[] = [];
  const session = spyOn(auth, "getAccessToken").mockResolvedValue({
    authenticated: true,
    userId: id(1),
    accessToken: "local",
    email: "alice@example.test",
  });
  const discovery = spyOn(api, "listWorkspaces").mockResolvedValue({
    ok: true,
    status: 200,
    data: {
      workspaces: [
        {
          workspaceSlug: "team",
          workspaceId: id(9),
          participantId: id(1),
          workspaceName: "Team",
          role: "member",
        },
      ],
    },
  });
  const original = globalThis.fetch;
  try {
    globalThis.fetch = Object.assign(
      async (input: Parameters<typeof fetch>[0]) => {
        const { pathname, search } = new URL(
          input instanceof Request ? input.url : input,
        );
        asked.push(pathname + search);
        return Response.json(body, { status });
      },
      { preconnect: original.preconnect },
    );
    const response = await call();
    return { asked, status: response.status, body: await response.json() };
  } finally {
    globalThis.fetch = original;
    session.mockRestore();
    discovery.mockRestore();
  }
}

test("[control:b06-route-list] the list goes through with each filter and number of rows, and nothing else goes to the server", async () => {
  const query = buildWorkQuery(
    { ...NO_WORK_FILTERS, chat: id(20), show: "waiting", who: id(1) },
    { needs_you: 50, finished: 0 },
  );
  expect(
    await ask(list, () => readWork(at(`work?${query}`), inTeam({}))),
  ).toEqual({ asked: [`/v1/work?${query}`], status: 200, body: list });
  for (const wrong of [
    "kind=approval",
    "conversationId=office",
    "needsYouRows=1001",
    "needsYouRows=-1",
    "cursor=x",
    "kind=request&kind=handoff",
    "__proto__=x",
  ]) {
    const { asked, status } = await ask(list, () =>
      readWork(at(`work?${wrong}`), inTeam({})),
    );
    expect({ wrong, asked, status }).toEqual({ wrong, asked: [], status: 400 });
  }
});

test("[control:b06-route-item] one item and the shared chats go through, and a wrong name never goes to the server", async () => {
  expect(
    await ask(opened, () =>
      openWorkItem(at("work/x"), inTeam({ kind: "request", itemId: id(100) })),
    ),
  ).toEqual({
    asked: [`/v1/work/request/${id(100)}`],
    status: 200,
    body: opened,
  });
  const chats = { conversations: [office] };
  expect(
    await ask(chats, () =>
      listWorkChats(at(`work/chats?with=${id(2)}`), inTeam({})),
    ),
  ).toEqual({
    asked: [`/v1/work/chats?with=${id(2)}`],
    status: 200,
    body: chats,
  });
  for (const wrong of [
    { kind: "approval", itemId: id(100) },
    { kind: "request", itemId: "../secrets" },
  ])
    expect(
      await ask(opened, () => openWorkItem(at("work/x"), inTeam(wrong))),
    ).toMatchObject({ asked: [], status: 400 });
  expect(
    await ask(chats, () => listWorkChats(at("work/chats"), inTeam({}))),
  ).toMatchObject({ asked: [], status: 400 });
});

test("[control:b06-route-broken] an answer with a wrong shape never reaches the page, and a refusal keeps its number", async () => {
  const [group] = list.groups;
  const broken = [
    { ...list, groups: [{ ...group, group: "later" }] },
    { ...list, numbers: { ...list.numbers, waiting: -1 } },
    { ...list, observedAt: "today" },
  ];
  for (const body of broken)
    expect(
      (await ask(body, () => readWork(at("work"), inTeam({})))).status,
    ).toBe(503);
  const refusal = { error: { code: "NOT_FOUND", message: "Not found" } };
  expect(
    (
      await ask(
        refusal,
        () =>
          openWorkItem(
            at("work/x"),
            inTeam({ kind: "handoff", itemId: id(1) }),
          ),
        404,
      )
    ).status,
  ).toBe(404);
});
