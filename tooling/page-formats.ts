import { parseArgs } from "node:util";

type Transport = (request: Request) => Promise<Response>;

const BROWSER =
  "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const AGENT = "text/markdown";

const PAGES = [
  "/",
  "/terms",
  "/docs/mcp",
  "/docs/agents/claude",
  "/docs/api/messages",
] as const;

const NOT_PAGES = [
  "/no-such-page",
  "/docs/agents/no-such-agent",
  "/docs/mcp/full",
  "/%74erms",
  "/%E0%A4%A",
  "/home",
  "/md/home",
  "/MD/home",
  "/md/page/terms",
  "/md-404",
] as const;

interface Expected {
  readonly address: string;
  readonly accept: typeof BROWSER | typeof AGENT;
  readonly format: "html" | "markdown";
  readonly page: string | null;
}

const inBothFormats = (
  address: string,
  page: string | null,
): readonly Expected[] => [
  { address, accept: BROWSER, format: "html", page },
  { address, accept: AGENT, format: "markdown", page },
];

const EXPECTED: readonly Expected[] = [
  ...PAGES.flatMap((page) => [
    ...inBothFormats(page, page),
    ...inBothFormats(page, page),
    {
      address: page === "/" ? "/index.md" : `${page}.md`,
      accept: BROWSER,
      format: "markdown",
      page,
    } as const,
  ]),
  ...NOT_PAGES.flatMap((address) => inBothFormats(address, null)),
];

const BODY_START = { html: /^<!doctype html/i, markdown: /^(?:---\n|# )/ };

function problemsOf(
  { format, page }: Expected,
  { status, headers }: Response,
  body: string | null,
): readonly string[] {
  const type = headers.get("content-type") ?? "";
  const canonical = `<https://nech.ai${page}>; rel="canonical"`;
  return [
    ...(status === (page === null ? 404 : 200)
      ? []
      : [`the status is ${status}`]),
    ...(type.startsWith(`text/${format}`) ? [] : [`the type is ${type}`]),
    ...(body === null || BODY_START[format].test(body)
      ? []
      : ["the body has the other format"]),
    ...(format === "html" || /\baccept\b(?!-)/i.test(headers.get("vary") ?? "")
      ? []
      : ["Vary does not name Accept"]),
    ...(format === "html" ||
    page === null ||
    headers.get("link")?.includes(canonical) === true
      ? []
      : ["the canonical link is wrong"]),
  ];
}

export async function checkPageFormats(
  site: string,
  send: Transport,
  bypass?: string,
): Promise<{
  readonly lines: readonly string[];
  readonly problems: readonly string[];
}> {
  const lines: string[] = [];
  const problems: string[] = [];
  for (const method of ["GET", "HEAD"])
    for (const expected of EXPECTED) {
      const { address, accept } = expected;
      const response = await send(
        new Request(new URL(address, site), {
          method,
          headers: {
            accept,
            ...(bypass === undefined
              ? {}
              : { "x-vercel-protection-bypass": bypass }),
          },
          redirect: "manual",
          signal: AbortSignal.timeout(15_000),
        }),
      );
      const body = method === "GET" ? await response.text() : null;
      const name = `${method} ${address} as ${accept === BROWSER ? "a browser" : accept}`;
      const { headers, status } = response;
      lines.push(
        `${name}: ${status} ${headers.get("content-type")}, cache ${headers.get("x-vercel-cache") ?? "unknown"}, Vary ${headers.get("vary")}`,
      );
      problems.push(
        ...problemsOf(expected, response, body).map(
          (problem) => `${name}: ${problem}`,
        ),
      );
    }
  return { lines, problems };
}

if (import.meta.main) {
  const { positionals } = parseArgs({ allowPositionals: true });
  const [site] = positionals;
  if (site === undefined)
    throw new Error("Usage: bun tooling/page-formats.ts <address of the site>");
  const { lines, problems } = await checkPageFormats(
    site,
    fetch,
    process.env.VERCEL_AUTOMATION_BYPASS_SECRET,
  );
  console.log(lines.join("\n"));
  console.log(
    problems.length === 0
      ? `${lines.length} answers have the expected status and format.`
      : `\nProblems:\n${problems.join("\n")}`,
  );
  process.exitCode = problems.length === 0 ? 0 : 1;
}
