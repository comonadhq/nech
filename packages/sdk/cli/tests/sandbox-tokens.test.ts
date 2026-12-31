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
