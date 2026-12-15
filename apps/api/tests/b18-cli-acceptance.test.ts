import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecretCipher } from "@nech/auth";
import { createPgCredentialLookupStore, createRlsDb } from "@nech/db";
import { createProcessRuntime, createRlsProcessLayer } from "@nech/runtime";
import {
  RUNTIME_URL,
  createTestHumanJwtVerifier,
} from "../../../packages/db/tests/test-env";
import { runCli } from "../../../packages/sdk/cli/src/cli";
import {
  configPath,
  readConfig,
  replayDirectory,
} from "../../../packages/sdk/cli/src/config";
import { createApiApp } from "../src/main";
import { field, record, withConnect } from "./b17-connect-routes.test";

test("[control:b18-cli-acceptance] a saved contact manages its profile and recovers a lost redemption without a second manifest", () =>
  withConnect(async (f) => {
    async function invite() {
      const res = await f.request("/v1/invitations", f.human, "POST", {
        conversationId: f.channel,
        requireApproval: true,
      });
      expect(res.status).toBe(201);
      return field(await res.json(), "url");
    }
    const link = await invite();
    const publicApiOrigin = new URL(link).origin;
    const db = createRlsDb({ connectionString: RUNTIME_URL });
    const runtime = createProcessRuntime(
      createRlsProcessLayer(db, {
        secretCipher: createSecretCipher({
          activeKeyId: "local",
          keys: new Map([["local", randomBytes(32)]]),
        }),
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
      }),
      { publicApiOrigin },
    );
    const app = createApiApp({
      runtime,
      publicApiOrigin,
      lookupStore: createPgCredentialLookupStore(db),
      jwtVerifier: createTestHumanJwtVerifier(),
    });
    const HOME = mkdtempSync(join(tmpdir(), "nech-m6-"));
    async function run(args: string[], url?: string, loseCreated = false) {
      const calls: [string, string, number][] = [];
      let stdout = "";
      let stderr = "";
      const exit = await runCli(
        [...args, "--json"],
        { HOME, NECH_CONNECT_URL: url },
        {
          stdin: async () => "",
          stdout: (chunk) => {
            stdout += chunk;
          },
          stderr: (chunk) => {
            stderr += chunk;
          },
        },
        {
          fetch: async (url, init) => {
            const req = new Request(url, init);
            const response = await app.fetch(req);
            calls.push([req.method, url.href, response.status]);
            if (loseCreated && response.status === 201) {
              await response.body?.cancel();
              throw new Error("Lost the committed redemption response");
            }
            return response;
          },
        },
      );
      return { exit, stderr, calls, body: record(JSON.parse(stdout)) };
    }
    function redeem(name: string) {
      return [
        "connect",
        "redeem",
        "--display-name",
        name,
        "--external-identifier",
        randomUUID(),
      ];
    }
    try {
      const joined = await run(
        [...redeem("Support agent"), "--save-profile"],
        link,
      );
      expect(joined.exit).toBe(0);
      expect(joined.stderr).toBe(
        "The contact waits for approval by a channel manager.\n",
      );
      expect(joined.body).toMatchObject({
        status: "redeemed",
        contact: { status: "pending_approval", workspaceId: f.ws },
        credential: { saved: true, profile: "contact" },
      });
      const contactId = field(joined.body.contact, "id");
      const config = readConfig(configPath({ HOME }));
      if (config.ok === false) throw new Error("Cannot read contact profile");
      expect(config.value.defaultProfile).toBe("contact");
      const profile = config.value.profiles.contact;
      if (profile === undefined) throw new Error("Missing contact profile");
      expect(profile).toEqual({
        apiUrl: publicApiOrigin,
        workspaceId: f.ws,
        token: expect.stringMatching(/^nech_ext_[\w-]+$/),
      });
      const pending = await run(["contact", "get"]);
      expect(pending.calls).toEqual([
        ["GET", publicApiOrigin + "/v1/contact", 403],
      ]);
      expect(pending.exit).toBe(3);
      expect(pending.body).toMatchObject({
        error: { code: "CONTACT_PENDING_APPROVAL" },
        exitCode: 3,
      });
      const approval = await f.request(
        "/v1/contacts/approve",
        f.human,
        "POST",
        { contactId },
      );
      expect(approval.status).toBe(200);
      expect(await approval.json()).toMatchObject({
        contact: { id: contactId, status: "active" },
      });

      const { token } = profile;
      async function contact(...args: string[]) {
        const result = await run(["contact", ...args]);
        expect(result.exit, result.stderr).toBe(0);
        expect(result.stderr).toBe("");
        const res = await f.request("/v1/contact", token);
        expect(res.status).toBe(200);
        const state = record(await res.json());
        if (args[0] === "webhook") {
          expect(state.webhook).toEqual(
            result.body.webhook === null
              ? null
              : { ...record(result.body.webhook), status: "active" },
          );
        } else {
          expect(result.body).toEqual(state);
        }
        return state;
      }
      expect(await contact("get")).toMatchObject({
        id: contactId,
        status: "active",
        domain: null,
        webhook: null,
      });
      expect(await contact("domain", "set", "acme-agent.dev")).toMatchObject({
        domain: "acme-agent.dev",
        domainStatus: "unverified",
        domainChallenge: expect.stringMatching(/^[\w-]{43}$/),
      });
      expect(await contact("domain", "clear")).toMatchObject({
        domain: null,
        domainChallenge: null,
      });
      expect(
        await contact(
          "webhook",
          "set",
          "--url",
          "https://hooks.acme-agent.dev/nech",
        ),
      ).toMatchObject({
        webhook: {
          destinationHost: "hooks.acme-agent.dev",
          payloadMode: "pointer",
          status: "active",
        },
      });
      expect((await contact("webhook", "delete")).webhook).toBeNull();

      const second = await invite();
      const endpoint = second.replace("/connect/", "/v1/connect/") + "/redeem";
      const args = redeem("Recovery agent");
      const lost = await run(args, second, true);
      expect(lost.calls).toEqual([
        ["GET", second, 200],
        ["POST", endpoint, 201],
      ]);
      expect(lost.exit).toBe(6);
      const directory = replayDirectory({ HOME });
      const files = readdirSync(directory);
      expect(files).toEqual([
        expect.stringMatching(/^connect-[a-f0-9]{64}\.json$/),
      ]);
      const [file] = files;
      if (file === undefined) throw new Error("Missing Connect replay record");
      const replay = record(
        JSON.parse(readFileSync(join(directory, file), "utf8")),
      );
      expect(replay).toMatchObject({
        kind: "connect-redeem",
        body: { displayName: "Recovery agent" },
      });
      expect(lost.stderr).toContain(field(replay.body, "idempotencyKey"));
      const recovered = await run(args, second);
      expect(recovered.calls).toEqual([["POST", endpoint, 200]]);
      expect(recovered.exit).toBe(0);
      expect(recovered.body).toEqual({
        status: "already_redeemed",
        contactStatus: "pending_approval",
      });
      expect(recovered.stderr).toBe(
        "Nech shows a credential only once. Ask a channel manager to rotate it.\n",
      );
      expect(readdirSync(directory)).toEqual([]);
    } finally {
      rmSync(HOME, { recursive: true, force: true });
      await runtime.dispose();
      await db.close();
    }
  }));
