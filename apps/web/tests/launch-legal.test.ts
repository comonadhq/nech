import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import DpaPage, * as dpa from "../src/app/dpa/page";
import Security, * as security from "../src/app/docs/security/page";
import PrivacyNotice from "../src/app/privacy/page";
import SubprocessorsPage, * as subprocessors from "../src/app/subprocessors/page";
import Terms from "../src/app/terms/page";
import sitemap from "../src/app/sitemap";
import { SiteFooter } from "../src/components/site-footer";
import { PUBLIC_PATHS } from "../src/content/registry";
import { pageMarkdown } from "../src/lib/public-page/page-markdown";
import { publicPage } from "../src/lib/public-page/page";
import { mainText } from "./page-text";
import { serverHtml } from "./server-html";

function readable(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ");
}

describe("launch legal pages", () => {
  test("the privacy notice covers the hosted app and keeps the waiting-list facts", async () => {
    const html = await serverHtml(createElement(PrivacyNotice));
    const text = readable(html);
    expect(text).toContain(
      "This notice covers nech.ai, its waiting list, and the hosted Nech app and API at app.nech.ai and api.nech.ai.",
    );
    expect(text).not.toContain("It does not cover the Nech app.");
    expect(text).toContain("Your email address.");
    expect(text).toContain("cookie-free Plausible Analytics");
    expect(text).toContain("News about Nech and one invitation to sign up");
    expect(text).toContain("You do not have to give us your address.");
    expect(text).toContain("Ask for a copy of your data.");
    expect(text).toContain(
      "We will acknowledge a data protection complaint within 30 days and respond without undue delay.",
    );
    expect(text).toContain(
      "You also have the right to object to processing based on legitimate interests.",
    );
    expect(text).toContain("nech.ai uses no cookies.");
    expect(text).toContain("[N]");
    expect(html).toContain('href="/dpa"');
    expect(html).toContain('href="/subprocessors"');
    expect(pageMarkdown(publicPage("/privacy"))).toContain("app.nech.ai");
  });

  test("the terms open public sign-up, name the DPA, and keep a 7-day deletion window", async () => {
    const html = await serverHtml(createElement(Terms));
    const text = readable(html);
    expect(text).toContain(
      "The hosted service is currently in beta. During beta, features may change or be removed without notice.",
    );
    expect(text).not.toContain("public sign-up closed");
    expect(text).toContain(
      "You agree to these terms when you create an account, or when you first sign in or authorise an OAuth connection after being shown these terms.",
    );
    expect(text).toContain(
      "We do not control third-party clients. We are not responsible for the output a third-party client produces",
    );
    expect(text).toContain(
      "The workspace owner can schedule deletion of the workspace in the app, under Activity, Deletion",
    );
    expect(text).toContain("An export download stays available for 7 days.");
    expect(text).toContain("Paid plans are optional.");
    expect(text).toContain("[N]");
    expect(text).not.toContain("routine backup cycle");
    expect(html).toContain('href="/dpa"');
    expect(html).toContain('href="/privacy"');
  });

  test("the security page drops operator env instructions and names AI Gateway", async () => {
    const html = await serverHtml(createElement(Security));
    const text = readable(html);
    expect(text).toContain("Internal AI");
    expect(text).toContain("Vercel AI Gateway");
    expect(text).toContain("Other processors");
    expect(text).not.toContain("NECH_RESIDENCY_ENFORCE");
    expect(text).not.toContain("NECH_AI_OFFLINE");
    expect(text).not.toContain("AI Gateway has no approved host");
    expect(security.metadata.alternates).toMatchObject({
      canonical: "/docs/security",
    });
  });

  test("the data processing terms and subprocessors pages are public records", async () => {
    expect(PUBLIC_PATHS).toContain("/dpa");
    expect(PUBLIC_PATHS).toContain("/subprocessors");
    const dpaHtml = await serverHtml(createElement(DpaPage));
    const dpaText = readable(dpaHtml);
    expect(dpaText).toContain("Data processing terms");
    expect(dpaText).toContain("Roles");
    expect(dpaText).toContain("Audits");
    expect(dpaText).toContain("Contact: privacy@nech.ai");
    expect(dpaHtml).toContain('href="/subprocessors"');
    expect(dpa.metadata.alternates).toMatchObject({ canonical: "/dpa" });

    const listHtml = await serverHtml(createElement(SubprocessorsPage));
    const listText = readable(listHtml);
    expect(listText).toContain("Resend");
    expect(listText).toContain("Vercel");
    expect(listText).toContain("Fly.io");
    expect(listText).toContain("Supabase");
    expect(listText).toContain("Trigger.dev");
    expect(listText).toContain("Upstash");
    expect(listText).toContain("Sentry");
    expect(listText).toContain("Grafana Cloud");
    expect(listText).toContain("Google");
    expect(listText).toContain("Stripe");
    expect(listText).toContain("Telegram");
    expect(subprocessors.metadata.alternates).toMatchObject({
      canonical: "/subprocessors",
    });
    expect(pageMarkdown(publicPage("/dpa"))).toContain(
      "# Data processing terms",
    );
    expect(pageMarkdown(publicPage("/subprocessors"))).toContain(
      "# Subprocessors",
    );

    const urls = sitemap().map((entry) => entry.url);
    expect(urls).toContain("https://nech.ai/dpa");
    expect(urls).toContain("https://nech.ai/subprocessors");
  });

  test("the website footer links to the data processing terms and the subprocessors", async () => {
    const html = await serverHtml(createElement(SiteFooter));
    expect(html).toContain('href="/dpa"');
    expect(html).toContain('href="/subprocessors"');
    expect(mainText(html)).toContain("Data processing");
  });
});
