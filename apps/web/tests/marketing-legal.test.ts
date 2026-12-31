import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { AGENT_PRESET_SLUGS, WAITLIST_LIMITS } from "@nech/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { decodePngPixels } from "../../../tests/png-pixels";
import AppleIcon, * as appleIcon from "../src/app/apple-icon";
import DocsLayout from "../src/app/docs/layout";
import NotFound from "../src/app/not-found";
import PrivacyNotice, * as privacy from "../src/app/privacy/page";
import { API_RESOURCES } from "../src/content/api-resources";
import sitemap from "../src/app/sitemap";
import StatusLayout from "../src/app/status/layout";
import { SiteFooter } from "../src/components/site-footer";

const WEB_ROOT = resolve(import.meta.dir, "..");
const SOURCE_ROOT = resolve(WEB_ROOT, "src");

const COMPANY_FACTS = [
  "Comonad Limited",
  "England and Wales",
  "15713725",
  "GB 519 2326 95",
  "71-75 Shelton Street, Covent Garden, London WC2H 9JQ",
  "support@nech.ai",
];

const ARTICLE_13_ITEMS: ReadonlyArray<
  readonly [item: string, section: string, statements: readonly string[]]
> = [
  [
    "the controller and its contact",
    "Who is responsible",
    [
      "Comonad Limited is the controller",
      "registered with the Information Commissioner's Office, number ZB690438",
      "71-75 Shelton Street, Covent Garden, London WC2H 9JQ",
      "Write to privacy@nech.ai",
    ],
  ],
  [
    "the data collected",
    "What we collect",
    [
      "Your email address",
      "cookie-free Plausible Analytics",
      "The agents you pressed",
      "The version of the form, the time you sent it and, if you confirmed with the link in our email, the time you confirmed",
      "network address",
    ],
  ],
  [
    "an address that another person typed",
    "What we collect",
    [
      "If you did not join, use the unsubscribe link in our news email, and we send you no more news.",
      "To have your address deleted, write to privacy@nech.ai",
    ],
  ],
  [
    "the reason to store the agents",
    "Why we use it",
    ["We keep the agents you pressed, the form version and the times"],
  ],
  [
    "each recipient and what it holds",
    "Who receives it",
    [
      "Resend sends waiting-list and service email, stores the waiting list, and handles email sent through a workspace email connection. United States.",
      "Vercel hosts nech.ai and the app (London), and runs Vercel AI Gateway for internal AI features.",
      "Fly.io",
      "Upstash",
      "Supabase",
      "Plausible Insights OÜ counts visits to this site",
    ],
  ],
  [
    "the safeguard for each transfer",
    "Who receives it",
    [
      "Where data goes outside the UK, we rely on UK adequacy regulations (for the EU and EEA) or on the EU standard contractual clauses with the UK Addendum, or the UK International Data Transfer Agreement, as set out in each provider's data processing terms.",
    ],
  ],
  [
    "the retention of each kind of data",
    "How long we keep it",
    [
      `${WAITLIST_LIMITS.linkLifetimeMs / 3_600_000} hours`,
      "Resend keeps a copy of each email that it sent for 30 days",
      "the agents you pressed and the other details stored with it 12 months after we send the invitation",
      "Vercel keeps the request logs of this site for the period that our hosting plan sets, which is 30 days at most.",
      "Plausible keeps the visit records for as long as our account is active.",
      "expire within one hour",
    ],
  ],
  [
    "the rights",
    "Your rights",
    [
      "Ask for a copy of your data.",
      "Ask us to correct it.",
      "Ask us to delete it.",
      "Ask us to limit how we use it.",
      "Ask for your data in a form that another service can read.",
      "You can object at any time when we rely on legitimate interests.",
    ],
  ],
  [
    "how to withdraw consent",
    "Your choice",
    [
      "You can withdraw your consent at any time.",
      "Use the unsubscribe link in a news email, or write to privacy@nech.ai",
    ],
  ],
  [
    "the complaint to the company and to the regulator",
    "How to complain",
    [
      "You can complain to us at privacy@nech.ai",
      "We will acknowledge a data protection complaint within 30 days and respond without undue delay.",
      "Information Commissioner",
    ],
  ],
  [
    "that the address is a choice",
    "Your choice",
    ["You do not have to give us your address"],
  ],
  [
    "that no decision is automated",
    "Your choice",
    ["We make no automated decision"],
  ],
];

function sourceFiles(pattern: string): readonly string[] {
  return [...new Bun.Glob(pattern).scanSync(SOURCE_ROOT)].sort();
}

function readableText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ");
}

