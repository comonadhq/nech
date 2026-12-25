import { describe, expect, test } from "bun:test";
import { GET as markdownFile } from "../apps/web/src/app/md/[...file]/route";
import { parseSmokeOptions, runReleaseSmoke } from "../tooling/release-smoke";

const target = "https://api.example.test";
const docs = "https://docs.example.test";
const rateProbe = "/v1/connect/release-smoke/redeem";
const targetPaths = [
  "/health",
  "/ready",
  "/openapi.json",
  "/docs",
  "/terms.md",
  "/terms",
  "/terms",
  "/api/health",
  "/api/ready",
  "/status",
  "/mcp",
  rateProbe,
];
const docsPaths = targetPaths.slice(3, 10);

const { headers: termsHeaders, body: termsBody } = await markdownFile(
  new Request(docs),
  { params: Promise.resolve({ file: ["page", "terms"] }) },
);
const termsText = await new Response(termsBody).text();
const termsCopy = (
  text = termsText,
  changed: Readonly<Record<string, string>> = {},
) =>
  new Response(text, {
    headers: { ...Object.fromEntries(termsHeaders), ...changed },
  });

function targetReply(path: string, accept: string | null = null) {
  if (path === "/terms.md" || (path === "/terms" && accept === "text/markdown"))
    return termsCopy();
  if (path === "/terms")
    return new Response("<h1>Terms of service</h1>", {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  if (path === "/openapi.json") return Response.json({ openapi: "3.1.0" });
  if (path === "/docs")
    return new Response("<h1>Documentation</h1>", {
      headers: { "content-type": "text/html" },
    });
  if (path === "/status")
    return new Response(null, {
      status: 301,
      headers: { location: "https://status.nech.ai" },
    });
  if (path === "/mcp") return new Response(null, { status: 401 });
  if (path === rateProbe)
    return new Response(null, { status: 429, headers: { "Retry-After": "7" } });
  return Response.json({ ok: true });
}

function followRedirectMode(request: Request, response: Response) {
  if (request.redirect === "error" && response.status === 301)
    throw new TypeError("UnexpectedRedirect");
  return response;
}

describe("[control:b24-release-smoke] release journeys", () => {
  test("accepts HTTPS origins and the three local HTTP hosts", () => {
    expect(parseSmokeOptions([])).toEqual({ mode: "local" });
    for (const url of [
      target,
      "http://localhost:3701",
      "http://127.0.0.1:3701",
      "http://[::1]:3701",
    ]) {
      expect(parseSmokeOptions(["--target", url])).toEqual({
        mode: "target",
        target: url,
        docs: url,
      });
    }
    expect(parseSmokeOptions(["--target", target, "--docs", docs])).toEqual({
      mode: "target",
      target,
      docs,
    });
    for (const args of [
      ["--target", "http://localhost.example"],
      ["--target", "file:///tmp"],
      ["--target", "broken"],
      ["--docs", docs],
      ["--target", target, "--docs", "http://example.test"],
      ["--bad"],
    ]) {
      expect(() => parseSmokeOptions(args)).toThrow();
    }
  });

  test("checks each public service without credentials and observes the rate limit", async () => {
    const seen: string[] = [];
    let probes = 0;
    await runReleaseSmoke(
      parseSmokeOptions(["--target", target, "--docs", docs]),
      {
        token: "local-only",
        fetch: async (request) => {
          const url = new URL(request.url);
          seen.push(url.pathname);
          expect(request.headers.has("authorization")).toBe(false);
          expect(url.origin).toBe(
            docsPaths.includes(url.pathname) ? docs : target,
          );
          expect(request.method).toBe(
            ["/mcp", rateProbe].includes(url.pathname) ? "POST" : "GET",
          );
          if (url.pathname === rateProbe && ++probes === 1)
            return new Response(null, { status: 404 });
          return followRedirectMode(
            request,
            targetReply(url.pathname, request.headers.get("accept")),
          );
        },
      },
    );
    expect(seen).toEqual([...targetPaths, rateProbe]);
  });

  async function smokeOfTerms(
    answer: (path: string, accept: string | null) => Response | null,
    docsOrigin = docs,
  ) {
    const reads: string[] = [];
    const pauses: number[] = [];
    const run = runReleaseSmoke(
      parseSmokeOptions(["--target", target, "--docs", docsOrigin]),
      {
        pause: async (ms) => {
          pauses.push(ms);
        },
        fetch: async (request) => {
          const { pathname } = new URL(request.url);
          const accept = request.headers.get("accept");
          if (pathname.startsWith("/terms"))
            reads.push(`${pathname} ${accept}`);
          return answer(pathname, accept) ?? targetReply(pathname, accept);
        },
      },
    );
    const error = await run.then(
      () => null,
      (reason: unknown) => String(reason),
    );
    return { reads, pauses, error };
  }
  const browser =
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
  const eachReadOfTerms = [
    "/terms.md null",
    "/terms text/markdown",
    `/terms ${browser}`,
  ];

  test.each([docs, "http://127.0.0.1:3751"])(
    "reads the terms at %s as Markdown at two addresses and then as a browser",
    async (docsOrigin) => {
      expect(await smokeOfTerms(() => null, docsOrigin)).toEqual({
        reads: eachReadOfTerms,
        pauses: [],
        error: null,
      });
    },
  );

  test("waits while the release before this one still answers the Markdown address", async () => {
    let oldAnswers = 2;
    const { reads, pauses, error } = await smokeOfTerms((path) =>
      path === "/terms.md" && oldAnswers-- > 0
        ? new Response("<!DOCTYPE html>", {
            status: 404,
            headers: { "content-type": "text/html" },
          })
        : null,
    );
    expect(error).toBeNull();
    expect(pauses).toEqual([5000, 5000]);
    expect(reads).toEqual([
      "/terms.md null",
      "/terms.md null",
      ...eachReadOfTerms,
    ]);
  });

  test.each([
    [
      "a missing file",
      () => new Response("# This page does not exist", { status: 404 }),
      "/terms.md: expected HTTP 200, received 404",
    ],
    [
      "another type",
      () => termsCopy(termsText, { "content-type": "text/plain" }),
      "/terms.md: expected text/markdown, received text/plain",
    ],
    [
      "another canonical link",
      () =>
        termsCopy(termsText, {
          link: `<${docs}/terms>; rel="canonical"`,
        }),
      "/terms.md: expected the canonical link https://nech.ai/terms",
    ],
    [
      "another first heading",
      () => termsCopy(termsText.replace("# Terms of service", "# Privacy")),
      "/terms.md: expected the first heading Terms of service",
    ],
  ])(
    "stops after six reads of a Markdown address with %s",
    async (_name, wrong, problem) => {
      const { reads, pauses, error } = await smokeOfTerms((path) =>
        path === "/terms.md" ? wrong() : null,
      );
      expect(error).toBe(`Error: ${problem}`);
      expect(reads).toEqual(Array.from({ length: 6 }, () => "/terms.md null"));
      expect(pauses).toEqual([5000, 5000, 5000, 5000, 5000]);
    },
  );

  test("stops at once when one address does not keep its two formats apart", async () => {
    const page = await smokeOfTerms((path) =>
      path === "/terms" ? targetReply("/terms") : null,
    );
    expect(page).toEqual({
      reads: eachReadOfTerms.slice(0, 2),
      pauses: [],
      error:
        "Error: /terms as text/markdown: expected text/markdown, received text/html; charset=utf-8",
    });
    const copy = await smokeOfTerms((path) =>
      path === "/terms" ? termsCopy() : null,
    );
    expect(copy).toEqual({
      reads: eachReadOfTerms,
      pauses: [],
      error: "Error: /terms: expected Terms of service",
    });
  });

  test("checks the live docs on the website origin and the docs.nech.ai redirect", async () => {
    const website = "https://nech.ai";
    const seen: string[] = [];
    await runReleaseSmoke(
      parseSmokeOptions(["--target", target, "--docs", website]),
      {
        fetch: async (request) => {
          const url = new URL(request.url);
          seen.push(url.href);
          if (url.href === "https://docs.nech.ai/docs") {
            expect(request.redirect).toBe("manual");
            return new Response(null, {
              status: 301,
              headers: { location: "https://nech.ai/docs" },
            });
          }
          if (url.origin === website || url.origin === target)
            return targetReply(url.pathname, request.headers.get("accept"));
          throw new Error("Unexpected smoke URL " + url.href);
        },
      },
    );
    expect(seen).toContain("https://nech.ai/docs");
    expect(seen).toContain("https://docs.nech.ai/docs");
  });

  test("names the page and its status when the docs address moved", async () => {
    await expect(
      runReleaseSmoke(parseSmokeOptions(["--target", target, "--docs", docs]), {
        fetch: async (request) => {
          const { pathname } = new URL(request.url);
          const moved = new Response(null, {
            status: 301,
            headers: { location: "https://example.test/docs" },
          });
          return followRedirectMode(
            request,
            pathname === "/docs" ? moved : targetReply(pathname),
          );
        },
      }),
    ).rejects.toThrow("/docs: expected HTTP 200, received 301");
  });

  test("stops at the first incorrect response", async () => {
    for (const [path, response] of new Map<string, Response>([
      ["/health", Response.json({ ok: false })],
      ["/ready", Response.json({ ok: false }, { status: 200 })],
      ["/openapi.json", Response.json({ openapi: "3.0.0" })],
      [
        "/docs",
        new Response("wrong page", {
          headers: { "content-type": "text/html" },
        }),
      ],
      ["/api/ready", Response.json({ ok: false }, { status: 200 })],
      ["/mcp", Response.json({})],
      [
        rateProbe,
        new Response(null, { status: 429, headers: { "Retry-After": "0" } }),
      ],
    ])) {
      const seen: string[] = [];
      const run = runReleaseSmoke(parseSmokeOptions(["--target", target]), {
        fetch: async (request) => {
          const url = new URL(request.url);
          expect(url.origin).toBe(target);
          seen.push(url.pathname);
          return url.pathname === path
            ? response
            : targetReply(url.pathname, request.headers.get("accept"));
        },
      });
      await expect(run).rejects.toThrow();
      expect(seen).toEqual(targetPaths.slice(0, targetPaths.indexOf(path) + 1));
    }
  });

  test("passes the new workspace, participant, message and exports through the local stack", async () => {
    const seen: string[] = [];
    const invite = "nech_inv_" + "x".repeat(43);
    const redeem = "/v1/connect/" + invite + "/redeem";
    const replies = new Map<string, [number, unknown]>([
      [
        "/v1/me/workspaces",
        [201, { workspaceId: "workspace", defaultConversationId: "channel" }],
      ],
      [
        "/v1/connections",
        [201, { connectionId: "connection", participantId: "agent" }],
      ],
      [
        "/v1/channel-members",
        [200, { conversationId: "channel", memberParticipantIds: ["agent"] }],
      ],
      ["/v1/connection-credentials", [201, { rawToken: "agent-bearer" }]],
      ["/v1/messages", [201, { id: "message", conversationId: "channel" }]],
      [
        "/mcp",
        [
          200,
          {
            jsonrpc: "2.0",
            id: 1,
            result: {
              structuredContent: { items: [{ message: { id: "message" } }] },
            },
          },
        ],
      ],
      ["/v1/handoffs", [201, { handoff: { id: "handoff" } }]],
      [
        "/v1/handoffs/export",
        [
          201,
          { export: { id: "zip", status: "pending", handoffId: "handoff" } },
        ],
      ],
      [
        "/v1/handoffs/export?handoffId=handoff&exportId=zip",
        [200, { export: { id: "zip", handoffId: "handoff", status: "ready" } }],
      ],
      ["/v1/invitations", [201, { token: invite }]],
      [
        redeem,
        [
          201,
          {
            status: "redeemed",
            contact: {
              conversationId: "channel",
              workspaceId: "workspace",
              status: "active",
            },
          },
        ],
      ],
      ["/v1/exports", [201, { exportId: "archive", status: "pending" }]],
      ["/v1/exports/archive", [200, { exportId: "archive", status: "ready" }]],
      ["/ready", [200, { ok: true }]],
    ]);
    await runReleaseSmoke(parseSmokeOptions([]), {
      token: "owner",
      fetch: async (request) => {
        const url = new URL(request.url);
        const path = url.pathname + url.search;
        seen.push(path);
        expect(url.origin).toBe("http://127.0.0.1:3701");
        const anonymous = path === redeem || path === "/ready";
        expect(request.headers.get("authorization")).toBe(
          anonymous
            ? null
            : path === "/mcp"
              ? "Bearer agent-bearer"
              : "Bearer owner",
        );
        expect(request.headers.get("x-nech-workspace-id")).toBe(
          anonymous || path === "/v1/me/workspaces" ? null : "workspace",
        );
        expect(request.method).toBe(
          path.startsWith("/v1/handoffs/export?") ||
            path === "/v1/exports/archive" ||
            path === "/ready"
            ? "GET"
            : "POST",
        );
        const body: unknown =
          request.method === "POST" ? await request.json() : null;
        if (path === "/v1/messages")
          expect(body).toMatchObject({
            conversationId: "channel",
            mentionParticipantIds: ["agent"],
          });
        if (path === "/mcp")
          expect(body).toMatchObject({
            method: "tools/call",
            params: { name: "inbox_poll" },
          });
        if (path === "/v1/handoffs")
          expect(body).toMatchObject({
            recipientParticipantId: "agent",
            items: [{ messageId: "message" }],
          });
        if (path === "/v1/handoffs/export")
          expect(body).toMatchObject({ handoffId: "handoff" });
        if (path === "/v1/invitations")
          expect(body).toMatchObject({
            conversationId: "channel",
            requireApproval: false,
          });
        const reply = replies.get(path);
        if (!reply) throw new Error("Unexpected smoke request");
        return Response.json(reply[1], { status: reply[0] });
      },
    });
    expect(seen).toEqual([...replies.keys()]);
  });

  test("rejects target smoke when Connect never returns 429 or returns non-404 inside the probe loop", async () => {
    let attempts = 0;
    await expect(
      runReleaseSmoke(parseSmokeOptions(["--target", target]), {
        fetch: async (request) => {
          const path = new URL(request.url).pathname;
          if (path === rateProbe) {
            attempts++;
            return new Response(null, { status: 404 });
          }
          return targetReply(path, request.headers.get("accept"));
        },
      }),
    ).rejects.toThrow("Connect rate limit did not return HTTP 429");
    expect(attempts).toBe(21);

    await expect(
      runReleaseSmoke(parseSmokeOptions(["--target", target]), {
        fetch: async (request) => {
          const path = new URL(request.url).pathname;
          if (path === rateProbe) return new Response(null, { status: 200 });
          return targetReply(path, request.headers.get("accept"));
        },
      }),
    ).rejects.toThrow("Unavailable invitation: expected HTTP 404");
  });

  test("rejects local smoke on missing membership, missing inbox item, failed export, and inactive contact", async () => {
    const invite = "nech_inv_" + "x".repeat(43);
    const redeem = "/v1/connect/" + invite + "/redeem";
    const baseReplies = () =>
      new Map<string, [number, unknown]>([
        [
          "/v1/me/workspaces",
          [201, { workspaceId: "workspace", defaultConversationId: "channel" }],
        ],
        [
          "/v1/connections",
          [201, { connectionId: "connection", participantId: "agent" }],
        ],
        [
          "/v1/channel-members",
          [200, { conversationId: "channel", memberParticipantIds: ["agent"] }],
        ],
        ["/v1/connection-credentials", [201, { rawToken: "agent-bearer" }]],
        ["/v1/messages", [201, { id: "message", conversationId: "channel" }]],
        [
          "/mcp",
          [
            200,
            {
              jsonrpc: "2.0",
              id: 1,
              result: {
                structuredContent: { items: [{ message: { id: "message" } }] },
              },
            },
          ],
        ],
        ["/v1/handoffs", [201, { handoff: { id: "handoff" } }]],
        [
          "/v1/handoffs/export",
          [
            201,
            { export: { id: "zip", status: "pending", handoffId: "handoff" } },
          ],
        ],
        [
          "/v1/handoffs/export?handoffId=handoff&exportId=zip",
          [
            200,
            { export: { id: "zip", handoffId: "handoff", status: "ready" } },
          ],
        ],
        ["/v1/invitations", [201, { token: invite }]],
        [
          redeem,
          [
            201,
            {
              status: "redeemed",
              contact: {
                conversationId: "channel",
                workspaceId: "workspace",
                status: "active",
              },
            },
          ],
        ],
        ["/v1/exports", [201, { exportId: "archive", status: "pending" }]],
        [
          "/v1/exports/archive",
          [200, { exportId: "archive", status: "ready" }],
        ],
        ["/ready", [200, { ok: true }]],
      ]);
    for (const [overridePath, overrideReply, expectedError] of [
      [
        "/v1/channel-members",
        [200, { conversationId: "channel", memberParticipantIds: [] }],
        "Missing agent membership",
      ],
      [
        "/mcp",
        [
          200,
          {
            jsonrpc: "2.0",
            id: 1,
            result: { structuredContent: { items: [] } },
          },
        ],
        "MCP inbox did not return the channel message",
      ],
      [
        "/v1/handoffs/export?handoffId=handoff&exportId=zip",
        [
          200,
          { export: { id: "zip", handoffId: "handoff", status: "failed" } },
        ],
        "unexpected export status failed",
      ],
      [
        redeem,
        [
          201,
          {
            status: "redeemed",
            contact: {
              conversationId: "channel",
              workspaceId: "workspace",
              status: "pending",
            },
          },
        ],
        "Contact did not join the channel",
      ],
    ] as const) {
      const replies = baseReplies();
      replies.set(overridePath, [overrideReply[0], overrideReply[1]]);
      await expect(
        runReleaseSmoke(parseSmokeOptions([]), {
          token: "owner",
          fetch: async (request) => {
            const url = new URL(request.url);
            const reply = replies.get(url.pathname + url.search);
            if (!reply) throw new Error("Unexpected smoke request");
            return Response.json(reply[1], { status: reply[0] });
          },
        }),
      ).rejects.toThrow(expectedError);
    }
  });
});
