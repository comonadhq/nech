import { parseArgs } from "node:util";

type Transport = (request: Request) => Promise<Response>;

export const BROWSER =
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
  "/home",
  "/md/home",
  "/MD/home",
  "/%6Dd/home",
  "/md/page/terms",
  "/md-404",
] as const;

type Server = "Vercel" | "next start";
type Accept = typeof BROWSER | typeof AGENT;

interface Answer {
  readonly status: 200 | 400 | 404;
  readonly format: "html" | "markdown" | "plain";
  readonly canonical?: string;
}

interface Expected extends Answer {
  readonly address: string;
  readonly accept: Accept;
}

const PAGE: Answer = { status: 200, format: "html" };
const NO_PAGE: Answer = { status: 404, format: "html" };
const NO_COPY: Answer = { status: 404, format: "markdown" };
const REFUSED: Answer = { status: 400, format: "plain" };

const copyOf = (page: string): Answer => ({
  status: 200,
  format: "markdown",
  canonical: `<https://nech.ai${page}>; rel="canonical"`,
});

const asked = (
  address: string,
  browser: Answer,
  agent: Answer,
): readonly Expected[] => [
  { address, accept: BROWSER, ...browser },
  { address, accept: AGENT, ...agent },
];

const ESCAPED_ADDRESSES: Readonly<Record<Server, readonly Expected[]>> = {
  Vercel: [
    ...asked("/%74erms", PAGE, copyOf("/terms")),
    ...asked("/%E0%A4%A", REFUSED, REFUSED),
  ],
  "next start": [
    ...asked("/%74erms", NO_PAGE, copyOf("/terms")),
    ...asked("/%E0%A4%A", NO_PAGE, NO_COPY),
  ],
};

const expectedOn = (server: Server): readonly Expected[] => [
  ...PAGES.flatMap((page) => [
    ...asked(page, PAGE, copyOf(page)),
    ...asked(page, PAGE, copyOf(page)),
    {
      address: page === "/" ? "/index.md" : `${page}.md`,
      accept: BROWSER,
      ...copyOf(page),
    } as const,
  ]),
  ...NOT_PAGES.flatMap((address) => asked(address, NO_PAGE, NO_COPY)),
  ...ESCAPED_ADDRESSES[server],
];

const namesAccept = ({ headers }: Response) =>
  /\baccept\b(?!-)/i.test(headers.get("vary") ?? "");

const BODY_START = {
  html: /^<!doctype html/i,
  markdown: /^(?:---\n|# )/,
  plain: /^(?!<|---\n|# )/,
};

function problemsOf(
  expected: Expected,
  response: Response,
  body: string | null,
): readonly string[] {
  const { format, canonical } = expected;
  const { status, headers } = response;
  const type = headers.get("content-type") ?? "";
  return [
    ...(status === expected.status ? [] : [`the status is ${status}`]),
    ...(type.startsWith(`text/${format}`) ? [] : [`the type is ${type}`]),
    ...(body === null || BODY_START[format].test(body)
      ? []
      : ["the body has the other format"]),
    ...(format !== "markdown" || namesAccept(response)
      ? []
      : ["Vary does not name Accept"]),
    ...(canonical === undefined ||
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
  readonly server: Server;
  readonly lines: readonly string[];
  readonly problems: readonly string[];
  readonly htmlWithoutAccept: readonly string[];
}> {
  const ask = (method: string, address: string, accept: Accept) =>
    send(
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
  const home = await ask("HEAD", "/", BROWSER);
  const server = home.headers.has("x-vercel-cache") ? "Vercel" : "next start";
  const lines: string[] = [];
  const problems: string[] = [];
  const htmlWithoutAccept: string[] = [];
  for (const method of ["GET", "HEAD"])
    for (const expected of expectedOn(server)) {
      const { address, accept } = expected;
      const response = await ask(method, address, accept);
      const body = method === "GET" ? await response.text() : null;
      const name = `${method} ${address} as ${accept === BROWSER ? "a browser" : accept}`;
      const { headers, status } = response;
      lines.push(
        `${name}: ${status} ${headers.get("content-type")}, cache ${headers.get("x-vercel-cache") ?? "unknown"}, Vary ${headers.get("vary")}`,
      );
      if (expected.format === "html" && !namesAccept(response))
        htmlWithoutAccept.push(name);
      problems.push(
        ...problemsOf(expected, response, body).map(
          (problem) => `${name}: ${problem}`,
        ),
      );
    }
  return { server, lines, problems, htmlWithoutAccept };
}

if (import.meta.main) {
  const { positionals } = parseArgs({ allowPositionals: true });
  const [site] = positionals;
  if (site === undefined)
    throw new Error("Usage: bun tooling/page-formats.ts <address of the site>");
  const { server, lines, problems, htmlWithoutAccept } = await checkPageFormats(
    site,
    fetch,
    process.env.VERCEL_AUTOMATION_BYPASS_SECRET,
  );
  console.log(lines.join("\n"));
  console.log(
    problems.length === 0
      ? `${lines.length} answers have the status and the format that a site on ${server} must give.`
      : `\nProblems:\n${problems.join("\n")}`,
  );
  if (htmlWithoutAccept.length > 0)
    console.log(
      `${htmlWithoutAccept.length} HTML answers do not name Accept in Vary. A cache in front of the site can give this HTML to an agent.`,
    );
  process.exitCode = problems.length === 0 ? 0 : 1;
}