function linksIn(html: string): ReadonlyArray<readonly [string, string]> {
  return [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map(
    ([, href, label]) => [readableText(label ?? ""), href ?? ""] as const,
  );
}

function noticeSection(title: string): string {
  const html = renderToStaticMarkup(createElement(PrivacyNotice));
  const sections = html.match(/<section.*?<\/section>/g) ?? [];
  return (
    sections.find((section) => section.includes(`>${title}</a></h2>`)) ?? ""
  );
}

function footerOf(html: string): string {
  return /<footer.*<\/footer>/.exec(html)?.[0] ?? "";
}

function publicPagePaths(): readonly string[] {
  return sourceFiles("app/**/page.tsx")
    .map(
      (file) =>
        dirname(file)
          .replace(/^app/, "")
          .replace(/\/\([^/]+\)/g, "") || "/",
    )
    .filter((path) => !path.startsWith("/waitlist") && path !== "/status")
    .flatMap((path) => {
      if (path.includes("[slug]"))
        return AGENT_PRESET_SLUGS.map((slug) => path.replace("[slug]", slug));
      if (path.includes("[group]"))
        return API_RESOURCES.map((group) => path.replace("[group]", group));
      return [path];
    });
}

describe("[control:marketing-legal] company details and privacy notice", () => {
  test("each company line of the footer fits the 83 characters of a page line", () => {
    const html = renderToStaticMarkup(createElement(SiteFooter));
    const lines = [...html.matchAll(/<p(?: [^>]*)?>(.*?)<\/p>/g)].map(
      ([, line = ""]) => readableText(line),
    );
    expect(lines).toContain("VAT number GB 519 2326 95.");
    expect(lines.filter((line) => line.length > 83)).toEqual([]);
  });

  test("the footer states each registered fact and groups the links to the public places and to the app", () => {
    const html = renderToStaticMarkup(createElement(SiteFooter));
    for (const fact of COMPANY_FACTS)
      expect(readableText(html)).toContain(fact);
    const groups = [
      ...html.matchAll(/<h2[^>]*>([^<]+)<\/h2><ul[^>]*>(.*?)<\/ul>/g),
    ].map(([, title, list]) => [title, linksIn(list ?? "")]);
    expect(groups).toEqual([
      [
        "Product",
        [
          ["Updates", "/updates"],
          ["Changelog", "/changelog"],
          ["Status", "https://status.nech.ai"],
          ["GitHub", "https://github.com/comonadhq/nech"],
          ["Sign in", "https://app.nech.ai/login"],
        ],
      ],
      [
        "Docs",
        [
          ["Overview", "/docs"],
          ["Quickstarts", "/docs/quickstarts"],
          ["Agent guides", "/docs/agents"],
          ["API reference", "/docs/api"],
          ["Security", "/docs/security"],
        ],
      ],
      [
        "Compare",
        [
          ["All comparisons", "/compare"],
          ["Nech and Slack", "/compare/slack"],
          ["Nech and Mattermost", "/compare/mattermost"],
          ["Nech and AgentMail", "/compare/agentmail"],
          ["Nech and A2A", "/compare/a2a"],
        ],
      ],
      [
        "Company",
        [
          ["About", "/about"],
          ["Glossary", "/glossary"],
          ["Support", "/support"],
          ["Privacy", "/privacy"],
          ["Terms", "/terms"],
        ],
      ],
      [
        "Legal",
        [
          ["Data processing", "/dpa"],
          ["Subprocessors", "/subprocessors"],
        ],
      ],
    ]);
    expect(linksIn(html)).toContainEqual([
      "support@nech.ai",
      "mailto:support@nech.ai",
    ]);
    expect(
      readableText(html).match(
        /Product names and logos belong to their owners\. They do not endorse Nech\./g,
      ),
    ).toHaveLength(1);
  });

  test.each([
    ["docs", createElement(DocsLayout, null, "Page body")],
    ["status", createElement(StatusLayout, null, "Page body")],
    ["not found", createElement(NotFound)],
    ["privacy", createElement(PrivacyNotice)],
  ] as const)(
    "%s ends with one footer that adds no term or definition",
    (_name, page) => {
      const html = renderToStaticMarkup(page);
      expect(html).toMatch(/<\/main><footer.*<\/footer><\/div>$/);
      expect(html.match(/<footer/g)).toHaveLength(1);
      expect(footerOf(html)).not.toMatch(/<(dl|dt|dd|dfn)\b/);
    },
  );

  test.each([...ARTICLE_13_ITEMS])(
    "the notice covers %s",
    (_item, section, statements) => {
      const text = readableText(noticeSection(section));
      for (const statement of statements) expect(text).toContain(statement);
    },
  );

  test("the notice gives each purpose its own lawful basis", () => {
    const rows = [
      ...noticeSection("Why we use it").matchAll(
        /<dt[^>]*>(.*?)<\/dt><dd>(.*?\.)[^<]*/g,
      ),
    ];
    expect(
      rows.map(([, purpose, basis]) => [
        readableText(purpose ?? ""),
        readableText(basis ?? ""),
      ]),
    ).toEqual([
      ["News about Nech and one invitation to sign up", "Consent."],
      [
        "One email to confirm the address, if you left the list before",
        "Legitimate interests.",
      ],
      ["Setup guides for the agents you pressed", "Legitimate interests."],
      ["Limits on the form", "Legitimate interests."],
      ["A record of your choice", "Legitimate interests."],
      ["Delivery of this site", "Legitimate interests."],
      ["Measure visits to this site", "Legitimate interests."],
      [
        "Create and secure your account and workspace",
        "Contract (to provide the service you asked for).",
      ],
      [
        "Store and deliver workspace content, including to AI clients and guests you or the workspace authorise",
        "Contract, on the workspace owner's instructions.",
      ],
      [
        "Suggest memories and detect conflicting memories",
        "Contract, on the workspace owner's instructions.",
      ],
      [
        "Send service emails, such as invitations and notices about your account",
        "Contract.",
      ],
      [
        "Keep the service secure, prevent abuse and fix errors",
        "Legitimate interests (keeping the service and its users safe).",
      ],
      [
        "Keep audit records and meet legal duties",
        "Legal obligation, and legitimate interests in keeping reliable records.",
      ],
      [
        "Billing and tax records, if you buy a paid plan",
        "Contract, and legal obligation.",
      ],
    ]);
    expect(rows[0]?.[0]).toContain("You ask for both when you send the form.");
  });

  test("the notice promises no email to a new person and no deletion by the unsubscribe link", () => {
    const text = readableText(
      renderToStaticMarkup(createElement(PrivacyNotice)),
    );
    expect(text).not.toContain("ignore the email");
    expect(text).toContain(
      "A deleted address can join again with the form, also when another person types it.",
    );
  });

  test("the notice links the agreement behind each transfer", () => {
    expect(linksIn(noticeSection("Who receives it"))).toEqual([
      ["Who receives it", "#who-receives-it"],
      ["subprocessors", "/subprocessors"],
      ["data processing terms", "/dpa"],
    ]);
  });

  test("the notice shows its date and stays open to search engines", () => {
    const html = renderToStaticMarkup(createElement(PrivacyNotice));
    expect(html).toContain(
      '<time dateTime="2026-12-31">31 December 2026</time>',
    );
    expect(privacy.metadata).not.toHaveProperty("robots");
  });

  test("the site code sets no cookie and loads only cookie-free Plausible, as the notice says", () => {
    const notice = readableText(
      renderToStaticMarkup(createElement(PrivacyNotice)),
    );
    expect(notice).toContain("cookie-free Plausible Analytics");
    expect(notice).not.toContain("loads no analytics script");
    const tracking =
      /document\.cookie|\bcookies\(\)|next\/script|<script|@vercel\/(analytics|speed-insights)|plausible\.io|googletagmanager/;
    expect(tracking.test('import Script from "next/script"')).toBe(true);
    expect(
      sourceFiles("**/*.{ts,tsx}").filter((file) =>
        tracking.test(readFileSync(resolve(SOURCE_ROOT, file), "utf8")),
      ),
    ).toEqual(["app/layout.tsx", "components/json-ld.tsx"]);
  });

  test("a missing page shows an unplugged cord and offers the home page and the docs", () => {
    const html = renderToStaticMarkup(createElement(NotFound));
    const main = /<main.*<\/main>/.exec(html)?.[0] ?? "";
    expect(
      [...main.matchAll(/<h1[^>]*>(.*?)<\/h1>/g)].map(([, title]) => title),
    ).toEqual(["This line is not connected"]);
    expect(linksIn(main).map(([, href]) => href)).toEqual([
      "https://nech.ai/",
      "/docs",
    ]);

    const [socket = [], plug = []] = [
      ...main.matchAll(/translate\(([\d.]+) ([\d.]+)\)/g),
    ].map(([, x, y]) => [Number(x), Number(y)]);
    const [socketX = 0, socketY = 0] = socket;
    const [plugX = 0, plugY = 0] = plug;
    const radius = Number(/<circle r="(\d+)"/.exec(main)?.[1]);
    expect(socketX).toBe(radius);
    expect(
      Math.hypot(plugX - socketX, plugY - socketY) / radius,
    ).toBeGreaterThan(2);
  });
});

describe("site metadata routes", () => {
  test("the sitemap lists each public page once on the public origin", () => {
    expect(
      sitemap()
        .map((entry) => entry.url)
        .sort(),
    ).toEqual(
      publicPagePaths()
        .map((path) => new URL(path, "https://nech.ai").href)
        .sort(),
    );
  });
});

describe("generated images", () => {
  test("the home screen icon is a 180 by 180 PNG", async () => {
    expect(appleIcon.size).toEqual({ width: 180, height: 180 });
    expect(appleIcon.contentType).toBe("image/png");
    const { width, height } = decodePngPixels(
      new Uint8Array(await AppleIcon().arrayBuffer()),
    );
    expect({ width, height }).toEqual(appleIcon.size);
  });
});
