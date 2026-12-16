import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setup } from "./cli.test";

const secret = "private-key-material";
const credential = [
  "adapters",
  "set-credential",
  "abc",
  "--purpose",
  "reply_token_key",
];
const expiresAt = "2026-12-16T12:00:00Z";
test("[control:b21-cli-secret-input] only stdin or environment can supply an adapter secret", async () => {
  const s = setup();
  const env = { NECH_ADAPTER_SECRET: secret };
  for (const invalid of [
    await s.run([...credential, "--secret", secret]),
    await s.run(credential),
    await s.run([...credential, "--secret-stdin"], undefined, { env }),
    await s.run([...credential, "--secret-stdin"], undefined, {
      input: "nech_pat_testSecret",
    }),
  ])
    expect(invalid.exit).toBe(2);
  expect(s.calls).toEqual([]);
  for (const stdin of [true, false]) {
    const result = await s.run(
      stdin ? [...credential, "--secret-stdin"] : credential,
      () => Response.json({ value: secret }),
      stdin ? { input: secret + "\r\n" } : { env },
    );
    expect(result.exit).toBe(0);
    expect(result.stdout + result.stderr).not.toContain(secret);
    expect(JSON.parse(s.calls.at(-1)?.body ?? "")).toEqual({
      purpose: "reply_token_key",
      secret,
    });
  }
  expect(readdirSync(s.HOME)).toEqual([]);
});
test("CodeOutputPerReceipt prints each fresh and subsequent receipt exactly once in the selected format", async () => {
  for (const human of [true, false])
    for (const earlier of [false, true]) {
      const s = setup();
      const code = crypto.randomUUID().replaceAll("-", "");
      const child = Bun.spawnSync(
        [
          process.execPath,
          "-e",
          `
      import {runCli} from "./src/cli.ts"
      const env=process.env
      let receipts=0
      const io={stdin:async()=>"",stdout:text=>process.stdout.write(text),stderr:text=>process.stderr.write(text)}
      const deps={fetch:async url=>{
      if(url.pathname.endsWith("/link-code")){
      receipts++
      return Response.json({code:env.CODE,expiresAt:env.EXPIRES,extra:true},{status:201})
      }
      return Response.json({})
      }}
      if(env.EARLIER==="true"&&await runCli(["whoami"],env,{...io,stdout:()=>{}},deps)!==0)process.exit(10)
      const exit=await runCli(["adapters","link-code","abc",...(env.HUMAN==="true"?[]:["--json"])],env,io,deps)
      process.exitCode=receipts===1?exit:11
      `,
        ],
        {
          cwd: join(import.meta.dir, ".."),
          env: {
            HOME: s.HOME,
            NECH_TOKEN: "nech_pat_testSecret",
            NECH_API_URL: "https://api.example.test",
            NECH_WORKSPACE_ID: "11111111-1111-4111-8111-111111111111",
            CODE: code,
            EXPIRES: expiresAt,
            EARLIER: String(earlier),
            HUMAN: String(human),
          },
        },
      );
      const result = {
        exit: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
      };
      expect(result).toEqual({
        exit: 0,
        stderr: "",
        stdout: human
          ? "code: " + code + "\nexpiresAt: " + expiresAt + "\n"
          : JSON.stringify({ code, expiresAt }) + "\n",
      });
      expect(s.files()).toEqual([]);
      for (const entry of readdirSync(s.HOME, {
        recursive: true,
        withFileTypes: true,
      }))
        if (entry.isFile())
          expect(
            readFileSync(join(entry.parentPath, entry.name), "utf8"),
          ).not.toContain(code);
    }
});
test("[control:b21-cli-redaction] diagnostics remove exact values and protected patterns from keys and values", async () => {
  const s = setup();
  const code = "q".repeat(32);
  await s.run(["adapters", "link-code", "abc"], () =>
    Response.json({ code, expiresAt }, { status: 201 }),
  );
  const values = [
    code,
    secret,
    "eyJabc.ab.cd",
    "re_12345678",
    "123456:" + "b".repeat(31),
    "/start " + "a".repeat(32),
    "whsec_abc==",
    "nech_rt_abc",
    "Bearer private",
  ];
  const message = values.join(" ");
  const result = await s.run(
    credential,
    () =>
      Response.json(
        { error: { code: "BAD", message, details: { [message]: values } } },
        { status: 400 },
      ),
    { env: { NECH_ADAPTER_SECRET: secret } },
  );
  expect(result.exit).toBe(2);
  expect(JSON.parse(result.stdout).error.message).toContain("[REDACTED]");
  for (const value of values)
    expect(result.stdout + result.stderr).not.toContain(value);
});
