import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import ConnectPage from "../src/app/connect/[token]/page";
import GuestPage from "../src/app/guest/page";
import LoginPage from "../src/app/login/page";
import { CompanyLegalFooter } from "../src/components/company-legal-footer";
import { LoginForm } from "../src/components/login-form";
import { OAuthConsentClient } from "../src/components/oauth-consent-client";
import { renderPage } from "./render-page";

const AGREEMENT =
  "By creating an account, you agree to the Terms of service and confirm you have read the Privacy notice . You must be 18 or over.";

const FOOTER =
  "Nech is operated by Comonad Limited, registered in England and Wales, company number 15713725.";

function readable(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ");
}

describe("launch legal screens of the app", () => {
  test("sign-up shows the terms agreement under Create account and Continue with Google", () => {
    const html = renderPage(
      createElement(LoginForm, {
        nextPath: "/",
        initialNotice: null,
        initialMode: "signup",
      }),
    );
    const text = readable(html);
    expect(text).toContain("Create account");
    expect(text).toContain("Continue with Google");
    expect(text).toContain(AGREEMENT);
    expect(html).toContain('href="https://nech.ai/terms"');
    expect(html).toContain('href="https://nech.ai/privacy"');
    expect(text).toContain(FOOTER);
    expect(html).toContain('href="https://nech.ai/support"');
  });

  test("the login page keeps the company footer", async () => {
    const html = renderPage(
      await LoginPage({
        searchParams: Promise.resolve({}),
      }),
    );
    expect(readable(html)).toContain(FOOTER);
  });

  test("the guest page shows the company footer", async () => {
    const html = renderPage(createElement(GuestPage));
    expect(readable(html)).toContain(FOOTER);
    expect(html).toContain('href="https://nech.ai/terms"');
    expect(html).toContain('href="https://nech.ai/privacy"');
    expect(html).toContain('href="https://nech.ai/support"');
    const page = await Bun.file(
      new URL("../src/app/guest/page.tsx", import.meta.url),
    ).text();
    const view = await Bun.file(
      new URL("../src/components/guest/guest-web-view.tsx", import.meta.url),
    ).text();
    expect(page).toContain("has-[>[data-active=true]]:h-(--nech-safe-height)");
    expect(view).toContain("min-h-0 w-full max-w-screen-2xl flex-1");
    expect(view).not.toContain(
      "h-[calc(100dvh-var(--nech-safe-top)-var(--nech-safe-bottom))]",
    );
  });

  test("the OAuth consent screen shows the company footer", async () => {
    const html = renderPage(
      createElement(OAuthConsentClient, {
        state: {
          kind: "invalid",
          nextStep: "sign_in_again",
          title: "Invalid authorization request",
          message: "Duplicate OAuth query parameters are not allowed.",
        },
      }),
    );
    expect(readable(html)).toContain("Invalid authorization request");
    const footer = renderPage(createElement(CompanyLegalFooter));
    expect(readable(footer)).toContain(FOOTER);
    expect(footer).toContain('href="https://nech.ai/terms"');
    const layout = await Bun.file(
      new URL("../src/app/oauth/layout.tsx", import.meta.url),
    ).text();
    expect(layout).toContain("CompanyLegalFooter");
  });

  test("a connect invitation page can show the company footer from its route module", async () => {
    expect(ConnectPage).toBeDefined();
    const source = await Bun.file(
      new URL("../src/app/connect/[token]/page.tsx", import.meta.url),
    ).text();
    expect(source).toContain("CompanyLegalFooter");
  });
});
