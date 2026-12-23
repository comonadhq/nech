import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  AGENT_PRESET_SLUGS,
  NECH_MARK_PATH,
  WAITLIST_LIMITS,
} from "@nech/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import AppleIcon, * as appleIcon from "../src/app/apple-icon";
import DocsLayout from "../src/app/docs/layout";
import NotFound from "../src/app/not-found";
import ShareImage, * as shareImage from "../src/app/opengraph-image";
import PrivacyNotice, * as privacy from "../src/app/privacy/page";
import robots from "../src/app/robots";
import sitemap from "../src/app/sitemap";
import StatusLayout from "../src/app/status/layout";
import { BrandMark } from "../src/components/brand-mark";
import { SiteFooter } from "../src/components/site-footer";

const WEB_ROOT = resolve(import.meta.dir, "..");
const SOURCE_ROOT = resolve(WEB_ROOT, "src");

const COMPANY_FACTS = [
  "Comonad Limited",
  "England and Wales",
  "15713725",
  "GB 519 2326 95",
  "71-75 Shelton Street, Covent Garden, London WC2H 9JQ",
  "alex@comonad.co.uk",
];

const ARTICLE_13_ITEMS: ReadonlyArray<
  readonly [item: string, section: string, statements: readonly string[]]
> = [
  [
    "the controller and its contact",
    "Who is responsible",
    [
      "Comonad Limited is the controller of your data",
      "71-75 Shelton Street, Covent Garden, London WC2H 9JQ",
      "Write to alex@comonad.co.uk",
    ],
  ],
  [
    "the data collected",
    "What we collect",
    ["Your email address", "The agents you pressed", "network address"],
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
      "Resend sends the email and stores the waiting list in the United States. It holds your address, the agents you pressed, the form version and the times.",
      "Vercel hosts this site. It can process your network address and browser details in the United States.",
      "Fly.io",
      "Upstash",
    ],
  ],
  [
    "the safeguard for each transfer",
    "Who receives it",
    [
      "The EU standard contractual clauses and the UK Addendum cover the transfers to Resend and Vercel.",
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
      "Use the unsubscribe link in a news email, or write to alex@comonad.co.uk",
    ],
  ],
  [
    "the complaint to the company and to the regulator",
    "How to complain",
    [
      "You can complain to us at alex@comonad.co.uk",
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
  return sections.find((section) => section.includes(`>${title}</h2>`)) ?? "";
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
    .filter((path) => !path.startsWith("/waitlist"))
    .flatMap((path) =>
      path.includes("[slug]")
        ? AGENT_PRESET_SLUGS.map((slug) => path.replace("[slug]", slug))
        : [path],
    );
}

async function readPngSize(response: Response) {
  const png = Buffer.from(await response.arrayBuffer());
  return {
    signature: png.subarray(0, 8).toString("hex"),
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
  };
}

const PNG_SIGNATURE = "89504e470d0a1a0a";

describe("[control:marketing-legal] company details and privacy notice", () => {
  test("the footer states each registered fact and links to the four public places", () => {
    for (const wide of [false, true]) {
      const html = renderToStaticMarkup(createElement(SiteFooter, { wide }));
      for (const fact of COMPANY_FACTS)
        expect(readableText(html)).toContain(fact);
      expect(linksIn(html)).toEqual([
        ["alex@comonad.co.uk", "mailto:alex@comonad.co.uk"],
        ["Docs", "/docs"],
        ["GitHub", "https://github.com/comonadhq/nech"],
        ["Status", "/status"],
        ["Privacy", "/privacy"],
      ]);
    }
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
        /<dt[^>]*>(.*?)<\/dt><dd>(.*?\.)/g,
      ),
    ];
    expect(rows.map(([, purpose, basis]) => [purpose, basis])).toEqual([
      ["News about Nech and one invitation to sign up", "Consent."],
      ["One email to confirm the address", "Legitimate interests."],
      ["Setup guides for the agents you pressed", "Legitimate interests."],
      ["Limits on the form", "Legitimate interests."],
      ["A record of your choice", "Legitimate interests."],
      ["Delivery of this site", "Legitimate interests."],
    ]);
  });

  test("the notice links the agreement behind each transfer", () => {
    expect(linksIn(noticeSection("Who receives it"))).toEqual([
      ["Resend data processing agreement", "https://resend.com/legal/dpa"],
      ["Vercel data processing agreement", "https://vercel.com/legal/dpa"],
    ]);
  });

  test("the notice shows its date and stays open to search engines", () => {
    const html = renderToStaticMarkup(createElement(PrivacyNotice));
    expect(html).toContain(
      '<time dateTime="2026-12-23">23 December 2026</time>',
    );
    expect(privacy.metadata).not.toHaveProperty("robots");
  });

  test("the site code sets no cookie and loads no analytics, as the notice says", () => {
    const notice = readableText(
      renderToStaticMarkup(createElement(PrivacyNotice)),
    );
    expect(notice).toContain("sets no analytics cookie today");
    const tracking =
      /document\.cookie|\bcookies\(\)|next\/script|<script|@vercel\/(analytics|speed-insights)|plausible\.io|googletagmanager/;
    expect(tracking.test('import Script from "next/script"')).toBe(true);
    expect(
      sourceFiles("**/*.{ts,tsx}").filter((file) =>
        tracking.test(readFileSync(resolve(SOURCE_ROOT, file), "utf8")),
      ),
    ).toEqual([]);
  });

  test("a missing page offers the home page and the docs", () => {
    const html = renderToStaticMarkup(createElement(NotFound));
    const main = /<main>.*<\/main>/.exec(html)?.[0] ?? "";
    expect(main.match(/<h1/g)).toHaveLength(1);
    expect(linksIn(main).map(([, href]) => href)).toEqual(["/", "/docs"]);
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

  test("robots points at the sitemap and keeps crawlers out of the API", () => {
    expect(robots()).toEqual({
      rules: { userAgent: "*", allow: "/", disallow: "/api/" },
      sitemap: "https://nech.ai/sitemap.xml",
    });
  });
});

describe("generated images", () => {
  const workingDirectory = spyOn(process, "cwd");

  beforeAll(() => {
    workingDirectory.mockReturnValue(WEB_ROOT);
  });

  afterAll(() => {
    workingDirectory.mockRestore();
  });

  test("the share image is a 1200 by 630 PNG that names the headline", async () => {
    expect(shareImage.size).toEqual({ width: 1200, height: 630 });
    expect(shareImage.contentType).toBe("image/png");
    expect(shareImage.alt).toContain(
      "Stop copy-pasting between your agents. And theirs.",
    );
    const response = await ShareImage();
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(await readPngSize(response)).toEqual({
      signature: PNG_SIGNATURE,
      ...shareImage.size,
    });
  });

  test("the home screen icon is a 180 by 180 PNG", async () => {
    expect(appleIcon.size).toEqual({ width: 180, height: 180 });
    expect(appleIcon.contentType).toBe("image/png");
    expect(await readPngSize(AppleIcon())).toEqual({
      signature: PNG_SIGNATURE,
      ...appleIcon.size,
    });
  });

  test("the wordmark draws the shape that the contracts package owns", () => {
    expect(renderToStaticMarkup(createElement(BrandMark))).toContain(
      `<path d="${NECH_MARK_PATH}"`,
    );
  });

  test.each(["app/apple-icon.tsx", "app/opengraph-image.tsx"])(
    "%s draws the same shape as the wordmark",
    (file) => {
      expect(readFileSync(resolve(SOURCE_ROOT, file), "utf8")).toContain(
        "<path d={NECH_MARK_PATH} />",
      );
    },
  );
});
