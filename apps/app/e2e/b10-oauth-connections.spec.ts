import {
  assertZeroAxeViolations,
  closeContext,
  createSupabaseUser,
  deleteSupabaseUser,
  isRecord,
  test,
} from "./support/harness";
import { openConnections } from "./support/people";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import * as http from "node:http";

import { AI_SETUP_FAILURES } from "@nech/contracts";
import { expect, type Page } from "@playwright/test";
import postgres from "postgres";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";
import { stackSetting } from "../../../tooling/stack-settings";

const WEB_ORIGIN = process.env.NECH_WEB_ORIGIN ?? "http://localhost:3700";
const API_ORIGIN = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";
const ADMIN_DB_URL = stackSetting("NECH_TEST_ADMIN_DB_URL");

function makePkce(): { readonly verifier: string; readonly challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256")
    .update(verifier, "utf8")
    .digest("base64url");
  return { verifier, challenge };
}

async function signInForm(
  page: Page,
  email: string,
  password: string,
): Promise<void> {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test.describe("B10/S1 MCP OAuth 2.1 browser consent and admin Connections/Deliveries UI", () => {
  const admin = postgres(ADMIN_DB_URL, { max: 2, prepare: false });
  const createdUserIds: string[] = [];
  const createdClientIds: string[] = [];
  let callbackServer: http.Server;
  let callbackPort = 0;

  const ownerEmail = `b10-owner-${randomUUID().slice(0, 8)}@nech.test`;
  const ownerPassword = `OwnerPass!${randomUUID().slice(0, 8)}`;
  const memberEmail = `b10-member-${randomUUID().slice(0, 8)}@nech.test`;
  const memberPassword = `MemberPass!${randomUUID().slice(0, 8)}`;
  const outsiderEmail = `b10-outsider-${randomUUID().slice(0, 8)}@nech.test`;
  const outsiderPassword = `OutsiderPass!${randomUUID().slice(0, 8)}`;

  const wsId = randomUUID();
  const wsSlug = `b10-e2e-${wsId.slice(0, 8)}`;
  const wsName = "B10 E2E Workspace";
  const convGeneralId = randomUUID();
  let ownerUserId = "";
  let memberUserId = "";
  let outsiderUserId = "";
  let ownerPartId = "";
  let memberPartId = "";

  test.beforeAll(async () => {
    callbackServer = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(
        "<!doctype html><html><body><h1>Callback Received</h1></body></html>",
      );
    });
    await new Promise<void>((resolve) => {
      callbackServer.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = callbackServer.address();
    if (addr === null || typeof addr === "string") {
      throw new Error("failed to bind OAuth callback loopback server");
    }
    callbackPort = addr.port;

    [ownerUserId, memberUserId, outsiderUserId] = await Promise.all([
      createSupabaseUser(ownerEmail, ownerPassword),
      createSupabaseUser(memberEmail, memberPassword),
      createSupabaseUser(outsiderEmail, outsiderPassword),
    ]);
    createdUserIds.push(ownerUserId, memberUserId, outsiderUserId);

    ownerPartId = randomUUID();
    memberPartId = randomUUID();

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsId}::uuid, ${wsSlug}, ${wsName})`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'B10 Owner'),
      (${memberPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${memberUserId}::uuid, 'B10 Member')`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convGeneralId}::uuid, ${wsId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convGeneralId}::uuid, ${wsId}::uuid, 'general', 'General', 'B10 E2E general')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${convGeneralId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsId}::uuid, ${convGeneralId}::uuid, ${memberPartId}::uuid, 'member')`;
  });

  test.afterAll(async () => {
    await new Promise<void>((resolve) => callbackServer.close(() => resolve()));
    await Promise.all(createdUserIds.map((id) => deleteSupabaseUser(id)));
    for (const id of createdClientIds) {
      await admin`delete from private.oauth_authorization_codes where client_id = ${id}::uuid`;
      await admin`delete from private.oauth_refresh_tokens where client_id = ${id}::uuid`;
      await admin`delete from private.oauth_clients where id = ${id}::uuid`;
    }
    await admin.end({ timeout: 5 });
  });

  test("[control:b10-oauth-web-handoff] [control:b10-web-a11y-oauth] proves OAuth 2.1 discovery, security headers, unverified inline block, login cookie resume, logout clear, non-admin verified Deny, admin approval, /mcp tool calls, and refresh replay revocation", async ({
    browser,
  }) => {
    const prmRes = await fetch(
      `${API_ORIGIN}/.well-known/oauth-protected-resource/mcp`,
    );
    expect(prmRes.status).toBe(200);
    const prmJson: unknown = await prmRes.json();
    expect(isRecord(prmJson)).toBe(true);
    if (!isRecord(prmJson)) {
      throw new Error("expected protected resource metadata object");
    }
    expect(Array.isArray(prmJson.authorization_servers)).toBe(true);
    if (
      !Array.isArray(prmJson.authorization_servers) ||
      typeof prmJson.authorization_servers[0] !== "string"
    ) {
      throw new Error("expected non-empty authorization_servers array");
    }
    expect(prmJson.resource_name).toBe("Nech MCP");
    expect(prmJson.resource_documentation).toBe("https://nech.ai/docs/mcp");

    const asRes = await fetch(
      `${prmJson.authorization_servers[0]}/.well-known/oauth-authorization-server`,
    );
    expect(asRes.status).toBe(200);
    const asJson: unknown = await asRes.json();
    expect(isRecord(asJson)).toBe(true);
    if (!isRecord(asJson)) {
      throw new Error("expected authorization server metadata object");
    }
    expect(asJson.authorization_endpoint).toBe(`${WEB_ORIGIN}/oauth/authorize`);
    expect(asJson.service_documentation).toBe("https://nech.ai/docs/mcp");
    expect(asJson.client_id_metadata_document_supported).toBe(true);

    const oidcRes = await fetch(
      `${prmJson.authorization_servers[0]}/.well-known/openid-configuration`,
    );
    expect(oidcRes.status).toBe(200);
    const oidcJson: unknown = await oidcRes.json();
    expect(oidcJson).toEqual(asJson);

    const dcrRes = await fetch(String(asJson.registration_endpoint), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Playwright MCP Client",
        redirect_uris: ["http://127.0.0.1/callback"],
        token_endpoint_auth_method: "none",
        logo_uri: "https://cdn.example.com/playwright-logo.png",
        client_uri: "https://example.com",
        policy_uri: "https://example.com/privacy",
        tos_uri: "https://example.com/terms",
      }),
    });
    expect(dcrRes.status).toBe(201);
    const dcrJson: unknown = await dcrRes.json();
    expect(isRecord(dcrJson)).toBe(true);
    if (!isRecord(dcrJson)) return;
    expect(dcrJson.logo_uri).toBe(
      "https://cdn.example.com/playwright-logo.png",
    );
    const clientId = String(dcrJson.client_id);

    const callbackUrl = `http://127.0.0.1:${callbackPort}/callback`;

    const badContext = await browser.newContext();
    const badPage = await badContext.newPage();
    try {
      const badResp = await badPage.goto(
        `${WEB_ORIGIN}/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent("https://evil.example.com/steal")}&response_type=code&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&state=never-redirect`,
      );
      expect(badResp?.headers()["x-frame-options"]).toBe("DENY");
      expect(badResp?.headers()["content-security-policy"]).toContain(
        "frame-ancestors 'none'",
      );
      expect(badResp?.headers()["referrer-policy"]).toBe("no-referrer");
      expect(badResp?.headers()["cache-control"]).toContain("no-store");
      expect(badPage.url()).toContain("/oauth/authorize");
      await expect(
        badPage.getByRole("heading", { name: "Invalid authorization request" }),
      ).toBeVisible();
      await assertZeroAxeViolations(badPage, "oauth-authorize-invalid");
    } finally {
      await closeContext(badContext);
    }

    const outsiderOAuthContext = await browser.newContext();
    const outsiderOAuthPage = await outsiderOAuthContext.newPage();
    try {
      const outsiderPkce = makePkce();
      const outsiderState = `deny-state-${randomUUID().slice(0, 8)}`;
      const authUrl = new URL(`${WEB_ORIGIN}/oauth/authorize`);
      authUrl.searchParams.set("client_id", clientId);
      authUrl.searchParams.set("redirect_uri", callbackUrl);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("code_challenge", outsiderPkce.challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("scope", "messages:read messages:send");
      authUrl.searchParams.set("state", outsiderState);

      const logoRequests: {
        readonly url: string;
        readonly referer: string | undefined;
      }[] = [];
      await outsiderOAuthPage.route(
        "https://cdn.example.com/**",
        async (route) => {
          const request = route.request();
          logoRequests.push({
            url: request.url(),
            referer: request.headers()["referer"],
          });
          await route.abort();
        },
      );

      await outsiderOAuthPage.goto(authUrl.toString());
      await expect(
        outsiderOAuthPage.getByRole("heading", {
          name: /Sign in to connect Playwright MCP Client/,
        }),
      ).toBeVisible();
      await expect(
        outsiderOAuthPage.getByRole("img", { name: "Nech logo" }),
      ).toBeVisible();
      await expect(
        outsiderOAuthPage.getByText("Operated by Comonad Limited · nech.ai"),
      ).toBeVisible();
      await expect(outsiderOAuthPage.getByRole("contentinfo")).toContainText(
        "Comonad Limited",
      );
      await expect(
        outsiderOAuthPage.getByText("Client-declared details"),
      ).toBeVisible();
      await expect(
        outsiderOAuthPage.getByRole("button", {
          name: "Preview client logo (cdn.example.com)",
        }),
      ).toBeVisible();
      expect(logoRequests).toHaveLength(0);
      await assertZeroAxeViolations(
        outsiderOAuthPage,
        "oauth-authorize-signed-out",
      );

      await outsiderOAuthPage
        .getByRole("button", { name: "Sign in to continue" })
        .click();
      await outsiderOAuthPage.waitForURL("**/login?next=%2Foauth%2Fcontinue");
      const pendingCookies = await outsiderOAuthContext.cookies();
      const pendingOAuthCookie = pendingCookies.find(
        (cookie) =>
          cookie.name === "nech_pending_oauth" ||
          cookie.name === "__Host-nech_pending_oauth",
      );
      expect(pendingOAuthCookie).toBeDefined();
      if (pendingOAuthCookie === undefined) {
        throw new Error("expected pending OAuth cookie");
      }
      expect(pendingOAuthCookie.value.length).toBeLessThanOrEqual(3500);
      const cookieParts = pendingOAuthCookie.value.split(".");
      expect(cookieParts).toHaveLength(2);
      const encodedPayload = cookieParts[0];
      if (encodedPayload === undefined) {
        throw new Error("expected pending OAuth cookie payload segment");
      }
      const decodedPayloadJson = Buffer.from(
        encodedPayload,
        "base64url",
      ).toString("utf8");
      const decodedPayload: unknown = JSON.parse(decodedPayloadJson);
      expect(isRecord(decodedPayload)).toBe(true);
      if (!isRecord(decodedPayload)) {
        throw new Error("expected JSON object in pending OAuth cookie");
      }
      expect(Object.keys(decodedPayload).sort()).toEqual([
        "client_id",
        "code_challenge",
        "code_challenge_method",
        "issuedAtMs",
        "redirect_uri",
        "response_type",
        "scope",
        "state",
      ]);
      expect(decodedPayload.client_id).toBe(clientId);
      expect(decodedPayloadJson).not.toContain("cdn.example.com");
      expect(decodedPayloadJson).not.toContain("playwright-logo.png");
      expect(decodedPayloadJson).not.toContain("example.com");
      expect(outsiderOAuthPage.url()).not.toContain(outsiderPkce.challenge);
      expect(outsiderOAuthPage.url()).not.toContain(outsiderState);
      expect(outsiderOAuthPage.url()).not.toContain(clientId);

      await signInForm(outsiderOAuthPage, outsiderEmail, outsiderPassword);
      await outsiderOAuthPage.waitForURL("**/oauth/continue");
      await expect(
        outsiderOAuthPage.getByRole("heading", {
          name: AI_SETUP_FAILURES.workspace_missing.title,
        }),
      ).toBeVisible();
      await expect(
        outsiderOAuthPage.getByText("Client-declared details"),
      ).toBeVisible();
      expect(logoRequests).toHaveLength(0);
      await outsiderOAuthPage
        .getByRole("button", {
          name: "Preview client logo (cdn.example.com)",
        })
        .click();
      await expect(
        outsiderOAuthPage.getByText(
          "Client logo could not be loaded from cdn.example.com.",
        ),
      ).toBeVisible();
      expect(logoRequests).toEqual([
        {
          url: "https://cdn.example.com/playwright-logo.png",
          referer: undefined,
        },
      ]);
      await expect(
        outsiderOAuthPage.getByRole("button", { name: "Allow", exact: true }),
      ).toHaveCount(0);
      await assertZeroAxeViolations(
        outsiderOAuthPage,
        "oauth-continue-no-workspace",
      );

      await outsiderOAuthPage
        .getByRole("button", { name: "Deny", exact: true })
        .click();
      await outsiderOAuthPage.waitForURL((url) =>
        url.toString().startsWith(callbackUrl),
      );
      const deniedParams = new URL(outsiderOAuthPage.url()).searchParams;
      expect(deniedParams.get("error")).toBe("access_denied");
      expect(deniedParams.get("error_description")).toBe(
        `${AI_SETUP_FAILURES.denied.title}. ${AI_SETUP_FAILURES.denied.nextStep}`,
      );
      expect(deniedParams.get("state")).toBe(outsiderState);
    } finally {
      await closeContext(outsiderOAuthContext);
    }

    const logoutContext = await browser.newContext();
    const logoutPage = await logoutContext.newPage();
    try {
      const pkceLogout = makePkce();
      const authUrl = new URL(`${WEB_ORIGIN}/oauth/authorize`);
      authUrl.searchParams.set("client_id", clientId);
      authUrl.searchParams.set("redirect_uri", callbackUrl);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("code_challenge", pkceLogout.challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("state", "logout-clear-check");

      await logoutPage.goto(authUrl.toString());
      await logoutPage
        .getByRole("button", { name: "Sign in to continue" })
        .click();
      await logoutPage.waitForURL("**/login?next=%2Foauth%2Fcontinue");
      await signInForm(logoutPage, ownerEmail, ownerPassword);
      await logoutPage.waitForURL("**/oauth/continue");

      const logoutStatus = await logoutPage.evaluate(async () => {
        const res = await fetch("/api/auth/logout", { method: "POST" });
        return res.status;
      });
      expect(logoutStatus).toBe(200);

      await logoutPage.goto(`${WEB_ORIGIN}/login?next=%2Foauth%2Fcontinue`);
      await signInForm(logoutPage, ownerEmail, ownerPassword);
      await logoutPage.waitForURL("**/oauth/continue");
      await expect(
        logoutPage.getByRole("heading", {
          name: "No pending authorization request",
        }),
      ).toBeVisible();
    } finally {
      await closeContext(logoutContext);
    }

    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    try {
      const ownerPkce = makePkce();
      const ownerState = `approve-state-${randomUUID().slice(0, 8)}`;
      const authUrl = new URL(`${WEB_ORIGIN}/oauth/authorize`);
      authUrl.searchParams.set("client_id", clientId);
      authUrl.searchParams.set("redirect_uri", callbackUrl);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("code_challenge", ownerPkce.challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("scope", "messages:read messages:send");
      authUrl.searchParams.set("state", ownerState);

      await ownerPage.goto(authUrl.toString());
      await ownerPage
        .getByRole("button", { name: "Sign in to continue" })
        .click();
      await ownerPage.waitForURL("**/login?next=%2Foauth%2Fcontinue");
      await signInForm(ownerPage, ownerEmail, ownerPassword);
      await ownerPage.waitForURL("**/oauth/continue");

      await expect(
        ownerPage.getByRole("heading", {
          name: `Allow Playwright MCP Client to join ${wsName}?`,
        }),
      ).toBeVisible();
      await expect(
        ownerPage.getByTestId("oauth-access-destination"),
      ).toHaveText("This device");
      await assertZeroAxeViolations(ownerPage, "oauth-continue-admin");

      await ownerPage.getByRole("button", { name: "Change details" }).click();
      await ownerPage
        .getByLabel("Name of the new AI")
        .fill("E2E OAuth MCP Bot");
      await assertZeroAxeViolations(ownerPage, "oauth-continue-admin-details");
      await ownerPage
        .getByRole("button", { name: "Allow", exact: true })
        .click();
      await ownerPage.waitForURL((url) =>
        url.toString().startsWith(callbackUrl),
      );
      const callbackParams = new URL(ownerPage.url()).searchParams;
      const code = callbackParams.get("code");
      expect(code).not.toBeNull();
      expect(callbackParams.get("state")).toBe(ownerState);
      if (code === null) return;

      const tokenRes = await fetch(String(asJson.token_endpoint), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientId,
          code,
          redirect_uri: callbackUrl,
          code_verifier: ownerPkce.verifier,
        }).toString(),
      });
      expect(tokenRes.status).toBe(200);
      const tokenJson: unknown = await tokenRes.json();
      expect(isRecord(tokenJson)).toBe(true);
      if (!isRecord(tokenJson)) return;
      const access1 = String(tokenJson.access_token);
      const refresh1 = String(tokenJson.refresh_token);
      expect(access1.startsWith("nech_mcp_")).toBe(true);
      expect(refresh1.startsWith("nech_mrf_")).toBe(true);

      const mcpRes = await fetch(String(prmJson.resource), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${access1}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "workspaces_shell", arguments: {} },
        }),
      });
      expect(mcpRes.status).toBe(200);
      expect(await mcpRes.text()).toContain(wsId);

      const refreshRes = await fetch(String(asJson.token_endpoint), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: clientId,
          refresh_token: refresh1,
        }).toString(),
      });
      expect(refreshRes.status).toBe(200);
      const refreshedJson: unknown = await refreshRes.json();
      expect(isRecord(refreshedJson)).toBe(true);
      if (!isRecord(refreshedJson)) return;
      const access2 = String(refreshedJson.access_token);

      const replayRes = await fetch(String(asJson.token_endpoint), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: clientId,
          refresh_token: refresh1,
        }).toString(),
      });
      expect(replayRes.status).toBe(400);

      const revokedMcp = await fetch(String(prmJson.resource), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${access2}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/list",
          params: {},
        }),
      });
      expect(revokedMcp.status).toBe(401);
    } finally {
      await closeContext(ownerContext);
    }
  });

  test("[control:b10-web-connections-edge] [control:b10-web-a11y-connections] enforces 403/404 gates, Connections CRUD with SSRF preservation, PAT rotation, MCP non-rotate, copy-once secret hygiene, signing secrets, dead-letter redrive, and 0 axe violations", async ({
    browser,
  }) => {
    const memberContext = await browser.newContext();
    const memberPage = await memberContext.newPage();
    try {
      await memberPage.goto(`${WEB_ORIGIN}/login`);
      await signInForm(memberPage, memberEmail, memberPassword);
      await memberPage.waitForURL(`**/w/${wsSlug}`);
      await openConnections(memberPage);
      await memberPage.waitForURL(`**/w/${wsSlug}/connections`);

      const memberConnResp = await memberPage.goto(
        `${WEB_ORIGIN}/w/${wsSlug}/connections`,
      );
      expect(memberConnResp?.status()).toBe(200);
      await expect(
        memberPage.getByRole("heading", {
          name: "Connections and keys",
        }),
      ).toBeVisible();
      await expect(
        memberPage.getByRole("tab", { name: "Failed deliveries" }),
      ).toBeVisible();
      await expect(
        memberPage.getByRole("tab", { name: "Waiting to send" }),
      ).toBeVisible();
      await assertZeroAxeViolations(memberPage, "connections-member");

      const probeId = randomUUID();
      const probeSecretId = randomUUID();
      const memberStatuses = await memberPage.evaluate(
        async ({ slug, targetId, secretId, headers }) => {
          const listRes = await fetch(`/api/workspaces/${slug}/connections`);
          const listBody: unknown = await listRes.json();
          const deliveriesRes = await fetch(
            `/api/workspaces/${slug}/deliveries`,
          );
          const deliveriesBody: unknown = await deliveriesRes.json();
          const patchRes = await fetch(
            `/api/workspaces/${slug}/connections/${targetId}`,
            {
              method: "PATCH",
              headers,
              body: JSON.stringify({
                destinationUrl: "https://hooks.example.com/blocked",
              }),
            },
          );
          const secretsRes = await fetch(
            `/api/workspaces/${slug}/connections/${targetId}/secrets`,
            {
              method: "POST",
              headers,
              body: JSON.stringify({ purpose: "outbound_sign" }),
            },
          );
          const revokeSecretRes = await fetch(
            `/api/workspaces/${slug}/connections/${targetId}/secrets/${secretId}/revoke`,
            {
              method: "POST",
              headers,
              body: JSON.stringify({}),
            },
          );
          return {
            list: listRes.status,
            listBody,
            deliveries: deliveriesRes.status,
            deliveriesBody,
            patch: patchRes.status,
            secrets: secretsRes.status,
            revokeSecret: revokeSecretRes.status,
          };
        },
        {
          slug: wsSlug,
          targetId: probeId,
          secretId: probeSecretId,
          headers: {
            "content-type": "application/json",
            [EXPECTED_PERSON_ID_HEADER]: memberUserId,
          },
        },
      );
      expect(memberStatuses.list).toBe(200);
      expect(memberStatuses.listBody).toEqual({ connections: [] });
      expect(memberStatuses.deliveries).toBe(200);
      expect(memberStatuses.deliveriesBody).toEqual({
        items: [],
        hasMore: false,
        nextBeforeDeliveryId: null,
      });
      expect([403, 404]).toContain(memberStatuses.patch);
      expect([403, 404]).toContain(memberStatuses.secrets);
      expect([403, 404]).toContain(memberStatuses.revokeSecret);
    } finally {
      await closeContext(memberContext);
    }

    const outsiderContext = await browser.newContext();
    const outsiderPage = await outsiderContext.newPage();
    try {
      await outsiderPage.goto(`${WEB_ORIGIN}/login`);
      await signInForm(outsiderPage, outsiderEmail, outsiderPassword);
      await outsiderPage.waitForURL("**/onboarding");
      const notFoundResp = await outsiderPage.goto(
        `${WEB_ORIGIN}/w/${wsSlug}/connections`,
      );
      expect(notFoundResp?.status()).toBe(404);
    } finally {
      await closeContext(outsiderContext);
    }

    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    try {
      await ownerPage.goto(`${WEB_ORIGIN}/login`);
      await signInForm(ownerPage, ownerEmail, ownerPassword);
      await ownerPage.waitForURL(`**/w/${wsSlug}`);

      await openConnections(ownerPage);
      await ownerPage.waitForURL(`**/w/${wsSlug}/connections`);
      await expect(
        ownerPage.getByRole("heading", { name: "Connections and keys" }),
      ).toBeVisible();
      await assertZeroAxeViolations(ownerPage, "connections-admin-initial");
      const add = ownerPage.getByRole("button", {
        name: "Add connection",
        exact: true,
      });
      if (await add.isVisible()) await add.click();

      await ownerPage.getByLabel("Display name").fill("SSRF Preserve Agent");
      await ownerPage
        .getByLabel("Outbound destination URL (optional, HTTPS required)")
        .fill("https://169.254.169.254/latest/meta-data");
      await ownerPage
        .getByRole("button", { name: "Create connection" })
        .click();
      await expect(
        ownerPage.getByTestId("create-connection-error"),
      ).toBeVisible();
      await expect(ownerPage.getByLabel("Display name")).toHaveValue(
        "SSRF Preserve Agent",
      );
      await expect(
        ownerPage.getByLabel(
          "Outbound destination URL (optional, HTTPS required)",
        ),
      ).toHaveValue("https://169.254.169.254/latest/meta-data");

      await ownerPage.getByLabel("Display name").fill("Admin Webhook Bot");
      await ownerPage
        .getByLabel("Outbound destination URL (optional, HTTPS required)")
        .fill("");
      await ownerPage
        .getByRole("button", { name: "Create connection" })
        .click();
      await expect(
        ownerPage.getByRole("heading", { name: "Admin Webhook Bot" }),
      ).toBeVisible();

      await ownerPage.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: () => Promise.reject(new Error("clipboard blocked")),
          },
        });
      });

      await ownerPage
        .getByRole("button", { name: "Issue PAT credential" })
        .click();
      const patDialog = ownerPage.getByTestId("copy-once-secret-dialog");
      await expect(patDialog).toBeVisible();
      const patSecretValue = await ownerPage
        .getByTestId("copy-once-secret-value")
        .innerText();
      expect(patSecretValue.startsWith("nech_pat_")).toBe(true);

      await patDialog.getByRole("button", { name: "Copy secret" }).click();
      await expect(ownerPage.getByTestId("copy-secret-feedback")).toContainText(
        "Clipboard copy failed",
      );

      const leakedInStorage = await ownerPage.evaluate((secret) => {
        const localVals = Object.values(window.localStorage).join("\n");
        const sessionVals = Object.values(window.sessionStorage).join("\n");
        return localVals.includes(secret) || sessionVals.includes(secret);
      }, patSecretValue);
      expect(leakedInStorage).toBe(false);

      await patDialog.getByRole("button", { name: "Done" }).click();
      await expect(patDialog).toHaveCount(0);
      await expect(ownerPage.locator("body")).not.toContainText(patSecretValue);

      await ownerPage.getByRole("button", { name: "Rotate" }).first().click();
      await expect(patDialog).toBeVisible();
      const rotatedSecret = await ownerPage
        .getByTestId("copy-once-secret-value")
        .innerText();
      expect(rotatedSecret.startsWith("nech_pat_")).toBe(true);
      await patDialog.getByRole("button", { name: "Done" }).click();

      await ownerPage
        .getByRole("button", { name: "Generate outbound secret" })
        .click();
      await expect(patDialog).toBeVisible();
      const outboundSecret = await ownerPage
        .getByTestId("copy-once-secret-value")
        .innerText();
      expect(outboundSecret.startsWith("whsec_")).toBe(true);
      await patDialog.getByRole("button", { name: "Done" }).click();

      const inboundInput = ownerPage.getByLabel("Inbound verification secret");
      await expect(inboundInput).toHaveAttribute("type", "password");
      await inboundInput.fill(`whsec_${randomBytes(32).toString("base64")}`);
      await ownerPage
        .getByRole("button", { name: "Save inbound secret" })
        .click();
      await expect(inboundInput).toHaveValue("");
      await expect(ownerPage.getByText("inbound_verify")).toBeVisible();
      await expect(ownerPage.getByText("outbound_sign")).toBeVisible();

      await ownerPage
        .getByRole("button", { name: "Revoke secret" })
        .first()
        .click();
      await expect(ownerPage.getByText("revoked").first()).toBeVisible();

      const mcpPartId = randomUUID();
      const mcpConnId = randomUUID();
      const mcpCredId = randomUUID();
      const mcpHash = createHash("sha256")
        .update(`nech_mcp_e2e_${randomUUID()}`, "utf8")
        .digest("hex");
      await admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id)
        values (${mcpPartId}::uuid, ${wsId}::uuid, 'agent', 'member', 'E2E MCP OAuth Bot', ${ownerPartId}::uuid)`;
      await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, status)
        values (${mcpConnId}::uuid, ${wsId}::uuid, ${mcpPartId}::uuid, 'mcp', 'custom', 'active')`;
      await admin`insert into private.credentials (
          id, workspace_id, participant_id, connection_id, principal_kind, usage,
          token_prefix, oauth_resource, token_hash, token_hint, scopes, expires_at
        ) values (
          ${mcpCredId}::uuid, ${wsId}::uuid, ${mcpPartId}::uuid, ${mcpConnId}::uuid,
          'machine', 'bearer', 'nech_mcp_', ${`${API_ORIGIN}/mcp`}, ${mcpHash}, 'mcp1',
          array['messages:read']::text[], now() + interval '1 hour'
        )`;

      await ownerPage.goto(`${WEB_ORIGIN}/w/${wsSlug}/connections`);
      await expect(
        ownerPage.getByLabel("Display name", { exact: true }),
      ).toHaveCount(0);
      await add.click();
      await expect(
        ownerPage.getByLabel("Display name", { exact: true }),
      ).toBeVisible();
      await ownerPage.getByRole("button", { name: "Close form" }).click();
      const oauthConnButton = ownerPage.getByRole("button", {
        name: /E2E MCP OAuth Bot/,
      });
      await expect(oauthConnButton).toBeVisible();
      await oauthConnButton.click();
      await expect(ownerPage.getByText("MCP OAuth").first()).toBeVisible();
      await expect(
        ownerPage.getByRole("button", { name: "Rotate", exact: true }),
      ).toHaveCount(0);

      const adminWebhookButton = ownerPage.getByRole("button", {
        name: /Admin Webhook Bot/,
      });
      await adminWebhookButton.click();
      await expect(
        ownerPage.getByRole("heading", { name: "Admin Webhook Bot" }),
      ).toBeVisible();

      let releasePatRequest: (() => void) | undefined;
      const patPaused = new Promise<void>((resolve) => {
        releasePatRequest = resolve;
      });
      let patStarted: (() => void) | undefined;
      const patInFlight = new Promise<void>((resolve) => {
        patStarted = resolve;
      });
      let interceptedPatPost = false;
      const patRouteUrl = `**/api/workspaces/${wsSlug}/connections/*/credentials`;
      await ownerPage.route(patRouteUrl, async (route) => {
        if (!interceptedPatPost && route.request().method() === "POST") {
          interceptedPatPost = true;
          patStarted?.();
          await patPaused;
        }
        await route.continue();
      });

      await ownerPage
        .getByRole("button", { name: "Issue PAT credential" })
        .click();
      await patInFlight;

      await oauthConnButton.click();
      await expect(
        ownerPage.getByRole("heading", { name: "E2E MCP OAuth Bot" }),
      ).toBeVisible();
      await expect(
        ownerPage.getByRole("button", { name: "Generate outbound secret" }),
      ).toBeDisabled();
      await expect(
        ownerPage.getByRole("button", { name: "Issue PAT credential" }),
      ).toBeDisabled();

      releasePatRequest?.();
      await expect(patDialog).toBeVisible();
      await expect(patDialog).toContainText("Admin Webhook Bot");
      const switchedPatSecret = await ownerPage
        .getByTestId("copy-once-secret-value")
        .innerText();
      expect(switchedPatSecret.startsWith("nech_pat_")).toBe(true);
      await patDialog.getByRole("button", { name: "Done" }).click();
      await expect(patDialog).toHaveCount(0);
      await expect(
        ownerPage.getByRole("button", { name: "Generate outbound secret" }),
      ).toBeEnabled();
      await ownerPage.unroute(patRouteUrl);

      const [seededConn] = await admin<
        { readonly id: string; readonly participant_id: string }[]
      >`select c.id, c.participant_id
          from public.connections c
          join public.participants p on p.id = c.participant_id
         where c.workspace_id = ${wsId}::uuid
           and p.display_name = 'Admin Webhook Bot'
         limit 1`;
      expect(seededConn).toBeDefined();
      if (seededConn !== undefined) {
        await admin`update public.connections
          set destination_url = 'https://hooks.example.com/e2e-dlq'
          where id = ${seededConn.id}::uuid`;
        await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
          values (${wsId}::uuid, ${convGeneralId}::uuid, ${seededConn.participant_id}::uuid, 'member')
          on conflict do nothing`;
        const msgId = randomUUID();
        const outboxId = randomUUID();
        const dlqId = randomUUID();
        const payloadHash = createHash("sha256")
          .update(`e2e-dlq-${msgId}`, "utf8")
          .digest("hex");
        await admin`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
          values (${msgId}::uuid, ${wsId}::uuid, ${convGeneralId}::uuid, ${ownerPartId}::uuid, 1, ${`e2e-dlq-${randomUUID()}`}, ${payloadHash}, '[{"type":"text","text":"E2E DLQ"}]'::jsonb)`;
        await admin`insert into public.outbox_events (id, workspace_id, conversation_id, message_id, event_type, status)
          values (${outboxId}::uuid, ${wsId}::uuid, ${convGeneralId}::uuid, ${msgId}::uuid, 'message.posted', 'dead_letter')`;
        await admin`insert into public.deliveries (id, workspace_id, outbox_id, message_id, connection_id, recipient_participant_id, status, attempt, last_failure_code, dead_letter_reason, next_attempt_at, expires_at)
          values (${dlqId}::uuid, ${wsId}::uuid, ${outboxId}::uuid, ${msgId}::uuid, ${seededConn.id}::uuid, ${seededConn.participant_id}::uuid, 'dead_letter', 1, 'HTTP_4XX', 'HTTP_4XX', now(), now() + interval '1 day')`;

        await ownerPage.getByRole("tab", { name: "Failed deliveries" }).click();
        await expect(
          ownerPage.getByTestId(`delivery-row-${dlqId}`),
        ).toBeVisible();
        const connFilterTrigger = ownerPage.getByRole("combobox", {
          name: "Connection filter",
        });
        await connFilterTrigger.click();
        const webhookOption = ownerPage.getByRole("option", {
          name: "Admin Webhook Bot (active)",
        });
        await expect(webhookOption).toBeVisible();
        await expect(
          ownerPage.getByRole("option", { name: seededConn.id }),
        ).toHaveCount(0);
        await webhookOption.click();
        await expect(connFilterTrigger).toContainText(
          "Admin Webhook Bot (active)",
        );
        await expect(connFilterTrigger).not.toContainText(seededConn.id);
        await expect(
          ownerPage.getByTestId(`delivery-row-${dlqId}`),
        ).toBeVisible();
        await assertZeroAxeViolations(
          ownerPage,
          "connections-admin-deliveries",
        );

        await ownerPage
          .getByTestId(`delivery-row-${dlqId}`)
          .getByRole("button", { name: "Redrive" })
          .click();
        await expect(ownerPage.getByTestId("redrive-summary")).toContainText(
          "Redriven: 1",
        );
      }
    } finally {
      await closeContext(ownerContext);
    }
  });

  test("[control:cimd-consent-e2e] CIMD consent displays verified metadata host, warns on HTTPS redirect host mismatch, round-trips pending cookie without metadata URLs, and finishes token/MCP/revoke flow", async ({
    browser,
  }) => {
    const cimdSuffix = randomUUID().slice(0, 8);
    const cimdHost = `cimd-${cimdSuffix}.acme.dev`;
    const cimdClientId = `https://${cimdHost}/oauth/client.json`;
    const mismatchRedirect = "https://redirect.other-partner.dev/callback";
    const callbackUrl = `http://127.0.0.1:${callbackPort}/callback`;
    const [seededCimd] = await admin<{ readonly id: string }[]>`
      insert into private.oauth_clients (
        client_id_uri,
        client_name,
        redirect_uris,
        grant_types,
        response_types,
        token_endpoint_auth_method,
        scopes,
        logo_uri,
        metadata_cache_mode,
        metadata_cache_freshness_source,
        metadata_etag,
        metadata_cached_at,
        metadata_expires_at
      ) values (
        ${cimdClientId},
        'Playwright CIMD Client',
        ${[callbackUrl, mismatchRedirect]}::text[],
        array['authorization_code', 'refresh_token']::text[],
        array['code']::text[],
        'none',
        array['messages:read', 'messages:send']::text[],
        'https://cdn.acme.dev/cimd-logo.png',
        'cacheable',
        'expires',
        '"e2e-cimd-v1"',
        now(),
        now() + interval '1 hour'
      )
      returning id
    `;
    const cimdRowId = seededCimd?.id;
    if (cimdRowId === undefined) {
      throw new Error("failed to seed cached CIMD row for Playwright E2E");
    }
    createdClientIds.push(cimdRowId);

    const mismatchCtx = await browser.newContext();
    const mismatchPage = await mismatchCtx.newPage();
    try {
      const pkceMismatch = makePkce();
      const mismatchUrl = new URL(`${WEB_ORIGIN}/oauth/authorize`);
      mismatchUrl.searchParams.set("client_id", cimdClientId);
      mismatchUrl.searchParams.set("redirect_uri", mismatchRedirect);
      mismatchUrl.searchParams.set("response_type", "code");
      mismatchUrl.searchParams.set("code_challenge", pkceMismatch.challenge);
      mismatchUrl.searchParams.set("code_challenge_method", "S256");
      mismatchUrl.searchParams.set("scope", "messages:read");
      mismatchUrl.searchParams.set("state", "cimd-mismatch-state");

      await mismatchPage.goto(mismatchUrl.toString());
      await expect(mismatchPage.getByTestId("cimd-metadata-host")).toHaveText(
        cimdHost,
      );
      await expect(
        mismatchPage.getByTestId("cimd-redirect-host-mismatch"),
      ).toContainText(
        `Redirect URI host (redirect.other-partner.dev) differs from client metadata host (${cimdHost}).`,
      );
      await assertZeroAxeViolations(mismatchPage, "oauth-cimd-mismatch");
    } finally {
      await closeContext(mismatchCtx);
    }

    const cimdCtx = await browser.newContext();
    const cimdPage = await cimdCtx.newPage();
    try {
      const pkce = makePkce();
      const stateVal = `cimd-approve-${cimdSuffix}`;
      const authUrl = new URL(`${WEB_ORIGIN}/oauth/authorize`);
      authUrl.searchParams.set("client_id", cimdClientId);
      authUrl.searchParams.set("redirect_uri", callbackUrl);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("code_challenge", pkce.challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("scope", "messages:read");
      authUrl.searchParams.set("state", stateVal);

      await cimdPage.goto(authUrl.toString());
      await expect(cimdPage.getByTestId("cimd-metadata-host")).toHaveText(
        cimdHost,
      );
      await expect(
        cimdPage.getByTestId("cimd-redirect-host-mismatch"),
      ).toHaveCount(0);
      await cimdPage
        .getByRole("button", { name: "Sign in to continue" })
        .click();
      await cimdPage.waitForURL("**/login?next=%2Foauth%2Fcontinue");

      const cookies = await cimdCtx.cookies();
      const pendingCookie = cookies.find(
        (c) =>
          c.name === "nech_pending_oauth" ||
          c.name === "__Host-nech_pending_oauth",
      );
      expect(pendingCookie).toBeDefined();
      if (pendingCookie === undefined) {
        throw new Error("expected CIMD pending OAuth cookie");
      }
      const payloadSeg = pendingCookie.value.split(".")[0];
      if (payloadSeg === undefined) {
        throw new Error("expected payload segment in CIMD pending cookie");
      }
      const decodedStr = Buffer.from(payloadSeg, "base64url").toString("utf8");
      const decodedObj: unknown = JSON.parse(decodedStr);
      expect(isRecord(decodedObj)).toBe(true);
      if (isRecord(decodedObj)) {
        expect(decodedObj.client_id).toBe(cimdClientId);
      }
      expect(decodedStr).not.toContain("cdn.acme.dev");
      expect(decodedStr).not.toContain("cimd-logo.png");

      await signInForm(cimdPage, ownerEmail, ownerPassword);
      await cimdPage.waitForURL("**/oauth/continue");
      await expect(cimdPage.getByTestId("cimd-metadata-host")).toHaveText(
        cimdHost,
      );
      await assertZeroAxeViolations(cimdPage, "oauth-cimd-continue");

      await cimdPage.getByRole("button", { name: "Change details" }).click();
      await cimdPage
        .getByLabel("Name of the new AI")
        .fill(`CIMD Bot ${cimdSuffix}`);
      await cimdPage
        .getByRole("button", { name: "Allow", exact: true })
        .click();
      await cimdPage.waitForURL((url) =>
        url.toString().startsWith(callbackUrl),
      );
      const cbParams = new URL(cimdPage.url()).searchParams;
      const code = cbParams.get("code");
      expect(code).not.toBeNull();
      expect(cbParams.get("state")).toBe(stateVal);
      if (code === null) {
        throw new Error("expected authorization code on CIMD callback");
      }

      const tokenRes = await fetch(`${API_ORIGIN}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: cimdClientId,
          code,
          redirect_uri: callbackUrl,
          code_verifier: pkce.verifier,
        }).toString(),
      });
      expect(tokenRes.status).toBe(200);
      const tokenJson: unknown = await tokenRes.json();
      expect(isRecord(tokenJson)).toBe(true);
      if (!isRecord(tokenJson)) {
        throw new Error("expected JSON token response");
      }
      const accessToken = String(tokenJson.access_token);
      const refreshToken = String(tokenJson.refresh_token);

      const mcpRes = await fetch(`${API_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "workspaces_shell", arguments: {} },
        }),
      });
      expect(mcpRes.status).toBe(200);
      expect(await mcpRes.text()).toContain(wsId);

      const revokeRes = await fetch(`${API_ORIGIN}/oauth/revoke`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: cimdClientId,
          token: refreshToken,
        }).toString(),
      });
      expect(revokeRes.status).toBe(200);

      const postRevokeMcp = await fetch(`${API_ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/list",
          params: {},
        }),
      });
      expect(postRevokeMcp.status).toBe(401);
    } finally {
      await closeContext(cimdCtx);
    }
  });
});
