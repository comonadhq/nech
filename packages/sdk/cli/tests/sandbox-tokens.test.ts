import { test, expect } from "bun:test";
import { setup } from "./cli.test";
const id = "11111111-1111-4111-8111-111111111111";
test("[control:sandbox-cli] only the environment receives the one-time token", async () => {
  const { run, calls, files } = setup();
  const secret = "nech_sbx_" + "z".repeat(43);
  const command = [
    "sandbox",
    "mint",
    "--conversation",
    id,
    "--scope",
    "messages:read",
    "--format",
    "env",
    "--ttl",
  ];
  for (const bad of ["4m", "86401", "1.5h", "1h30m"])
    expect((await run([...command, bad])).exit).toBe(2);
  expect(calls).toHaveLength(0);
  for (const ttl of ["300", "5m", "24h"]) {
    const result = await run(
      [...command, ttl],
      () => Response.json({ token: secret }, { status: 201 }),
      { human: true },
    );
    expect(result).toEqual({
      exit: 0,
      stdout: "NECH_URL=https://api.example.test\nNECH_TOKEN=" + secret + "\n",
      stderr: "",
    });
    expect(JSON.parse(calls.at(-1)?.body ?? "{}").ttlSeconds).toBe(
      ttl === "24h" ? 86400 : 300,
    );
  }
  const error = await run([...command, "15m"], () =>
    Response.json(
      { error: { code: "FORBIDDEN", message: secret } },
      { status: 403 },
    ),
  );
  expect(error.stdout + error.stderr).not.toContain(secret);
  expect(files()).toHaveLength(0);
});

test("[control:group-cli] sandbox resolves active channels once and unions explicit IDs", async () => {
  const { run, calls } = setup();
  const other = "22222222-2222-4222-8222-222222222222";
  const args = [
    "sandbox",
    "mint",
    "--channel-prefix",
    "ops/",
    "--scope",
    "messages:read",
  ];
  const channel = {
    conversationId: id,
    groupPath: "ops/billing",
    archivedAt: null,
  };
  const result = await run(
    [...args, "--conversation", id, "--conversation", other],
    (url) =>
      url.pathname === "/v1/workspace-shell"
        ? Response.json({
            channels: [
              channel,
              {
                ...channel,
                archivedAt: "2026-01-01",
                conversationId: other,
              },
            ],
          })
        : Response.json(
            { token: "nech_sbx_" + "x".repeat(43) },
            { status: 201 },
          ),
  );
  expect(result.exit).toBe(0);
  expect(calls[0]?.url.searchParams.get("groupPrefix")).toBe("ops/");
  expect(JSON.parse(calls[1]?.body ?? "{}").allowedConversationIds).toEqual([
    id,
    other,
  ]);
  for (const count of [0, 21]) {
    const failure = await run(args, () =>
      Response.json({
        channels: Array.from({ length: count }, (_, index) => ({
          ...channel,
          conversationId:
            "33333333-3333-4333-8333-" + String(index).padStart(12, "0"),
        })),
      }),
    );
    expect(failure.exit).toBe(2);
    expect(failure.stderr).toContain(count === 0 ? "No active" : "20");
  }
  expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
});

const connectionId = "33333333-3333-4333-8333-333333333333";
const participantId = "44444444-4444-4444-8444-444444444444";
const humanOnly = "55555555-5555-4555-8555-555555555555";
const groupMint = [
  "sandbox",
  "mint",
  "--connection",
  connectionId,
  "--channel-prefix",
  "ops",
  "--scope",
  "messages:read",
];
const human = {
  env: {
    NECH_TOKEN: Buffer.from('{"alg":"RS256"}').toString("base64url") + ".ab.cd",
  },
};
const channel = {
  conversationId: id,
  groupPath: "ops/billing",
  archivedAt: null,
};
const member = { participantId, conversationRole: "member", active: true };
const minted = () =>
  Response.json({ token: "nech_sbx_" + "x".repeat(43) }, { status: 201 });

test("[control:group-cli-agent] an owner selects the agent's channels across oversight pages", async () => {
  const { run, calls } = setup();
  const ai = {
    ...channel,
    kind: "private_channel",
    name: "ai-only",
    members: [member],
  };
  const result = await run(
    groupMint,
    (url) => {
      if (url.pathname === "/v1/connections")
        return Response.json({
          connections: [
            { connectionId, participantId, participantKind: "agent" },
          ],
        });
      if (url.pathname === "/v1/workspace-shell")
        return Response.json({
          channels: [
            { ...channel, name: "human-only", conversationId: humanOnly },
          ],
        });
      if (url.pathname === "/v1/oversight/conversations") {
        if (url.searchParams.get("cursor") === "next")
          return Response.json({
            conversations: [ai],
            hasMore: false,
            nextCursor: null,
          });
        return Response.json({
          conversations: [
            {
              ...ai,
              conversationId: "66666666-6666-4666-8666-666666666666",
              groupPath: "ops-legacy",
            },
            {
              ...ai,
              conversationId: connectionId,
              members: [{ ...member, active: false }],
            },
            { ...ai, conversationId: participantId, archivedAt: "2026-01-01" },
          ],
          hasMore: true,
          nextCursor: "next",
        });
      }
      return minted();
    },
    human,
  );
  expect(result.exit).toBe(0);
  expect(JSON.parse(calls.at(-1)?.body ?? "{}")).toMatchObject({
    connectionId,
    allowedConversationIds: [id],
  });
  expect(calls[1]?.url.searchParams.get("agentParticipantId")).toBe(
    participantId,
  );
  expect(calls[1]?.url.searchParams.get("includeMemberConversations")).toBe(
    "true",
  );
});

test("[control:group-cli-service] services only get shared channels with active membership", async () => {
  const { run, calls } = setup();
  const result = await run(
    groupMint,
    (url) => {
      if (url.pathname === "/v1/connections")
        return Response.json({
          connections: [
            { connectionId, participantId, participantKind: "service" },
          ],
        });
      if (url.pathname === "/v1/workspace-shell") {
        const conversationId = url.searchParams.get("conversationId");
        return Response.json({
          channels: [channel, { ...channel, conversationId: humanOnly }],
          activeConversation: {
            kind: "channel",
            channel: { ...channel, conversationId: conversationId ?? id },
            members: conversationId === humanOnly ? [] : [member],
          },
        });
      }
      return minted();
    },
    human,
  );
  expect(result.exit).toBe(0);
  expect(JSON.parse(calls.at(-1)?.body ?? "{}").allowedConversationIds).toEqual(
    [id],
  );
});

test("[control:group-cli-machine] a machine naming its connection uses its own shell", async () => {
  const { run, calls } = setup();
  const result = await run(groupMint, (url) =>
    url.pathname === "/v1/workspace-shell"
      ? Response.json({ channels: [channel] })
      : minted(),
  );
  expect(result.exit).toBe(0);
  expect(calls.map((c) => c.url.pathname)).toEqual([
    "/v1/workspace-shell",
    "/v1/connection-credentials/sandbox",
  ]);
  expect(JSON.parse(calls.at(-1)?.body ?? "{}")).toMatchObject({
    connectionId,
    allowedConversationIds: [id],
  });
});

test("[control:group-cli-missing] a missing connection cannot fall back to the owner's shell", async () => {
  const { run, calls } = setup();
  const result = await run(
    groupMint,
    () => Response.json({ connections: [] }),
    human,
  );
  expect(result.exit).toBe(4);
  expect(calls.map((c) => c.url.pathname)).toEqual(["/v1/connections"]);
});
