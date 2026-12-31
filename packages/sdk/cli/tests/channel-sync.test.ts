import { expect, test } from "bun:test";
import { setup } from "./cli.test";

const id = "11111111-1111-4111-8111-111111111111";
test("[control:sync-cli] only --no-sync adds false and a secret stays out of replay and errors", async () => {
  const { run, calls, files } = setup();
  for (const flags of [[], ["--no-sync"]]) {
    await run(
      [
        "messages",
        "send",
        "--conversation",
        id,
        "--text",
        "Invoice",
        "--idempotency-key",
        "invoice",
        ...flags,
      ],
      () => Response.json({ id }, { status: 201 }),
    );
    expect(JSON.parse(calls.at(-1)?.body ?? "{}").syncExternal).toBe(
      flags.length ? false : undefined,
    );
  }
  const secret = "temporary-only-fixture";
  const args = [
    "sync",
    "set-credentials",
    id,
    "--credential-kind",
    "webhook_secret",
  ];
  expect((await run([...args, "--secret", secret])).exit).toBe(2);
  const response = await run(
    [...args, "--secret-stdin"],
    () =>
      Response.json(
        { error: { code: "FORBIDDEN", message: secret } },
        { status: 403 },
      ),
    { input: secret },
  );
  expect(response.stderr + response.stdout).not.toContain(secret);
  expect(files()).toHaveLength(0);
});
