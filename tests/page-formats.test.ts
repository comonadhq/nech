import { describe, expect, test } from "bun:test";
import { checkPageFormats } from "../tooling/page-formats";

const SITE = "https://preview.example.test";
const PAGES = [
  "/",
  "/terms",
  "/docs/mcp",
  "/docs/agents/claude",
  "/docs/api/messages",
];

const ESCAPED_TERMS = "/%74erms";
const MALFORMED = "/%E0%A4%A";

const isFromAgent = (request: Request) =>
  request.headers.get("accept") === "text/markdown";

function localAnswer(request: Request): Response {
  const { pathname } = new URL(request.url);
  const address =
    pathname === ESCAPED_TERMS && isFromAgent(request) ? "/terms" : pathname;
  const page = address.replace(/^\/index\.md$/, "/").replace(/\.md$/, "");
  const isMarkdown = address.endsWith(".md") || isFromAgent(request);
  const status = PAGES.includes(page) ? 200 : 404;
  return isMarkdown
    ? new Response(status === 200 ? "---\ntitle: A page\n" : "# No page\n", {
        status,
        headers: {
          "content-type": "text/markdown; charset=utf-8",
          vary: "Accept",
          ...(status === 200
            ? { link: `<https://nech.ai${page}>; rel="canonical"` }
            : {}),
        },
      })
    : new Response("<!DOCTYPE html><html></html>", {
        status,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
}

function vercelAnswer(request: Request): Response {
  const { pathname } = new URL(request.url);
  if (pathname === MALFORMED)
    return new Response("Bad Request", {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  const answer = localAnswer(
    pathname === ESCAPED_TERMS
      ? new Request(new URL("/terms", request.url), request)
      : request,
  );
  answer.headers.set("x-vercel-cache", "HIT");
  return answer;
}

describe("[control:public-accept] the check of the two formats on a deployment", () => {
  test.each([
    ["Vercel", vercelAnswer],
    ["next start", localAnswer],
  ] as const)(
    "[control:public-accept] a site on %s that keeps the formats apart has no problem",
    async (name, answer) => {
      const { server, lines, problems } = await checkPageFormats(
        SITE,
        async (request) => answer(request),
      );
      expect(server).toBe(name);
      expect(problems).toEqual([]);
      expect(lines).toHaveLength(94);
      expect(lines.join("\n")).toContain(
        "GET /%6Dd/home as a browser: 404 text/html",
      );
    },
  );

  test("[control:public-accept] an escaped page that only a browser can open is a problem on Vercel", async () => {
    const { problems } = await checkPageFormats(SITE, async (request) =>
      new URL(request.url).pathname === ESCAPED_TERMS && isFromAgent(request)
        ? vercelAnswer(new Request(new URL("/no-such-page", SITE), request))
        : vercelAnswer(request),
    );
    expect(problems).toEqual(
      ["GET", "HEAD"].flatMap((method) => [
        `${method} /%74erms as text/markdown: the status is 404`,
        `${method} /%74erms as text/markdown: the canonical link is wrong`,
      ]),
    );
  });

  test("[control:public-accept] a malformed escape that reaches our code on Vercel, or gets the answer of Vercel from the local server, is a problem", async () => {
    const statusProblems = async (answer: (request: Request) => Response) =>
      (
        await checkPageFormats(SITE, async (request) => answer(request))
      ).problems.filter((problem) => problem.includes("the status is"));
    const name = (accept: string) => `GET ${MALFORMED} as ${accept}`;
    expect(
      await statusProblems((request) => {
        const answer = localAnswer(request);
        answer.headers.set("x-vercel-cache", "HIT");
        return answer;
      }),
    ).toContain(`${name("a browser")}: the status is 404`);
    expect(
      await statusProblems((request) =>
        new URL(request.url).pathname === MALFORMED
          ? vercelAnswer(request)
          : localAnswer(request),
      ),
    ).toContain(`${name("text/markdown")}: the status is 400`);
  });

  test("[control:public-accept] the result names each HTML answer that does not tell a cache about Accept", async () => {
    const quiet = await checkPageFormats(SITE, async (request) =>
      vercelAnswer(request),
    );
    expect(quiet.htmlWithoutAccept).toHaveLength(40);
    expect(quiet.htmlWithoutAccept).toContain("GET /terms as a browser");
    const clear = await checkPageFormats(SITE, async (request) => {
      const answer = vercelAnswer(request);
      answer.headers.set("vary", "rsc, Accept, Accept-Encoding");
      return answer;
    });
    expect(clear.htmlWithoutAccept).toEqual([]);
  });

  test("[control:public-accept] a cache that knows only the address gives a problem for each page", async () => {
    const cache = new Map<string, Response>();
    const { problems } = await checkPageFormats(SITE, async (request) => {
      const key = `${request.method} ${request.url}`;
      const answer = cache.get(key) ?? vercelAnswer(request);
      cache.set(key, answer.clone());
      return answer;
    });
    for (const page of PAGES)
      expect(problems).toContain(
        `GET ${page} as text/markdown: the type is text/html; charset=utf-8`,
      );
  });

  test("a protected preview gets the bypass value and no other site does", async () => {
    const seen = new Set<string | null>();
    const send = async (request: Request) => {
      seen.add(request.headers.get("x-vercel-protection-bypass"));
      return vercelAnswer(request);
    };
    await checkPageFormats(SITE, send, "bypass-value");
    expect([...seen]).toEqual(["bypass-value"]);
    seen.clear();
    await checkPageFormats(SITE, send);
    expect([...seen]).toEqual([null]);
  });
});
