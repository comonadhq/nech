import { expect, test } from "bun:test";
import type {
  ConnectionSummaryDto,
  ParticipantScopeDto,
} from "@nech/contracts";
import {
  describeExistingAi,
  listOwnAisOfSameApp,
  suggestAiName,
} from "../src/lib/oauth-consent-model";
import {
  FIRST,
  THIRD,
  PERSON,
  AI,
  NOW,
  CLIENT,
  APPROVAL,
  LISTED,
  backend,
  load,
  workspace,
  renderAllowPage,
  textOf,
  SAME_APP,
  checkedRadios,
} from "./allow-page-support";

test("[control:names-same-app] a second sign-in of one app from a different place asks if it is the same one, and selects nothing", () => {
  const html = renderAllowPage([
    workspace({ mcpConnections: [LISTED], sameApp: [SAME_APP] }),
  ]);
  expect(checkedRadios(html)).toEqual([false, false]);
  expect(textOf(html)).toContain(
    "You already have Claude Code here. Is this the same one? Yes, it is Claude Code No, it is a different one",
  );
  expect(html).not.toContain("What is this one for?");
});

test("[control:names-facts] each AI in the question shows its last message that the person can see, and when and for what it was allowed", async () => {
  const elsewhere = {
    ...APPROVAL,
    clientName: "Claude Code (work)",
    redirectUri: "https://code.example/cb",
  };
  const older = { ...elsewhere, approvedAt: "2026-12-01T10:00:00.000Z" };
  const [shown] = await load(
    backend({ [FIRST]: [older, elsewhere] }, [LISTED], new Map([[AI, null]])),
  );
  if (shown === undefined) throw new Error("expected one Workspace");
  expect(shown.sameApp).toEqual([
    {
      ...SAME_APP,
      note: expect.stringMatching(
        /^No message that you can see\. Allowed \d+ \w+ ago for code\.example\.$/,
      ),
    },
  ]);
  expect(textOf(renderAllowPage([shown]))).toContain(
    "Yes, it is Claude Code No message that you can see.",
  );
  expect(
    describeExistingAi({
      lastMessageAt: "2026-12-21T09:00:00.000Z",
      approval: APPROVAL,
      nowMs: Date.parse(NOW),
    }),
  ).toBe(
    "Last message that you can see: 3 days ago. Allowed 1 day ago for a program on a computer.",
  );
});

test("[control:names-facts-failed] a failed read leaves the line empty, keeps the question and says what is missing", async () => {
  const [shown] = await load(backend({ [FIRST]: "refused" }, [LISTED]));
  if (shown === undefined) throw new Error("expected one Workspace");
  expect(shown.sameApp).toEqual([SAME_APP]);
  const text = textOf(renderAllowPage([shown]));
  expect(text).toContain("Is this the same one?");
  expect(text).toContain("Nech cannot show when you allowed these AIs.");
  expect(text).not.toContain("Nech cannot look for an AI");
});

test.each([
  { name: "an own AI of the app", client: "Claude Code", ai: {}, asks: true },
  {
    name: "a client name with a part in brackets",
    client: "Claude Code (nech)",
    ai: {},
    asks: true,
  },
  {
    name: "an AI with a changed label and an earlier sign-in of the app",
    client: "Claude Code",
    ai: { provider: "custom" },
    asks: true,
  },
  {
    name: "a different product with the name of the app inside",
    client: "Memory Sync for Claude Code",
    ai: {},
    asks: false,
  },
  {
    name: "an AI of a different app",
    client: "Codex",
    ai: {},
    asks: false,
  },
  {
    name: "a service of a different person",
    client: "Claude Code",
    ai: { ownerParticipantId: THIRD },
    asks: false,
  },
  {
    name: "a client with no known app",
    client: "Build Robot",
    ai: { provider: "custom" },
    asks: false,
  },
])("[control:names-who-asks] $name", ({ client, ai, asks }) => {
  const found = listOwnAisOfSameApp(
    { clientName: client, redirectUri: "https://a.example/cb" },
    {
      personId: PERSON,
      connections: [{ ...LISTED, ...ai }],
      approvals: [APPROVAL],
    },
  );
  expect(found).toHaveLength(asks ? 1 : 0);
});

test("[control:names-purpose] the purpose of the second one stands in its name, and no name is taken two times", () => {
  const loopback = "http://127.0.0.1:1/cb";
  const muse = { clientName: "Muse", redirectUri: loopback };
  expect([
    suggestAiName(muse, ["Meta Muse"], " work "),
    suggestAiName(muse, ["Meta Muse"], "For my shop"),
    suggestAiName(muse, ["Meta Muse", "meta muse for work"], "work"),
    suggestAiName(muse, ["Meta Muse"], "  "),
    suggestAiName(muse, [], "x".repeat(200)).length,
  ]).toEqual([
    "Meta Muse for work",
    "Meta Muse for my shop",
    "Meta Muse for work 2",
    "Meta Muse 2",
    120,
  ]);
});

test("[control:names-taken] an AI with an ended connection still keeps its name", async () => {
  const ended: ConnectionSummaryDto = {
    ...LISTED,
    status: "revoked",
    revokedAt: NOW,
    revokeReason: "owner",
  };
  const [shown] = await load(backend({ [FIRST]: [] }, [ended]));
  expect(shown?.sameApp).toEqual([]);
  expect(suggestAiName(CLIENT, shown?.takenNames ?? [])).toBe("Claude Code 2");
});

test("[control:names-channels] the page says that an AI joins public channels by itself only when it gets this right", () => {
  const page = (scopes: readonly ParticipantScopeDto[]) =>
    textOf(renderAllowPage([workspace()], { scopes }));
  const sentence = "It can join each public channel by itself.";
  expect(page(["messages:read", "channels:write"])).toContain(sentence);
  expect(page(["messages:read"])).not.toContain(sentence);
});
