import { expect, test, describe } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../src/cli";

const token = "nech_pat_echo";
const id = "11111111-1111-4111-8111-111111111111";
async function watch(
  responses: (Response | Error)[],
  once = false,
  stop = false,
) {
  const HOME = mkdtempSync(join(tmpdir(), "watch-"));
  const controller = new AbortController();
  const delays: number[] = [];
  const calls: Request[] = [];
  let stdout = "",
    stderr = "";
  try {
    const exit = await runCli(
      ["watch", "--conversation", id, "--json", ...(once ? ["--once"] : [])],
      {
        HOME,
        NECH_TOKEN: token,
        NECH_API_URL: "https://api.example.test",
        NECH_WORKSPACE_ID: id,
      },
      {
        stdin: async () => "",
        stdout: (s) => {
          stdout += s;
        },
        stderr: (s) => {
          stderr += s;
        },
      },
      {
        signal: controller.signal,
        now: () => new Date(0),
        fetch: async (url, init) => {
          calls.push(new Request(url, init));
          const res = responses.shift();
          if (!res) {
            controller.abort();
            throw new Error("Unexpected fetch");
          }
          if (res instanceof Error) throw res;
          return res;
        },
        sleep: async (ms, signal) => {
          delays.push(ms);
          if (stop) {
            controller.abort();
            signal.throwIfAborted();
          }
        },
      },
    );
    expect(stdout + stderr).not.toContain(token);
    return {
      exit,
      lines: stdout
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
      stderr,
      delays,
      calls,
    };
  } finally {
    rmSync(HOME, { recursive: true, force: true });
  }
}
function frame(event: string) {
  return `event: ${event}\ndata: {}\n\n`;
}
describe("[control:b16-cli-watch] streaming, retry and terminal precedence", () => {
  test("handles split UTF-8, comments, multiline data, resync and clean EOF", async () => {
    const bytes = new TextEncoder().encode(
      ': heartbeat\r\nevent: ready\r\ndata: {\r\ndata: "value":"🌍"}\r\n\r\n' +
        frame("resync") +
        frame("memory.updated"),
    );
    const res = await watch(
      [
        new Response(
          new ReadableStream({
            start(c) {
              for (const byte of bytes) c.enqueue(Uint8Array.of(byte));
              c.close();
            },
          }),
        ),
      ],
      true,
    );
    expect(res.exit).toBe(0);
    expect(res.lines).toEqual(
      ["ready", "resync", "memory.updated"].map((event) => ({
        event,
        receivedAt: new Date(0).toISOString(),
        data: event === "ready" ? { value: "🌍" } : {},
      })),
    );
    expect(res.calls[0]?.url).toBe(
      "https://api.example.test/v1/realtime/events?conversationId=" + id,
    );
    expect(Object.fromEntries(res.calls[0]?.headers ?? [])).toEqual({
      accept: "text/event-stream",
      authorization: "Bearer " + token,
      "x-nech-workspace-id": id,
    });
  });
  test("revoked ends delivery before once or later frames", async () => {
    for (const once of [true, false]) {
      const res = await watch(
        [
          new Response(
            'event: revoked\ndata: {"token":"' +
              token +
              '"}\n\n' +
              frame("ready"),
          ),
        ],
        once,
      );
      expect(res.exit).toBe(3);
      expect(res.lines).toEqual([
        {
          event: "revoked",
          data: { token: "[REDACTED]" },
          receivedAt: new Date(0).toISOString(),
        },
      ]);
      expect(res.calls).toHaveLength(1);
    }
  });
  test("stops immediately on HTTP denials and redirects", async () => {
    for (const status of [400, 401, 403, 302]) {
      const res = await watch([new Response("", { status })], true);
      expect(res.exit).toBe(status === 400 ? 2 : 3);
      expect(res.delays).toEqual([]);
      expect(res.calls).toHaveLength(1);
    }
  });
  test("honors Retry-After and resets bounded reconnects at ready", async () => {
    const retry = (status: number, n: string) =>
      new Response("", { status, headers: { "Retry-After": n } });
    const res = await watch([
      retry(429, "5"),
      retry(503, "100"),
      new Error("lost"),
      new Response(""),
      new Response(frame("shutdown")),
      new Response(frame("ready")),
      new Response("", { status: 403 }),
    ]);
    expect(res.delays).toEqual([5000, 60000, 1000, 2000, 4000, 1000]);
    expect(res.exit).toBe(3);
    expect(res.calls).toHaveLength(7);
    const once = await watch(
      [new Error("lost"), new Response(frame("shutdown"))],
      true,
    );
    expect(once.exit).toBe(0);
    expect(once.delays).toEqual([1000]);
  });
  test("aborts backoff cleanly", async () => {
    const result = await watch([new Error("lost")], false, true);
    expect(result.exit).toBe(0);
    expect(result.delays).toEqual([1000]);
    expect(result.calls).toHaveLength(1);
  });
});

