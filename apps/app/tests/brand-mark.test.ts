import { describe, expect, spyOn, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import * as nextHeaders from "next/headers";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ConnectPage from "../src/app/connect/[token]/page";
import ForbiddenPage from "../src/app/forbidden";
import GuestPage from "../src/app/guest/page";
import NotFoundPage from "../src/app/not-found";
import WorkspaceNotFound from "../src/app/w/[workspaceSlug]/not-found";
import { ConnectRedeemClient } from "../src/components/connect-redeem-client";
import { InviteAcceptView } from "../src/components/invite-accept-view";
import { LoginForm } from "../src/components/login-form";
import { OAuthConsentClient } from "../src/components/oauth-consent-client";
import { OnboardingView } from "../src/components/onboarding-view";
import { WorkspaceUnavailable } from "../src/components/workspace-unavailable";
import * as api from "../src/lib/api-client";
import { CONNECT_TOKEN_HEADER } from "../src/lib/connect-route";
import type { ConnectPageManifest } from "../src/lib/contacts-model";

const ROUTER = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  push: () => {},
  replace: () => {},
  prefetch: () => {},
  bfcacheId: "test",
};

const MANIFEST: ConnectPageManifest = {
  webOrigin: "https://app.nech.dev",
  redeem: "https://app.nech.dev/api/connect/{token}/redeem",
  workspace: { name: "Acme" },
  conversation: { name: "general", kind: "public_channel" },
  inviter: { displayName: "Alice Owner", handle: "alice" },
  grant: { scopes: ["messages:read"], historyMode: "none" },
  requiresApproval: true,
  expiresAt: "2026-12-25T00:00:00.000Z",
};

function renderPage(page: ReactElement): string {
  return renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: ROUTER },
      createElement(QueryClientProvider, { client: new QueryClient() }, page),
    ),
  );
}

function brandBlock(html: string): {
  readonly icons: readonly string[];
  readonly nameAfterIcon: string;
} {
  const [, afterIcon = ""] = html.split(/<img [^>]*>/);
  return {
    icons: [...html.matchAll(/<img [^>]*src="([^"]+)"/g)].map(
      ([, source]) => source ?? "",
    ),
    nameAfterIcon: afterIcon.replace(/<[^>]+>/g, "").slice(0, 4),
  };
}

describe("a person who is new or signed out sees the Nech mark with the name", () => {
  test.each([
    [
      "sign in",
      createElement(LoginForm, { nextPath: "/", initialNotice: null }),
    ],
    [
      "sign up",
      createElement(LoginForm, {
        nextPath: "/",
        initialNotice: null,
        initialMode: "signup",
      }),
    ],
    [
      "invitation",
      createElement(InviteAcceptView, { state: { kind: "unavailable" } }),
    ],
    [
      "onboarding",
      createElement(OnboardingView, {
        email: null,
        workspaces: [],
        discoveryError: null,
      }),
    ],
    [
      "agent connect link",
      createElement(ConnectRedeemClient, { manifest: MANIFEST }),
    ],
    ["guest view", createElement(GuestPage)],
    ["forbidden page", createElement(ForbiddenPage)],
    ["not found page", createElement(NotFoundPage)],
    ["workspace not found page", createElement(WorkspaceNotFound)],
    [
      "workspace unavailable page",
      createElement(WorkspaceUnavailable, { message: "Try again." }),
    ],
  ] as const)("%s", (_name, page) => {
    expect(brandBlock(renderPage(page))).toEqual({
      icons: ["/icon.svg"],
      nameAfterIcon: "Nech",
    });
  });

  test("a dead link says what to do next and offers sign in", () => {
    const html = renderPage(createElement(NotFoundPage));
    expect(html).toContain("Ask the person who sent it for a new one.");
    expect(
      [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map(
        ([, href, label]) => [label, href],
      ),
    ).toEqual([["Sign in", "/login"]]);
  });

  test("agent connect link while the invitation service is down", async () => {
    const headersSpy = spyOn(nextHeaders, "headers").mockResolvedValue(
      new Headers({ [CONNECT_TOKEN_HEADER]: `nech_inv_${"a".repeat(43)}` }),
    );
    const manifestSpy = spyOn(
      api,
      "readConnectManifestForPage",
    ).mockResolvedValue({
      status: 503,
      body: {
        error: { code: "STORAGE_UNAVAILABLE", message: "Storage is down." },
      },
      retryAfter: null,
    });
    try {
      const html = renderPage(await ConnectPage());
      expect(brandBlock(html)).toEqual({
        icons: ["/icon.svg"],
        nameAfterIcon: "Nech",
      });
      expect(html).toContain("Storage is down.");
    } finally {
      headersSpy.mockRestore();
      manifestSpy.mockRestore();
    }
  });

  test("OAuth consent keeps the published PNG icon", () => {
    expect(
      brandBlock(
        renderPage(
          createElement(OAuthConsentClient, {
            state: { kind: "invalid", title: "Invalid", message: "Unknown" },
          }),
        ),
      ),
    ).toEqual({ icons: ["/icon-128.png"], nameAfterIcon: "Nech" });
  });
});
