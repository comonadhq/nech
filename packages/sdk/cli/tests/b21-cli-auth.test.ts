import { expect, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import { configPath, tokenKind } from "../src/config";
import { setup } from "./cli.test";

const header = Buffer.from('{"alg":"RS256"}').toString("base64url");
const jwt = header + ".ab.cd";
test("[control:b21-cli-jwt-auth] login stores only a verified-format session and reports expiry", async () => {
  for (const prefix of ["pat", "mcp", "ext"])
    expect(tokenKind("nech_" + prefix + "_token")).toBe("opaque");
  for (const alg of ["NONE", "none", "   ", null])
    expect(
      tokenKind(
        Buffer.from(JSON.stringify({ alg })).toString("base64url") + ".ab.cd",
      ),
    ).toBeUndefined();
  for (const bad of [
    jwt + ".ef",
    header + "=.ab.cd",
    jwt.padEnd(8193, "x"),
    "aa.bb.cc",
  ])
    expect(tokenKind(bad)).toBeUndefined();
  expect(tokenKind(jwt.padEnd(8192, "x"))).toBe("jwt");
  const s = setup();
  const login = await s.run(["auth", "login", "--token-stdin"], undefined, {
    input: jwt + "\n",
  });
  expect(login.exit).toBe(0);
  expect(JSON.parse(login.stdout).tokenPrefix).toBe("jwt");
  expect(login.stdout).not.toContain(header);
  const file = configPath({ HOME: s.HOME });
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(readFileSync(file, "utf8")).toContain(jwt);
  const denied = await s.run(
    ["whoami"],
    () => new Response(null, { status: 401 }),
    { env: { NECH_TOKEN: jwt } },
  );
  expect(denied.exit).toBe(3);
  expect(denied.stderr).toBe(
    "The session token expired. Run nech auth login again.\n",
  );
});
test("[control:b21-cli-watch-ticket] a disconnect consumes the ticket and a denial stops the loop", async () => {
  const s = setup();
  const calls: unknown[] = [];
  const tickets = ["a", "b"].map((x) => "nech_rt_" + x.repeat(32));
  const time = "2026-12-16T12:00:00Z";
  const result = await s.run(["watch"], undefined, {
    env: { NECH_TOKEN: jwt },
    deps: {
      fetch: async (url, init) => {
        calls.push([
          init.method,
          url.pathname + url.search,
          new Headers(init.headers).get("authorization"),
          init.body,
        ]);
        if (calls.length > 6) return new Response(null, { status: 403 });
        if (calls.length <= 2)
          return new Response(null, {
            status: calls.length === 1 ? 429 : 503,
            headers: { "Retry-After": calls.length === 1 ? "0" : "90" },
          });
        if (init.method === "POST")
          return Response.json(
            {
              ticket: tickets[calls.length === 3 ? 0 : 1],
              expiresAt: time,
              streamExpiresAt: time,
              conversationId: null,
            },
            { status: 201 },
          );
        return new Response("");
      },
    },
  });
  const post = ["POST", "/v1/realtime/tickets", "Bearer " + jwt, "{}"];
  const get = (index: number) => [
    "GET",
    "/v1/realtime/events",
    "Bearer " + tickets[index],
    undefined,
  ];
  expect(calls).toEqual([post, post, post, get(0), post, get(1), post]);
  expect(s.delays).toEqual([1000, 60000, 1000, 2000]);
  expect(result.exit).toBe(3);
  expect(result.stdout + result.stderr).not.toContain("nech_rt_");
});

test("stream 401 after a minted ticket preserves the server error message", async () => {
  const s = setup();
  const ticket = "nech_rt_" + "c".repeat(32);
  const time = "2026-12-16T12:00:00Z";
  const result = await s.run(["watch"], undefined, {
    env: { NECH_TOKEN: jwt },
    deps: {
      fetch: async (_url, init) => {
        if (init.method === "POST")
          return Response.json(
            {
              ticket,
              expiresAt: time,
              streamExpiresAt: time,
              conversationId: null,
            },
            { status: 201 },
          );
        return Response.json(
          {
            error: {
              code: "UNAUTHENTICATED",
              message: "Stream ticket rejected.",
            },
          },
          { status: 401 },
        );
      },
    },
  });
  expect(result.exit).toBe(3);
  expect(result.stderr).toContain("Stream ticket rejected.");
  expect(result.stderr).not.toContain("The session token expired.");
  expect(result.stdout + result.stderr).not.toContain(ticket);
});
