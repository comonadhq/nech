import { expect, test } from "bun:test";
import { WebStandardStreamableHTTPServerTransport as Transport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { verifyRealtimeAccess } from "@nech/db";
import {
  inbox,
  member,
  pause,
  pointer,
  rpc,
  stream,
  withMcp,
  type Fixture,
} from "./b18-mcp-sessions.test";

export function pauseNextAccess(f: Fixture) {
  const hold = pause();
  const verify = f.hooks.verify;
  f.hooks.verify = async (...args) => {
    f.hooks.verify = verify;
    await hold.wait();
    return verify(...args);
  };
  return hold;
}

test("[control:b18-mcp-replay] replay readable pointers in order and release the SDK stream on cancel or abort", () =>
  withMcp(async (f) => {
    const { token, participant, remove } = await member(f);
    const id = await f.open(token);
    const get = (cursor?: string, signal?: AbortSignal) =>
      f.get(id, cursor, token, signal);
    const root = await f.message();
    const thread = f.thread(root.m);
    const message = { t: "message.updated", m: root.m };
    const cursor = { t: "read_cursor.updated", p: participant };
    await f.subscribe(id, [inbox, f.feed, thread], token);
    await f.burst(message);
    await f.burst(cursor);
    const resumed = stream(await get("2"));
    await pointer(resumed, 3, thread);
    await pointer(resumed, 4, inbox);
    expect((await get()).status).toBe(409);
    await f.burst(cursor);
    await pointer(resumed, 5, inbox);
    await resumed.cancel("switch");
    for (const last of [undefined, ""]) {
      const reader = stream(await get(last));
      await pointer(reader, 2, f.feed);
      await pointer(reader, 3, thread);
      await pointer(reader, 5, inbox);
      await reader.cancel();
    }
    for (const value of ["abc", "-1", "6"]) {
      const bad = await get(value);
      expect(bad.status).toBe(400);
      expect(await bad.json()).toMatchObject({
        error: { message: "Invalid event ID format" },
      });
    }
    const abort = new AbortController();
    const live = stream(await get("5", abort.signal));
    abort.abort();
    const next = stream(await get("5"));
    expect((await live.read()).done).toBe(true);
    await next.cancel();
    const hold = pauseNextAccess(f);
    const early = new AbortController();
    const pending = get(undefined, early.signal);
    await hold.entered;
    early.abort();
    hold.release();
    const aborted = stream(await pending);
    const restored = stream(await get("3"));
    expect((await aborted.read()).done).toBe(true);
    await pointer(restored, 5, inbox);
    await restored.cancel();
    f.hooks.verify = async () => ({
      ok: false,
      error: { _tag: "StorageUnavailable", reason: "offline" },
    });
    expect((await get()).status).toBe(500);
    f.hooks.verify = verifyRealtimeAccess;
    await remove();
    const restricted = stream(await get());
    await pointer(restricted, 5, inbox);
    await f.burst(cursor);
    await pointer(restricted, 6, inbox);
    await restricted.cancel();
    await f.post(id, rpc("resources/unsubscribe", { uri: inbox }), token);
    await f.subscribe(id, [inbox], token);
    const empty = stream(await get());
    await f.burst(cursor);
    await pointer(empty, 7, inbox);
    await empty.cancel();
  }));

test("[control:b18-mcp-replay-race] two pointers stored during a replay arrive once in 50 interleavings", () =>
  withMcp(async (f) => {
    const id = await f.open();
    await f.subscribe(id, [inbox, f.feed]);
    let cursor = 0;
    const read = { t: "read_cursor.updated", p: f.owner };
    for (let run = 0; run < 50; run++) {
      await f.burst(read);
      const hold = pauseNextAccess(f);
      const pending = f.get(id, String(cursor));
      await hold.entered;
      if (run % 3 === 1) await Promise.resolve();
      if (run % 3 === 2)
        await new Promise<void>((resolve) => setImmediate(resolve));
      await f.burst();
      hold.release();
      const reader = stream(await pending);
      await pointer(reader, ++cursor, inbox);
      await pointer(reader, ++cursor, inbox);
      await pointer(reader, ++cursor, f.feed);
      await f.burst(read);
      await pointer(reader, ++cursor, inbox);
      await reader.cancel();
    }
    const gap = pause();
    let stored = 0;
    const transport = new Transport({
      enableJsonResponse: true,
      sessionIdGenerator: () => "probe",
      eventStore: {
        storeEvent: async () => String(++stored),
        getStreamIdForEventId: async () => "_GET_stream",
        async replayEventsAfter() {
          expect(stored).toBe(0);
          await gap.wait();
          return "_GET_stream";
        },
      },
    });
    const server = new Server(
      { name: "probe", version: "1" },
      { capabilities: { resources: {} } },
    );
    await server.connect(transport);
    try {
      const headers = new Headers({
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      });
      const url = "http://localhost/mcp";
      await transport.handleRequest(
        new Request(url, { method: "POST", headers }),
        {
          parsedBody: rpc("initialize", {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "a", version: "1" },
          }),
        },
      );
      headers.set("mcp-session-id", "probe");
      headers.set("last-event-id", "0");
      const pending = transport.handleRequest(new Request(url, { headers }));
      await gap.entered;
      await server.sendResourceUpdated({ uri: inbox });
      gap.release();
      const reader = stream(await pending);
      await server.sendResourceUpdated({ uri: f.feed });
      await pointer(reader, 2, f.feed);
      await reader.cancel();
    } finally {
      await server.close();
    }
  }));
