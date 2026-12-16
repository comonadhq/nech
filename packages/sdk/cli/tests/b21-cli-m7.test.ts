import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setup } from "./cli.test";

const id = "11111111-1111-4111-8111-111111111111";
const key = "--idempotency-key first";
test("[control:b21-cli-path-params] path segments are encoded once and never enter the body or query", async () => {
  const s = setup();
  for (const value of [
    undefined,
    "",
    ".",
    "..",
    "a\u0000",
    "\u007f",
    "x".repeat(257),
  ]) {
    const result = await s.run([
      "adapters",
      "bindings",
      ...(value === undefined ? [] : [value]),
    ]);
    expect(result.exit).toBe(2);
    expect(result.stderr).toBe("Invalid path parameter adapterId\n");
  }
  expect(s.calls).toEqual([]);
  await s.run(["adapters", "bindings", "a/b"]);
  await s.run(["adapters", "revoke-mine", "a/b"]);
  expect(
    s.calls.map(({ url, body }) => [url.pathname + url.search, body]),
  ).toEqual([
    ["/v1/adapters/a%2Fb/bindings", ""],
    ["/v1/me/adapter-bindings/a%2Fb/revoke", "{}"],
  ]);
});
test("[control:b21-cli-json-payload] object files preserve nested members and reject other values", async () => {
  const s = setup();
  const file = join(s.HOME, "value.json");
  const nested = { level: { items: [true, null] } };
  for (const [field, command] of Object.entries({
    parameters: "approvals consume a --action send",
    rules: "policies set --scope workspace --expected-version 0",
    settings: "adapters set --kind email --expected-version 0",
  })) {
    const args = [...command.split(" "), "--" + field + "-json", file];
    const before = s.calls.length;
    for (const text of ["[]", "1", "null", "{"]) {
      writeFileSync(file, text);
      expect((await s.run(args)).exit).toBe(2);
    }
    expect(s.calls).toHaveLength(before);
    writeFileSync(file, JSON.stringify(nested));
    expect((await s.run(args)).exit).toBe(0);
    expect(JSON.parse(s.calls.at(-1)?.body ?? "")[field]).toEqual(nested);
  }
  for (const scope of [
    "workspace --participant-id a",
    "channel --request-id a",
    "participant",
    "request --conversation-id a",
    "unknown",
  ]) {
    expect(
      (
        await s.run([
          ...("policies set --scope " + scope).split(" "),
          "--expected-version",
          "0",
          "--rules-json",
          file,
        ])
      ).exit,
    ).toBe(2);
  }
  expect(s.calls).toHaveLength(3);
});
test("[control:b21-cli-m7-commands] all governance and adapter commands send the expected request", async () => {
  const s = setup();
  const file = join(s.HOME, "data.json");
  writeFileSync(file, "{}");
  const conversationId = id,
    approvalId = id,
    adapterId = id,
    connectionId = id,
    idempotencyKey = "first",
    action = "send",
    parameters = {};
  const cases: readonly [string, string, object?][] = [
    [
      `approvals request --conversation ${id} --required-approver-participant-id ${id} --action send --parameters-json ${file} --reason test --consequences public ${key}`,
      "approvals",
      {
        conversationId,
        requiredApproverParticipantId: id,
        action,
        parameters,
        reason: "test",
        consequences: "public",
        idempotencyKey,
      },
    ],
    [`approvals get ${id}`, "approvals/get?approvalId=" + id],
    ["approvals list", "approvals"],
    [
      `approvals consume ${id} --action send --parameters-json ${file} ${key}`,
      "approvals/consume",
      { approvalId, action, parameters, idempotencyKey },
    ],
    ["approvals cancel " + id, "approvals/cancel", { approvalId }],
    [
      `approvals decide ${id} --decision approve ${key}`,
      "approvals/decide",
      { approvalId, decision: "approve", idempotencyKey },
    ],
    ["policies list", "policies"],
    [
      `policies set --scope channel --conversation-id ${id} --expected-version 0 --rules-json ${file}`,
      "policies",
      {
        target: { scope: "channel", conversationId },
        expectedVersion: 0,
        rules: {},
      },
    ],
    [
      "policies effective --conversation " + id,
      "policies/effective?conversationId=" + id,
    ],
    ["deliveries held", "deliveries/held"],
    [
      `deliveries release-held --conversation ${id} --connection-id ${id}`,
      "deliveries/release-held",
      { conversationId, connectionId },
    ],
    ["adapters list", "adapters"],
    ["adapters available", "me/adapters"],
    [
      `adapters set --kind email --expected-version 0 --settings-json ${file}`,
      "adapters",
      { adapterId: null, kind: "email", expectedVersion: 0, settings: {} },
    ],
    [
      `adapters set-credential ${id} --purpose reply_token_key --secret-stdin`,
      `adapters/${adapterId}/credentials`,
      { purpose: "reply_token_key", secret: "hello" },
    ],
    ["adapters bindings " + id, `adapters/${id}/bindings`],
    ["adapters revoke-binding " + id, `adapter-bindings/${id}/revoke`, {}],
    ["adapters mine", "me/adapter-bindings"],
    [
      `adapters bind-email ${id} --email a@example.org`,
      `me/adapters/${id}/email-binding`,
      { email: "a@example.org" },
    ],
    ["adapters link-code " + id, `me/adapters/${id}/link-code`, {}],
    ["adapters revoke-mine " + id, `me/adapter-bindings/${id}/revoke`, {}],
  ];
  for (const [command, path, body] of cases) {
    const result = await s.run(command.split(" "), () =>
      Response.json(
        { code: "c".repeat(32), expiresAt: "2026-12-16T12:00:00Z" },
        { status: 201 },
      ),
    );
    expect(result.exit, command).toBe(0);
    const call = s.calls.at(-1);
    expect(call?.method).toBe(body ? "POST" : "GET");
    expect(call?.url.href).toBe("https://api.example.test/v1/" + path);
    expect(call?.body ? JSON.parse(call.body) : undefined).toEqual(body);
  }
  expect(s.calls).toHaveLength(21);
  expect(s.files()).toEqual([]);
});
test("[control:b21-cli-replay] only keyed writes can repeat after an ambiguous failure", async () => {
  const s = setup();
  const lost = () => {
    throw Error("lost");
  };
  expect(
    (
      await s.run(
        ("approvals decide a --decision approve " + key).split(" "),
        lost,
      )
    ).exit,
  ).toBe(6);
  expect(JSON.parse(s.bytes()).path).toBe("/v1/approvals/decide");
  expect((await s.run(["replay", "first"])).exit).toBe(0);
  expect(s.calls.map((c) => JSON.parse(c.body))).toEqual(
    Array(4).fill({
      approvalId: "a",
      decision: "approve",
      idempotencyKey: "first",
    }),
  );
  const file = join(s.HOME, "rules.json");
  writeFileSync(file, "{}");
  for (const command of [
    "approvals cancel a",
    "policies set --scope workspace --expected-version 0 --rules-json " + file,
    "adapters link-code a",
  ]) {
    const before = s.calls.length;
    expect((await s.run(command.split(" "), lost)).exit).toBe(6);
    expect(s.calls).toHaveLength(before + 1);
    expect(s.files()).toEqual([]);
  }
});
