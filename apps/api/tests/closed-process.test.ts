import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { REPO_ROOT, RUNTIME_URL } from "../../../packages/db/tests/test-env";
import { closeThisProcess } from "../src/close-process";
import { PROBE_ANSWER } from "./closed-process-probe";

test("[control:api-closed-refusal] a kernel that refuses the call gives a reason, and a different system does not get the call", () => {
  const calls: (readonly [number, number])[] = [];
  const kernel = (answer: number) => (option: number, value: number) => {
    calls.push([option, value]);
    return answer;
  };
  expect(closeThisProcess("linux", kernel(-1))).toEqual({
    ok: false,
    error:
      "The API could not close itself for its own child processes, so it does not start.",
  });
  expect(calls).toHaveLength(1);
  expect(closeThisProcess("linux", kernel(0)).ok).toBe(true);
  expect(calls).toHaveLength(2);
  expect(closeThisProcess("darwin", kernel(-1)).ok).toBe(true);
  expect(calls).toHaveLength(2);
});

test.skipIf(process.platform !== "linux")(
  "[control:api-closed-process] a child of the real API reads no setting, no open file and no memory of the API",
  async () => {
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    const origin = `http://127.0.0.1:${port}`;
    const api = Bun.spawn(
      [
        process.execPath,
        "--preload",
        join(import.meta.dir, "closed-process-probe.ts"),
        "apps/api/src/main.ts",
      ],
      {
        cwd: REPO_ROOT,
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          NODE_ENV: "test",
          PORT: String(port),
          NECH_PROBE_ADDRESS: `${origin}/health`,
          DATABASE_URL: RUNTIME_URL,
          DATABASE_DIRECT_URL: RUNTIME_URL,
          NECH_PUBLIC_API_URL: origin,
          NECH_WEB_ORIGIN: origin,
          NECH_WEBSITE_ORIGIN: origin,
          NECH_REALTIME_ALLOWED_ORIGINS: origin,
          NECH_BILLING_MODE: "beta",
          NECH_BILLING_PROVIDER: "offline",
          NECH_SECRET_KEYS: `probe:${randomBytes(32).toString("base64")}`,
          NECH_SECRET_ACTIVE_KEY_ID: "probe",
          NECH_AI_OFFLINE: "1",
          SUPABASE_JWT_ISSUER: `${origin}/auth/v1`,
          SUPABASE_JWT_AUDIENCE: "authenticated",
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const timer = setTimeout(() => api.kill("SIGKILL"), 25_000);
    let text = "";
    const decoder = new TextDecoder();
    for await (const part of api.stdout) {
      text += decoder.decode(part, { stream: true });
      if (/probe:\{.*\}/.test(text)) break;
    }
    clearTimeout(timer);
    api.kill("SIGKILL");
    await api.exited;
    const answer = text.split(PROBE_ANSWER)[1];
    if (answer === undefined)
      throw new Error(`${text}\n${await new Response(api.stderr).text()}`);
    expect(JSON.parse(answer.slice(0, answer.indexOf("}") + 1))).toEqual({
      environ: true,
      openFile: true,
      memoryMap: true,
      status: false,
    });
  },
  30_000,
);
