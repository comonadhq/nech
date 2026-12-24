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

function siteAnswer(request: Request): Response {
  const { pathname } = new URL(request.url);
  const page = pathname.replace(/^\/index\.md$/, "/").replace(/\.md$/, "");
  const isMarkdown =
    pathname.endsWith(".md") ||
    request.headers.get("accept") === "text/markdown";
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

describe("[control:public-accept] the check of the two formats on a deployment", () => {
  test("[control:public-accept] a site that keeps the formats apart has no problem", async () => {
    const { lines, problems } = await checkPageFormats(SITE, async (request) =>
      siteAnswer(request),
    );
    expect(problems).toEqual([]);
    expect(lines).toHaveLength(90);
  });

  test("[control:public-accept] the result names each HTML answer that does not tell a cache about Accept", async () => {
    const quiet = await checkPageFormats(SITE, async (request) =>
      siteAnswer(request),
    );
    expect(quiet.htmlWithoutAccept).toHaveLength(40);
    expect(quiet.htmlWithoutAccept).toContain("GET /terms as a browser");
    const clear = await checkPageFormats(SITE, async (request) => {
      const answer = siteAnswer(request);
      answer.headers.set("vary", "rsc, Accept, Accept-Encoding");
      return answer;
    });
    expect(clear.htmlWithoutAccept).toEqual([]);
  });

  test("[control:public-accept] a cache that knows only the address gives a problem for each page", async () => {
    const cache = new Map<string, Response>();
    const { problems } = await checkPageFormats(SITE, async (request) => {
      const key = `${request.method} ${request.url}`;
      const answer = cache.get(key) ?? siteAnswer(request);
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
      return siteAnswer(request);
    };
    await checkPageFormats(SITE, send, "bypass-value");
    expect([...seen]).toEqual(["bypass-value"]);
    seen.clear();
    await checkPageFormats(SITE, send);
    expect([...seen]).toEqual([null]);
  });
});
