import { planRefresh } from "../src/lib/realtime-refresh";
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { watchEvents } from "../../../packages/sdk/cli/src/sse";
import {
  createSseParser,
  parseRealtimeEventFrame,
} from "../src/lib/realtime-client";

test("[control:b21-web-governance-frames] web reads governance updates and the CLI prints each JSON line", async () => {
  const workspaceId = randomUUID(),
    conversationId = randomUUID();
  const frames = [
    {
      event: "approval.updated",
      data: { workspaceId, conversationId, approvalId: randomUUID() },
    },
    { event: "policy.updated", data: { workspaceId, scope: "workspace" } },
    {
      event: "policy.updated",
      data: { workspaceId, scope: "participant", participantId: randomUUID() },
    },
    {
      event: "policy.updated",
      data: { workspaceId, scope: "conversation", conversationId },
    },
    { event: "resync", data: { reason: "connected" } },
  ] as const;
  const wire = frames
    .map(
      ({ event, data }) =>
        "event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n",
    )
    .join("");
  const parser = createSseParser();
  const parsed = parser.feed(new TextEncoder().encode(wire));
  expect(parsed.map(parseRealtimeEventFrame)).toEqual([
    { type: "approval.updated", ...frames[0].data },
    { type: "policy.updated", ...frames[1].data },
    { type: "policy.updated", ...frames[2].data },
    { type: "policy.updated", ...frames[3].data },
    { type: "resync", reason: "connected" },
  ]);
  for (const frame of parsed) {
    const event = parseRealtimeEventFrame(frame);
    if (!event) throw Error("Missing event");
    if (event.type === "approval.updated")
      expect(planRefresh(event, event)).toEqual([
        "approvals",
        "approval-cards",
        "approval-detail",
      ]);
    if (event.type === "policy.updated")
      expect(planRefresh(event, {})).toEqual([
        "governance",
        "effective-policy",
        "held-wakes",
      ]);
    if (event.type !== "resync")
      expect(
        parseRealtimeEventFrame({
          ...frame,
          data: frame.data.replace(workspaceId, "bad"),
        }),
      ).toBeUndefined();
  }
  const signal = new AbortController().signal;
  const stdout: string[] = [],
    stderr: string[] = [];
  const receivedAt = "2026-12-15T12:00:00.000Z";
  const exit = await watchEvents(
    {
      auth: {
        apiUrl: new URL("https://api.example.test"),
        workspaceId,
        token: "nech_pat_fixture",
        sources: { apiUrl: "env", workspaceId: "env", token: "env" },
      },
      signal,
      json: true,
      idempotencyKey: randomUUID(),
      replayDir: "",
      io: {
        stdin: async () => "",
        stdout: (line) => stdout.push(line),
        stderr: (line) => stderr.push(line),
      },
      now: () => new Date(receivedAt),
      fetch: async () =>
        new Response(wire, {
          headers: { "content-type": "text/event-stream" },
        }),
      sleep: async () => {
        throw Error("unexpected reconnect");
      },
    },
    { conversationId: null, once: true },
    signal,
  );
  expect(exit).toBe(0);
  expect(stderr).toEqual([]);
  expect(stdout).toEqual(
    frames.map((frame) => JSON.stringify({ ...frame, receivedAt }) + "\n"),
  );
});
