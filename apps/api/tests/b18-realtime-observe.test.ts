import { expect, test } from "bun:test";
import { verifyRealtimeAccess } from "@nech/db";
import { inbox, pointer, stream, withMcp } from "./b18-mcp-sessions.test";
import { field } from "./b17-connect-routes.test";

test("[control:b18-realtime-observe] SSE and MCP share one listener and five verification slots", () =>
  withMcp(async (f) => {
    const listeners = () => f.admin<
      { pid: number; application_name: string }[]
    >`
   select pid,application_name from pg_stat_activity where usename='nech_runtime' and datname=current_database() and query ilike 'listen%nech_realtime%'`;
    const before = await listeners();
    const events: string[] = [];
    const lifecycle: string[] = [];
    const reconnected = Promise.withResolvers<void>();
    const stop = f.broker.observe({
      onNotification: (event) => events.push(event.t),
    });
    f.broker.observe({
      onNotification: () => {},
      onListen: ({ reconnect }) => {
        lifecycle.push(reconnect ? "again" : "first");
        if (reconnect) reconnected.resolve();
      },
      onClose: () => lifecycle.push("closed"),
    });
    expect(await f.broker.start()).toEqual({ ok: true, value: undefined });
    const openSse = async () => {
      const ticket = field(
        await (
          await f.request("/v1/realtime/tickets", f.human, "POST", {})
        ).json(),
        "ticket",
      );
      const reader = stream(
        await f.broker.handleStreamRequest(
          new Request("http://localhost/v1/realtime/events", {
            headers: {
              authorization: "Bearer " + ticket,
              "x-nech-workspace-id": f.ws,
            },
          }),
        ),
      );
      const read = async () =>
        new TextDecoder().decode((await reader.read()).value);
      expect(await read()).toContain("event: ready");
      expect(await read()).toContain("event: resync");
      return { reader, read };
    };
    const openMcp = async () => {
      const id = await f.open();
      await f.subscribe(id, [inbox]);
      return stream(await f.get(id));
    };
    const sse = await openSse();
    const mcp = await openMcp();
    const after = await listeners();
    expect(after.length).toBe(before.length + 1);
    const own = after.find((row) => row.application_name === "b18-" + f.ws);
    if (!own) throw new Error("test listener missing");
    f.broker.injectNotification("invalid");
    f.notify();
    expect(await sse.read()).toContain("event: conversation.updated");
    await pointer(mcp, 1, inbox);
    stop();
    f.notify();
    expect(await sse.read()).toContain("event: conversation.updated");
    await pointer(mcp, 2, inbox);
    expect(events).toEqual(["conversation.updated"]);
    await f.admin`select pg_terminate_backend(pid) from pg_stat_activity where pid=${own.pid} and application_name=${own.application_name}`;
    await reconnected.promise;
    expect(lifecycle).toEqual(["first", "closed", "again"]);
    expect(await sse.read()).toContain("listener_reconnected");
    await pointer(mcp, 3, inbox);
    const streams = [sse],
      sessions = [mcp];
    for (let i = 0; i < 4; i++) {
      streams.push(await openSse());
      sessions.push(await openMcp());
    }
    const release = Promise.withResolvers<void>();
    const full = Promise.withResolvers<void>();
    let inFlight = 0,
      peak = 0;
    const beforeBurst = f.hooks.checks;
    f.hooks.verify = async (...args) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      if (inFlight === 5) full.resolve();
      await release.promise;
      const result = await verifyRealtimeAccess(...args);
      inFlight--;
      return result;
    };
    f.notify();
    await full.promise;
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(inFlight).toBe(5);
    release.resolve();
    for (const s of streams)
      expect(await s.read()).toContain("event: conversation.updated");
    for (const [i, reader] of sessions.entries())
      await pointer(reader, i === 0 ? 4 : 1, inbox);
    expect(f.hooks.checks - beforeBurst).toBeGreaterThanOrEqual(10);
    expect(peak).toBe(5);
    expect(f.broker.getStats().peakConcurrentVerifies).toBe(5);
    for (const s of streams) await s.reader.cancel();
    for (const reader of sessions) await reader.cancel();
  }));
