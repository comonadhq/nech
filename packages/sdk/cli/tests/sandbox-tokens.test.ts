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