test("a stream cleanup failure cannot override a revoked frame", async () => {
  const res = await watch(
    [
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(frame("revoked")));
          },
          cancel() {
            throw new Error("connection closed");
          },
        }),
      ),
    ],
    true,
  );
  expect(res.exit).toBe(3);
  expect(res.calls).toHaveLength(1);
  expect(res.delays).toEqual([]);
});

test("signals during channel discovery stop watch cleanly before opening the stream", async () => {
  const HOME = mkdtempSync(join(tmpdir(), "watch-stop-"));
  const controller = new AbortController();
  const paths: string[] = [];
  let output = "";
  try {
    const exit = await runCli(
      ["watch", "--conversation", "#general"],
      {
        HOME,
        NECH_TOKEN: token,
        NECH_WORKSPACE_ID: id,
        NECH_API_URL: "https://api.example.test",
      },
      {
        stdin: async () => "",
        stdout: (s) => {
          output += s;
        },
        stderr: (s) => {
          output += s;
        },
      },
      {
        signal: controller.signal,
        fetch: async (url) => {
          paths.push(url.pathname);
          controller.abort();
          throw new Error("Stopped");
        },
      },
    );
    expect(exit).toBe(0);
    expect(paths).toEqual(["/v1/workspace-shell"]);
    expect(output).toBe("");
  } finally {
    rmSync(HOME, { recursive: true, force: true });
  }
});
test("caps reconnect delay at thirty seconds and follows the minimum Retry-After", async () => {
  const res = await watch([
    new Response("", { status: 503, headers: { "retry-after": "0" } }),
    ...Array.from({ length: 7 }, () => new Response("")),
    new Response("", { status: 401 }),
  ]);
  expect(res.exit).toBe(3);
  expect(res.delays).toEqual([
    1000, 1000, 2000, 4000, 8000, 16000, 30000, 30000,
  ]);
});
test("parses CR-only line endings including revoked frames and split CRLF chunks", async () => {
  const res = await watch([new Response("event: revoked\r\r")], true);
  expect(res.exit).toBe(3);
  expect(res.lines).toEqual([
    {
      event: "revoked",
      data: "",
      receivedAt: new Date(0).toISOString(),
    },
  ]);

  const chunks = [
    "data: first\r",
    "\ndata: second\r\r",
    "event: revoked\r",
    "\r",
  ];
  const split = await watch(
    [
      new Response(
        new ReadableStream({
          start(c) {
            const encoder = new TextEncoder();
            for (const chunk of chunks) c.enqueue(encoder.encode(chunk));
            c.close();
          },
        }),
      ),
    ],
    true,
  );
  expect(split.exit).toBe(3);
  expect(split.lines).toEqual([
    {
      event: "message",
      data: "first\nsecond",
      receivedAt: new Date(0).toISOString(),
    },
    {
      event: "revoked",
      data: "",
      receivedAt: new Date(0).toISOString(),
    },
  ]);
});
