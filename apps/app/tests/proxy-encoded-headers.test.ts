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

async function headersOf(address: string) {
  const { headers } = await proxy(
    new NextRequest(getCanonicalWebOrigin() + address),
  );
  return {
    cache: headers.get("Cache-Control"),
    frame: headers.get("X-Frame-Options"),
    policy: headers.get("Content-Security-Policy"),
    referrer: headers.get("Referrer-Policy"),
  };
}

const INVITATION = `nech_inv_${"a".repeat(43)}`;

test.each([
  ["/guest", "/%67uest"],
  ["/api/guest/messages", "/api%2F%67uest/messages"],
  ["/oauth/authorize", "/%6Fauth/authorize"],
  ["/oauth/continue", "/oauth%2Fcontinue"],
  ["/invite/abc", "/%69nvite/abc"],
  [`/connect/${INVITATION}`, `/%63onnect/${INVITATION}`],
])("%s and %s get the same headers", async (plain, encoded) => {
  const expected = await headersOf(plain);
  expect(expected.referrer).toBe("no-referrer");
  expect(await headersOf(encoded)).toEqual(expected);
});
