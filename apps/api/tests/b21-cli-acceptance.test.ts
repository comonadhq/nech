import type { ExitCode } from "../../../packages/sdk/cli/src/http";
import { test, expect } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecretCipher } from "@nech/auth";
import { createRlsDb, createPgCredentialLookupStore } from "@nech/db";
import { createProcessRuntime, createRlsProcessLayer } from "@nech/runtime";
import {
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import { runCli } from "../../../packages/sdk/cli/src/cli";
import { configPath } from "../../../packages/sdk/cli/src/config";
import { createApiApp } from "../src/main";
import { withConnect, field, record } from "./b17-connect-routes.test";
import { governanceAgent } from "./b19-realtime.test";
import { botToken, localTelegram } from "./b20-adapter-doors.test";

test("[control:b21-cli-acceptance] a human recovers a decision and manages policies and adapters through RLS", () =>
  withConnect(async (f) => {
    const [owner] =
      await f.admin`select user_id from public.participants where id=${f.owner}`;
    const user = field(owner, "user_id");
    const address = user + "@example.org";
    const jwt = signHumanTestJwt(user, 3600, address);
    const bot = await governanceAgent(f);
    const pending = await f.request("/v1/approvals", bot.token, "POST", {
      conversationId: f.channel,
      requiredApproverParticipantId: f.owner,
      action: "publish",
      parameters: {},
      reason: "Review",
      consequences: "Publish",
      idempotencyKey: randomUUID(),
    });
    expect(pending.status).toBe(201);
    const approval = field(await pending.json(), "approvalId");
    const db = createRlsDb({ connectionString: RUNTIME_URL });
    const secretCipher = createSecretCipher({
      activeKeyId: "local",
      keys: new Map([["local", randomBytes(32)]]),
    });
    const runtime = createProcessRuntime(
      createRlsProcessLayer(db, {
        secretCipher,
        telegram: { providerSend: localTelegram },
      }),
    );
    const app = createApiApp({
      runtime,
      secretCipher,
      adapterDb: db,
      realtimeBroker: f.realtimeBroker,
      lookupStore: createPgCredentialLookupStore(db),
      jwtVerifier: createTestHumanJwtVerifier(),
    });
    const HOME = mkdtempSync(join(tmpdir(), "nech-m7-"));
    const secret = randomUUID();
    const history: string[] = [];
    const statuses: number[] = [];
    async function run(
      command: string,
      input = "",
      exit: ExitCode = 0,
      lose = false,
    ) {
      let stdout = "",
        stderr = "";
      const controller = new AbortController();
      const actual = await runCli(
        [...command.split(" "), "--json"],
        { HOME },
        {
          stdin: async () => input,
          stderr: (s) => {
            stderr += s;
          },
          stdout: (s) => {
            stdout += s;
            if (command === "watch --once") controller.abort();
          },
        },
        {
          signal: controller.signal,
          fetch: async (url, init) => {
            const response = await app.fetch(new Request(url, init));
            statuses.push(response.status);
            if (lose && response.ok) {
              await response.body?.cancel();
              controller.abort();
              throw Error("Lost response");
            }
            return response;
          },
        },
      );
      expect(actual, command + " " + stderr).toBe(exit);
      history.push(stderr);
      if (!command.startsWith("adapters link-code")) history.push(stdout);
      return record(JSON.parse(stdout.trim().split("\n")[0] ?? ""));
    }
    try {
      await f.admin`insert into auth.users(id,email,email_confirmed_at,confirmation_sent_at) values(${user},${address},now(),now())`;
      await run(
        "auth login --api-url https://api.example.test --workspace " +
          f.ws +
          " --token-stdin",
        jwt,
      );
      await run("whoami");
      await run("approvals list");
      expect((await run("approvals get " + approval)).approvalId).toBe(
        approval,
      );
      const key = randomUUID();
      await run(
        "approvals decide " +
          approval +
          " --decision approve --idempotency-key " +
          key,
        "",
        130,
        true,
      );
      expect((await run("replay " + key)).replayed).toBe(true);
      const file = join(HOME, "input.json");
      writeFileSync(
        file,
        JSON.stringify({ wakeMode: "mentions_and_requests" }),
      );
      const set =
        "policies set --scope workspace --expected-version 0 --rules-json " +
        file;
      await run(set);
      await run(set, "", 5);
      await run("policies effective --conversation " + f.channel);
      await run("deliveries held");
      async function adapter(kind: string, settings: object) {
        writeFileSync(
          file,
          JSON.stringify({ displayName: "Team", ...settings }),
        );
        return field(
          await run(
            "adapters set --kind " +
              kind +
              " --expected-version 0 --settings-json " +
              file,
          ),
          "adapterId",
        );
      }
      const email = await adapter("email", {
        emailFrom: "team@example.org",
        emailReplyDomain: "example.org",
      });
      await run(
        "adapters set-credential " +
          email +
          " --purpose resend_api_key --secret-stdin",
        secret,
      );
      await run("adapters available");
      const binding = field(
        await run("adapters bind-email " + email + " --email " + address),
        "bindingId",
      );
      const telegram = await adapter("telegram", {
        telegramBotUsername: "team_bot",
      });
      const token = botToken();
      await run(
        "adapters set-credential " +
          telegram +
          " --purpose telegram_bot_token --secret-stdin",
        token,
      );
      const code = field(await run("adapters link-code " + telegram), "code");
      await run("adapters mine");
      await run("adapters revoke-mine " + binding);
      expect((await run("watch --once")).event).toBe("ready");
      expect(statuses.slice(-2)).toEqual([201, 200]);
      for (const value of [secret, token, code, jwt])
        expect(history.join("")).not.toContain(value);
      for (const entry of readdirSync(HOME, {
        recursive: true,
        withFileTypes: true,
      })) {
        if (!entry.isFile()) continue;
        const path = join(entry.parentPath, entry.name);
        const bytes = readFileSync(path, "utf8");
        expect(bytes).not.toContain(secret);
        expect(bytes).not.toContain(code);
        expect(bytes.includes(jwt)).toBe(path === configPath({ HOME }));
      }
    } finally {
      rmSync(HOME, { recursive: true, force: true });
      await runtime.dispose();
      await db.close();
      await f.admin`delete from auth.users where id=${user}`;
    }
  }));
