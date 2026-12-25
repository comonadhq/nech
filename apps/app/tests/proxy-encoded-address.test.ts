import { afterAll, beforeAll, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import { proxy } from "../src/proxy";

const environment = {
  SUPABASE_URL: "http://127.0.0.1:59999",
  SUPABASE_ANON_KEY: "test-anon-key",
};
const savedEnvironment = Object.keys(environment).map(
  (name) => [name, process.env[name]] as const,
);
beforeAll(() => {
  Object.assign(process.env, environment);
});
afterAll(() => {
  for (const [name, value] of savedEnvironment)
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
});

const statusOf = async (address: string) =>
  (await proxy(new NextRequest(getCanonicalWebOrigin() + address))).status;

test("[control:encoded-address] an encoded address of a protected page or route asks a person with no session to sign in, as the plain address does", async () => {
  for (const [plain, encoded, status] of [
    ["/w/team", "/%77/team", 307],
    ["/w/team", "/w%2Fteam", 307],
    ["/w/team/activity", "/w%2fteam/%61ctivity", 307],
    ["/w/%E0%A4%A", "/%77/%E0%A4%A", 307],
    ["/onboarding", "/%6fnboarding", 307],
    ["/invite/continue", "/invite/%63ontinue", 307],
    ["/oauth/continue", "/%6Fauth/continue", 307],
    ["/api/workspaces/team/shell", "/api/%77orkspaces/team/shell", 401],
    ["/api/workspaces/team/shell", "/api%2Fworkspaces%2Fteam%2Fshell", 401],
    ["/api/invites/redeem", "/api/invites/%72edeem", 401],
    ["/api/oauth/decision", "/%61pi/oauth/decision", 401],
    ["/login", "/%6Cogin", 200],
  ] as const) {
    expect([plain, await statusOf(plain)]).toEqual([plain, status]);
    expect([encoded, await statusOf(encoded)]).toEqual([encoded, status]);
  }
  expect(await statusOf("/%2577/team")).toBe(200);
});
