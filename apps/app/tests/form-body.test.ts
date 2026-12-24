import { afterAll, beforeAll, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import { proxy } from "../src/proxy";

const origin = getCanonicalWebOrigin();
const PAGE = "text/html,application/xhtml+xml,*/*;q=0.8";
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
const CONNECT_PAGE = `/connect/nech_inv_${"a".repeat(43)}`;

async function ask(address: string, contentType?: string, accept = PAGE) {
  const request =
    contentType === undefined
      ? new NextRequest(origin + address)
      : new NextRequest(origin + address, {
          method: "POST",
          headers: { "content-type": contentType, accept },
          body: "email=a%40nech.test&password=secret",
        });
  const response = await proxy(request);
  return {
    status: response.status,
    location: response.headers.get("location"),
    cache: response.headers.get("cache-control"),
  };
}

test("[control:form-page-returns] a page that gets a form answers with its own address", async () => {
  for (const address of [
    "/login?next=%2Fw%2Facme",
    "/onboarding",
    "/invite/continue",
    "/guest",
    "/w/acme/channels/general?thread=1",
    CONNECT_PAGE,
  ])
    expect(
      await ask(address, "application/x-www-form-urlencoded;charset=UTF-8"),
    ).toEqual({
      status: 303,
      location: origin + address,
      cache: expect.stringContaining("no-store"),
    });
});

test("[control:form-api-unchanged] the server routes and a call of a client keep their answer", async () => {
  expect(
    await ask("/api/workspaces", "application/x-www-form-urlencoded"),
  ).toMatchObject({ status: 401, location: null });
  for (const [contentType, accept] of [
    ["application/json", "application/json"],
    ["application/x-www-form-urlencoded", "*/*"],
  ] as const)
    expect(await ask(CONNECT_PAGE, contentType, accept)).toMatchObject({
      status: 405,
      location: null,
    });
});

test("[control:form-clean-address] the sign-in page keeps only its own parameters", async () => {
  for (const [address, clean] of [
    ["/login?password=secret", "/login"],
    ["/login?email=a%40nech.test", "/login"],
    [
      "/login?email=a&password=b&next=%2Fw%2Facme&error=x&mode=signup&other=1",
      "/login?next=%2Fw%2Facme&error=x&mode=signup",
    ],
  ] as const)
    expect(await ask(address)).toMatchObject({
      status: 303,
      location: origin + clean,
    });
  expect(await ask("/login?next=%2Fw%2Facme")).toMatchObject({
    status: 200,
    location: null,
  });
});
