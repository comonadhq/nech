import { test, expect } from "bun:test";
import { parseA2aRequest, buildAgentCard } from "../src";
test("[control:b20-protocol-a2a] checks the card, methods, part and UTF-8 limits", () => {
  const card = buildAgentCard("https://nech.test/tenant");
  expect(card.url).toBe("https://nech.test/a2a");
  expect(card.protocolVersion).toBe("0.3.0");
  expect(card.skills).toHaveLength(2);
  expect(card.securitySchemes.bearer.scheme).toBe("bearer");
  const rpc = { jsonrpc: "2.0", id: 7 };
  function send(parts: unknown[], keys = 0) {
    return JSON.stringify({
      ...rpc,
      method: "message/send",
      params: {
        message: {
          kind: "message",
          role: "user",
          messageId: "m",
          parts,
          metadata: Object.fromEntries(
            Array.from({ length: keys }, (_, i) => [i, true]),
          ),
        },
      },
    });
  }
  const part = { kind: "text", text: "a".repeat(1000) };
  const exact = send(Array(16).fill(part), 32);
  expect(parseA2aRequest(exact.padEnd(65536)).ok).toBe(true);
  for (const raw of [
    send(Array(17).fill({ kind: "data", data: {} })),
    send([part], 33),
    send([{ kind: "text", text: "a".repeat(16001) }]),
    send([{ kind: "data", data: { x: "é".repeat(33000) } }]),
    send([]),
  ])
    expect(parseA2aRequest(raw).ok).toBe(false);
  for (const [body, code] of [
    [send([{ kind: "file" }]), -32005],
    ["{", -32700],
    ["{}", -32600],
    [JSON.stringify({ ...rpc, method: "unknown" }), -32601],
  ] as const) {
    const result = parseA2aRequest(body);
    expect(!result.ok && result.error.code).toBe(code);
  }
  for (const method of [
    "tasks/get",
    "tasks/cancel",
    "agent/getAuthenticatedExtendedCard",
  ] as const) {
    const result = parseA2aRequest(
      JSON.stringify({ ...rpc, method, params: { id: "t" } }),
    );
    const expected =
      method === "tasks/get"
        ? { method, id: 7, taskId: "t", historyLength: 20 }
        : method === "tasks/cancel"
          ? { method, id: 7, taskId: "t" }
          : { method, id: 7 };
    expect(result).toEqual({ ok: true, value: expected });
  }
});
