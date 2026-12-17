import { createApiServerFromEnv } from "../src/main";
import { test, expect } from "bun:test";
import {
  deriveMcpSessionKeys,
  mintMcpSessionId,
  routeMcpSession,
} from "../src/mcp-session-id";

test("[control:b24-mcp-affinity] verifies the signing key before replay and refuses a second hop", () => {
  const keys = deriveMcpSessionKeys({
    activeKeyId: "new",
    keys: new Map([
      ["old", Buffer.alloc(32, 1)],
      ["new", Buffer.alloc(32, 2)],
    ]),
  });
  const key = keys.get("old");
  if (!key) throw new Error("missing key");
  const uuid = crypto.randomUUID();
  const id = mintMcpSessionId({ keyId: "old", machineId: "abc123", uuid, key });
  const receiver = { machineId: "xyz", keys, replaySource: null };
  expect(routeMcpSession(id, receiver)).toEqual({
    kind: "replay",
    owner: "abc123",
  });
  expect(
    routeMcpSession(id, {
      ...receiver,
      machineId: "abc123",
      replaySource: "xyz",
    }),
  ).toEqual({ kind: "local" });
  expect(routeMcpSession(id, { ...receiver, replaySource: "" })).toEqual({
    kind: "reject",
  });
  expect(routeMcpSession(id.replace("abc123", "abc124"), receiver)).toEqual({
    kind: "reject",
  });
  expect(routeMcpSession(uuid, receiver)).toEqual({ kind: "local" });
});

test("replays a foreign POST with its body unread before authentication", async () => {
  const keyBytes = Buffer.alloc(32, 3);
  const keys = deriveMcpSessionKeys({
    activeKeyId: "k1",
    keys: new Map([["k1", keyBytes]]),
  });
  const key = keys.get("k1");
  if (!key) throw new Error("missing key");
  const id = mintMcpSessionId({
    keyId: "k1",
    machineId: "origin",
    key,
    uuid: crypto.randomUUID(),
  });
  const handle = createApiServerFromEnv({
    DATABASE_URL: "postgresql://localhost/test",
    NECH_SECRET_KEYS: "k1:" + keyBytes.toString("base64"),
    NECH_SECRET_ACTIVE_KEY_ID: "k1",
    FLY_MACHINE_ID: "receiver",
  });
  try {
    const request = new Request("https://api.test/mcp", {
      method: "POST",
      headers: { "mcp-session-id": id },
      body: "unread",
    });
    const replay = await handle.app.fetch(request);
    expect([
      replay.status,
      replay.headers.get("Fly-Replay"),
      await replay.text(),
      request.bodyUsed,
    ]).toEqual([200, "instance=origin", "", false]);
    request.headers.set("Fly-Replay-Src", "origin");
    const rejected = await handle.app.fetch(request);
    expect([
      rejected.status,
      rejected.headers.get("Fly-Replay"),
      request.bodyUsed,
    ]).toEqual([404, null, false]);
  } finally {
    await handle.close();
  }
});
