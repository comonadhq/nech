import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  statSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../src/cli";
import { readConfig, resolveAuth, saveConfig } from "../src/config";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
const token = "nech_pat_syntheticLogin";
const workspaceId = "aaaa1111-2222-4333-8444-123456789abc";
const apiUrl = "https://api.example.test";
const config = {
  version: 1,
  defaultProfile: "main",
  profiles: { main: { apiUrl, token, workspaceId } },
} satisfies Parameters<typeof saveConfig>[1];
function fixture() {
  const HOME = mkdtempSync(join(tmpdir(), "nech-auth-"));
  roots.push(HOME);
  const path = join(HOME, ".config/nech/config.json");
  const calls: URL[] = [];
  let stdout = "",
    stderr = "";
  async function run(
    args: string[],
    env: Record<string, string> = {},
    input = token,
    status = 200,
  ) {
    stdout = "";
    stderr = "";
    return runCli(
      [...args, "--json"],
      { HOME, ...env },
      {
        stdin: async () => input,
        stdout: (s) => {
          stdout += s;
        },
        stderr: (s) => {
          stderr += s;
        },
      },
      {
        fetch: async (url, init) => {
          calls.push(url);
          expect(init.redirect).toBe("manual");
          return Response.json({ workspaceId }, { status });
        },
      },
    );
  }
  return { run, calls, path, output: () => ({ stdout, stderr }) };
}

describe("[control:b16-cli-auth] credentials belong to a checked profile and origin", () => {
  test("selects each field from flags, env or an owner-only file", () => {
    const { path } = fixture();
    saveConfig(path, config);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(join(path, "..")).mode & 0o777).toBe(0o700);
    expect(
      resolveAuth(
        { workspace: workspaceId },
        { NECH_API_URL: apiUrl + "/api", NECH_WORKSPACE_ID: "other" },
        readConfig(path),
      ),
    ).toEqual({
      ok: true,
      value: {
        apiUrl: new URL(apiUrl + "/api"),
        workspaceId,
        token,
        sources: { apiUrl: "env", workspaceId: "flag", token: "config" },
      },
    });
    expect(
      resolveAuth({ apiUrl }, { NECH_TOKEN: "override" }, readConfig(path)),
    ).toEqual({
      ok: true,
      value: {
        apiUrl: new URL(apiUrl),
        workspaceId,
        token: "override",
        sources: { apiUrl: "flag", workspaceId: "config", token: "env" },
      },
    });
  });
  test("origin includes port, scheme and hostname and redirects never send a second request", async () => {
    const f = fixture();
    saveConfig(f.path, config);
    for (const url of [
      apiUrl + ":8443",
      "https://other.example.test",
      "http://localhost",
    ]) {
      expect(await f.run(["whoami", "--api-url", url])).toBe(3);
      expect(await f.run(["whoami"], { NECH_API_URL: url })).toBe(3);
    }
    expect(f.calls).toHaveLength(0);
    expect(
      await f.run(
        ["whoami"],
        { NECH_API_URL: "https://other.example.test", NECH_TOKEN: "override" },
        token,
        302,
      ),
    ).toBe(3);
    expect(f.calls.map((url) => url.origin)).toEqual([
      "https://other.example.test",
    ]);
    expect(f.output().stderr).toContain("does not follow redirects");
  });
  test("unsafe ownership and every group or other bit block even an environment token", async () => {
    const f = fixture();
    saveConfig(f.path, config);
    for (const env of [{}, { NECH_TOKEN: "override" }]) {
      const result = resolveAuth(
        {},
        env,
        readConfig(f.path, statSync(f.path).uid + 1),
      );
      expect(result.ok ? null : result.error.kind).toBe("config");
      for (const bit of [1, 2, 4, 8, 16, 32]) {
        chmodSync(f.path, 0o600 | bit);
        expect(await f.run(["whoami"], env)).toBe(3);
        expect(f.output().stderr).toContain("chmod 600 " + f.path);
      }
      chmodSync(f.path, 0o600);
    }
    expect(f.calls).toHaveLength(0);
  });
  test("rejects unknown keys, malformed profiles and insecure URLs before fetch", async () => {
    const f = fixture();
    saveConfig(f.path, config);
    for (const obj of [
      { ...config, unknown: true },
      { ...config, profiles: { main: { ...config.profiles.main, bad: true } } },
      { ...config, version: 2 },
      null,
    ]) {
      writeFileSync(f.path, JSON.stringify(obj));
      expect(await f.run(["whoami"])).toBe(2);
    }
    saveConfig(f.path, config);
    for (const url of [
      "http://example.org",
      "ftp://localhost",
      "https://user:pw@example.test",
      "not a host",
    ]) {
      expect(
        await f.run(["whoami"], { NECH_API_URL: url, NECH_TOKEN: token }),
      ).toBe(2);
    }
    expect(f.calls).toHaveLength(0);
    for (const host of ["localhost", "127.0.0.1", "[::1]"])
      expect(
        await f.run(["whoami"], {
          NECH_API_URL: "http://" + host,
          NECH_TOKEN: token,
        }),
      ).toBe(0);
  });
  test("login validates one line through whoami before atomic save, status and logout", async () => {
    const f = fixture();
    const args = [
      "auth",
      "login",
      "--api-url",
      apiUrl,
      "--workspace",
      workspaceId,
      "--token-stdin",
    ];
    for (const input of ["", "  ", "a\nb", "a\n\n"])
      expect(await f.run(args, {}, input)).toBe(2);
    expect(await f.run(["auth", "login", "--token", token])).toBe(2);
    expect(f.calls).toHaveLength(0);
    expect(await f.run(args, {}, token, 401)).toBe(3);
    expect(() => readFileSync(f.path)).toThrow();
    expect(await f.run(args, {}, token + "\n")).toBe(0);
    expect(f.calls.map((url) => url.pathname)).toEqual([
      "/v1/participants/me",
      "/v1/participants/me",
    ]);
    expect(JSON.stringify(f.output())).not.toContain(token);
    const before = readFileSync(f.path, "utf8");
    expect(() =>
      saveConfig(f.path, config, () => {
        throw new Error("failed rename");
      }),
    ).toThrow("failed rename");
    expect(readFileSync(f.path, "utf8")).toEqual(before);
    expect(await f.run(["auth", "status"])).toBe(0);
    expect(JSON.parse(f.output().stdout)).toEqual({
      profile: "default",
      apiUrl,
      workspaceId,
      tokenSource: "config",
      tokenPrefix: "nech_pat_",
    });
    expect(await f.run(["auth", "logout"])).toBe(0);
    expect(await f.run(["auth", "status"])).toBe(2);
  });
});

test("profile flags precede NECH_PROFILE and NECH_CONFIG_PATH precedes XDG_CONFIG_HOME", async () => {
  const f = fixture();
  const override = join(f.path, "..", "other.json");
  const profiles = {
    ...config.profiles,
    other: { ...config.profiles.main, apiUrl: "https://other.example.test" },
  };
  saveConfig(override, { ...config, profiles });
  const env = {
    NECH_CONFIG_PATH: override,
    NECH_PROFILE: "other",
    XDG_CONFIG_HOME: join(f.path, "..", "unused"),
  };
  expect(await f.run(["whoami"], env)).toBe(0);
  expect(await f.run(["whoami", "--profile", "main"], env)).toBe(0);
  expect(f.calls.map((call) => call.origin)).toEqual([
    "https://other.example.test",
    apiUrl,
  ]);
});
