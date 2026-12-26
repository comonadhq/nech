import { createHash, randomBytes, randomUUID } from "node:crypto";
import * as http from "node:http";
import { expect, type Page, type Request } from "@playwright/test";
import {
  assertZeroAxeViolations,
  choose,
  closeContext,
  field,
  isRecord,
  test,
  webOrigin,
} from "./support/harness";
import { choosePaneAction, peopleRowLink } from "./support/people";
import { paneButton, paneState } from "./support/work";
import { stackSetting } from "../../../tooling/stack-settings";

const API_ORIGIN = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";

function makePkce(): { readonly verifier: string; readonly challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256")
    .update(verifier, "utf8")
    .digest("base64url");
  return { verifier, challenge };
}

async function signInOnPage(
  page: Page,
  email: string,
  password: string,
): Promise<void> {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test.describe("[control:b03-oversight-e2e]", () => {
  test("walks member MCP OAuth, sidebar Agent DMs, read-only oversight, live SSE, artefacts, redirects, credential revocation, and owner transfer cutoff", async ({
    board,
    browser,
  }) => {
    const callbackServer = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><body><h1>Callback</h1></body></html>");
    });
    await new Promise<void>((resolve) => {
      callbackServer.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = callbackServer.address();
    if (addr === null || typeof addr === "string") {
      throw new Error("failed to bind OAuth callback server");
    }
    const callbackUrl = `http://127.0.0.1:${addr.port}/callback`;

    const bobContext = await browser.newContext({ baseURL: webOrigin });
    const aliceContext = await browser.newContext({ baseURL: webOrigin });
    const bobPage = await bobContext.newPage();
    const alicePage = await aliceContext.newPage();

    const bobPassword = "BobOversightPass!123";
    const serviceKey = stackSetting("NECH_E2E_SUPABASE_SERVICE_ROLE_KEY");
    const supabaseUrl = stackSetting("NECH_E2E_SUPABASE_URL");

    try {
      const updatePwRes = await fetch(
        `${supabaseUrl}/auth/v1/admin/users/${board.bob.user}`,
        {
          method: "PUT",
          headers: {
            apikey: serviceKey,
            authorization: `Bearer ${serviceKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ password: bobPassword }),
        },
      );
      expect(updatePwRes.status).toBe(200);

      const prmRes = await fetch(
        `${API_ORIGIN}/.well-known/oauth-protected-resource/mcp`,
      );
      expect(prmRes.status).toBe(200);
      const prmJson: unknown = await prmRes.json();
      if (!isRecord(prmJson) || !Array.isArray(prmJson.authorization_servers)) {
        throw new Error("Expected OAuth protected resource metadata object");
      }

      const asRes = await fetch(
        `${String(prmJson.authorization_servers[0])}/.well-known/oauth-authorization-server`,
      );
      expect(asRes.status).toBe(200);
      const asJson: unknown = await asRes.json();
      if (!isRecord(asJson)) {
        throw new Error("Expected OAuth authorization server metadata object");
      }

      const dcrRes = await fetch(String(asJson.registration_endpoint), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "B03 Member MCP Client",
          redirect_uris: ["http://127.0.0.1/callback"],
          token_endpoint_auth_method: "none",
        }),
      });
      expect(dcrRes.status).toBe(201);
      const dcrJson: unknown = await dcrRes.json();
      if (!isRecord(dcrJson)) {
        throw new Error("Expected OAuth dynamic registration object");
      }
      const clientId = String(dcrJson.client_id);

      const pkce = makePkce();
      const oauthState = `b03-member-${randomUUID().slice(0, 8)}`;
      const authUrl = new URL(`${webOrigin}/oauth/authorize`);
      authUrl.searchParams.set("client_id", clientId);
      authUrl.searchParams.set("redirect_uri", callbackUrl);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("code_challenge", pkce.challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set(
        "scope",
        "messages:read messages:send artefacts:read artefacts:write",
      );
      authUrl.searchParams.set("state", oauthState);

      await bobPage.goto(authUrl.toString());
      await bobPage
        .getByRole("button", { name: "Sign in to continue" })
        .click();
      await bobPage.waitForURL("**/login?next=%2Foauth%2Fcontinue");
      await signInOnPage(bobPage, board.bob.email, bobPassword);
      await bobPage.waitForURL("**/oauth/continue");

      await expect(
        bobPage.getByRole("button", { name: "Allow", exact: true }),
      ).toBeVisible();
      await bobPage.getByRole("button", { name: "Change details" }).click();
      await expect(bobPage.getByRole("combobox", { name: "Kind" })).toHaveCount(
        0,
      );
      await assertZeroAxeViolations(bobPage, "b03-oauth-continue-member");

      await bobPage
        .getByLabel("Name of the new AI")
        .fill("Bob Oversight Agent");
      await bobPage.getByRole("button", { name: "Allow", exact: true }).click();
      await bobPage.waitForURL((url) => url.toString().startsWith(callbackUrl));
      const callbackParams = new URL(bobPage.url()).searchParams;
      const code = callbackParams.get("code");
      expect(callbackParams.get("state")).toBe(oauthState);
      if (code === null) {
        throw new Error("Expected OAuth authorization code on callback URL");
      }

      const tokenRes = await fetch(String(asJson.token_endpoint), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientId,
          code,
          redirect_uri: callbackUrl,
          code_verifier: pkce.verifier,
        }).toString(),
      });
      expect(tokenRes.status).toBe(200);
      const tokenJson: unknown = await tokenRes.json();
      if (!isRecord(tokenJson)) {
        throw new Error("Expected OAuth token response object");
      }
      const mcpAccessToken = String(tokenJson.access_token);
      expect(mcpAccessToken.startsWith("nech_mcp_")).toBe(true);

      const mcpOkRes = await fetch(String(prmJson.resource), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${mcpAccessToken}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "workspaces_shell", arguments: {} },
        }),
      });
      expect(mcpOkRes.status).toBe(200);

      const [agentRow] = await board.sql<
        { readonly id: string; readonly owner_participant_id: string | null }[]
      >`select id, owner_participant_id
          from public.participants
         where workspace_id = ${board.id}::uuid
           and display_name = 'Bob Oversight Agent'
         limit 1`;
      if (agentRow === undefined) {
        throw new Error("Expected Bob Oversight Agent participant row");
      }
      expect(agentRow.owner_participant_id).toBe(board.bob.id);
      const bobAgentId = agentRow.id;

      const dmId = field(
        await board.alice.api("direct-messages", {
          participantIds: [bobAgentId],
        }),
        "conversationId",
      );

      const secretChanId = randomUUID();
      await board.sql`insert into public.conversations (id, workspace_id, kind)
        values (${secretChanId}::uuid, ${board.id}::uuid, 'private_channel')`;
      await board.sql`insert into public.channels (conversation_id, workspace_id, slug, name, purpose)
        values (${secretChanId}::uuid, ${board.id}::uuid, 'agent-secret', 'Agent Secret', 'Owned agent private channel')`;
      await board.sql`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
        values
          (${board.id}::uuid, ${secretChanId}::uuid, ${board.alice.id}::uuid, 'owner'),
          (${board.id}::uuid, ${secretChanId}::uuid, ${bobAgentId}::uuid, 'member')`;
      await board.alice.message("Private channel oversight note", secretChanId);

      const rootToken = `b03root-${randomUUID().slice(0, 8)}`;
      const editedToken = `b03edited-${randomUUID().slice(0, 8)}`;
      const replyToken = `b03reply-${randomUUID().slice(0, 8)}`;
      const liveToken = `b03live-${randomUUID().slice(0, 8)}`;

      const resourceUrl = String(prmJson.resource);

      async function callMcpTool(
        name: string,
        argumentsObj: Record<string, unknown>,
      ): Promise<unknown> {
        const res = await fetch(resourceUrl, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${mcpAccessToken}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: randomUUID(),
            method: "tools/call",
            params: { name, arguments: argumentsObj },
          }),
        });
        expect(res.status).toBe(200);
        const text = await res.text();
        const dataLine = text
          .split("\n")
          .find((line) => line.startsWith("data:"));
        const envelope: unknown = JSON.parse(
          dataLine !== undefined ? dataLine.slice(5).trim() : text,
        );
        if (
          !isRecord(envelope) ||
          !isRecord(envelope.result) ||
          envelope.result.isError === true
        ) {
          throw new Error(`MCP tool ${name} failed: ${text}`);
        }
        if (isRecord(envelope.result.structuredContent)) {
          return envelope.result.structuredContent;
        }
        if (
          Array.isArray(envelope.result.content) &&
          isRecord(envelope.result.content[0]) &&
          typeof envelope.result.content[0].text === "string"
        ) {
          return JSON.parse(envelope.result.content[0].text);
        }
        return envelope.result;
      }

      const rootMsgPayload = await callMcpTool("messages_send", {
        conversationId: dmId,
        idempotencyKey: `b03-root-${randomUUID()}`,
        blocks: [{ type: "text", text: `Initial agent note ${rootToken}` }],
      });
      const rootMsgId = field(rootMsgPayload, "id");

      await callMcpTool("messages_edit", {
        conversationId: dmId,
        messageId: rootMsgId,
        blocks: [{ type: "text", text: `Updated agent note ${editedToken}` }],
      });

      await board.alice.message(
        `Alice thread reply ${replyToken}`,
        dmId,
        rootMsgId,
      );

      const openFileContent = `Open oversight report ${rootToken}\n`;
      const openArtefactRes = await board.alice.write("artefacts", {
        conversationId: dmId,
        filename: "agent-report.txt",
        title: "Agent Report",
        mimeType: "text/plain",
        content: openFileContent,
        encoding: "utf8",
      });
      const openArtefactId = field(openArtefactRes.artefact, "id");

      const restrictedArtefactId = randomUUID();
      const restrictedVersionId = randomUUID();
      const restrictedPayload = "Private Alice payload\n";
      const restrictedSha = createHash("sha256")
        .update(restrictedPayload, "utf8")
        .digest("hex");
      await board.sql`insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number, restricted_to_participant_id)
        values (${restrictedArtefactId}::uuid, ${board.id}::uuid, ${dmId}::uuid, ${board.alice.id}::uuid, 'Alice Restricted File', 1, ${board.alice.id}::uuid)`;
      await board.sql`insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket, storage_object_key, scan_status, scanned_at, idempotency_key, payload_hash)
        values (${restrictedVersionId}::uuid, ${board.id}::uuid, ${dmId}::uuid, ${restrictedArtefactId}::uuid, 1, ${board.alice.id}::uuid, 'alice-restricted.txt', 'text/plain', 'text/plain', ${Buffer.byteLength(restrictedPayload, "utf8")}, ${restrictedSha}, 'artefacts', ${`${board.id}/${restrictedArtefactId}/${restrictedVersionId}`}, 'clean', now(), ${`b03-restricted-${randomUUID()}`}, ${restrictedSha})`;

      await board.sql`update public.artefact_versions
        set scan_status = 'clean', scanned_at = now(),
          scan_lease_token = null, scan_lease_expires_at = null
        where artefact_id = ${openArtefactId}::uuid`;

      const sseStreams = new Set<Request>();
      let openedStreams = 0;
      bobPage.on("request", (req) => {
        if (
          req.method() === "GET" &&
          new URL(req.url()).pathname === "/v1/realtime/events"
        ) {
          sseStreams.add(req);
          openedStreams += 1;
        }
      });
      bobPage.on("requestfinished", (req) => sseStreams.delete(req));
      bobPage.on("requestfailed", (req) => sseStreams.delete(req));

      await bobPage.goto(`${board.url}channels/general`);
      await expect(bobPage.getByTestId("realtime-status")).toHaveText("Live", {
        timeout: 15_000,
      });
      await expect.poll(() => sseStreams.size).toBe(1);
      expect(openedStreams).toBe(1);

      await expect(
        bobPage.getByTestId("sidebar-section-agent-dms"),
      ).toBeVisible();
      await bobPage
        .getByRole("link", { name: "See all conversations" })
        .click();
      await bobPage.waitForURL(`**/w/${board.slug}/communications`);
      await expect(
        bobPage.getByRole("heading", { name: "AI to AI", exact: true }),
      ).toBeVisible();
      expect(openedStreams).toBe(1);
      await assertZeroAxeViolations(bobPage, "b03-communications-list");

      await bobPage
        .getByLabel("Search the messages of your AI")
        .fill(editedToken);
      await bobPage
        .getByRole("button", { name: "Search", exact: true })
        .click();
      const firstHit = bobPage.getByTestId("oversight-search-hit").first();
      await expect(firstHit).toContainText(editedToken);
      await expect(firstHit).toContainText("Bob Oversight Agent, Bob Member");
      await firstHit.getByRole("link").click();
      await bobPage.waitForURL(`**/w/${board.slug}/communications/${dmId}**`);
      expect(openedStreams).toBe(1);

      await expect(
        bobPage.getByTestId("oversight-readonly-banner"),
      ).toBeVisible();
      await expect(bobPage.locator("#channel-message-input")).toHaveCount(0);
      await expect(bobPage.locator("#thread-reply-input")).toHaveCount(0);
      await expect(bobPage.getByText(editedToken)).toBeVisible();
      await assertZeroAxeViolations(bobPage, "b03-communications-detail");

      await board.alice.message(`Live SSE oversight ${liveToken}`, dmId);
      await expect(bobPage.getByText(liveToken)).toBeVisible({
        timeout: 15_000,
      });

      await bobPage.getByRole("button", { name: "1 reply" }).click();
      const oversightDrawer = bobPage.getByTestId("oversight-thread-drawer");
      await expect(oversightDrawer).toBeVisible();
      await expect(oversightDrawer.getByText(replyToken)).toBeVisible();
      await expect(
        bobPage.getByRole("separator", {
          name: "Resize oversight thread panel",
        }),
      ).toBeVisible();
      await expect(oversightDrawer.locator("textarea")).toHaveCount(0);
      await assertZeroAxeViolations(bobPage, "b03-oversight-thread-drawer");
      await bobPage
        .getByRole("button", { name: "Close oversight thread" })
        .click();

      await bobPage.getByRole("button", { name: "Edit history" }).click();
      await expect(bobPage.getByText(rootToken)).toBeVisible();
      await expect(bobPage.getByText(editedToken).first()).toBeVisible();
      await bobPage.getByRole("button", { name: "Close" }).click();

      await bobPage.getByRole("tab", { name: "Artefacts" }).click();
      const restrictedCard = bobPage.getByTestId(
        `oversight-artefact-${restrictedArtefactId}`,
      );
      await expect(
        restrictedCard.getByText("Restricted", { exact: true }),
      ).toBeVisible();
      await expect(
        restrictedCard.getByTestId("oversight-artefact-restricted"),
      ).toBeDisabled();

      const openCard = bobPage.getByTestId(
        `oversight-artefact-${openArtefactId}`,
      );
      const downloadHref = await openCard
        .getByTestId("oversight-artefact-download")
        .getAttribute("href");
      const expectedDownloadHref = `/api/workspaces/${board.slug}/oversight/artefacts/${openArtefactId}/download`;
      expect(downloadHref).toBe(expectedDownloadHref);

      const openDownloadRes = await bobPage.request.get(
        `${webOrigin}${expectedDownloadHref}`,
      );
      expect(openDownloadRes.status()).toBe(200);
      expect(openDownloadRes.headers()["content-security-policy"]).toBe(
        "sandbox",
      );
      expect(openDownloadRes.headers()["x-content-type-options"]).toBe(
        "nosniff",
      );
      expect(openDownloadRes.headers()["cache-control"]).toContain("no-store");
      expect(await openDownloadRes.text()).toBe(openFileContent);

      const restrictedDownloadRes = await bobPage.request.get(
        `${webOrigin}/api/workspaces/${board.slug}/oversight/artefacts/${restrictedArtefactId}/download`,
      );
      expect(restrictedDownloadRes.status()).toBe(403);

      await bobPage.goto(`${board.url}dm/${dmId}`);
      await bobPage.waitForURL(`**/w/${board.slug}/communications/${dmId}`);

      await bobPage.goto(`${board.url}channels/agent-secret`);
      await bobPage.waitForURL(
        `**/w/${board.slug}/communications/${secretChanId}`,
      );

      const wrongKindResp = await bobPage.goto(
        `${board.url}dm/${board.general}`,
      );
      expect(wrongKindResp?.status()).toBe(404);

      await bobPage.goto(`${board.url}connections`);
      await expect(
        bobPage.getByRole("heading", { name: "Connections and keys" }),
      ).toBeVisible();
      await assertZeroAxeViolations(bobPage, "b03-member-connections");
      await bobPage
        .getByRole("button", { name: /Bob Oversight Agent/ })
        .click();
      await bobPage
        .getByRole("button", { name: "Revoke family" })
        .first()
        .click();
      await expect(bobPage.getByText("Revoked").first()).toBeVisible();

      const revokedMcpRes = await fetch(String(prmJson.resource), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${mcpAccessToken}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/list",
          params: {},
        }),
      });
      expect(revokedMcpRes.status).toBe(401);

      await bobPage.goto(`${board.url}communications/${dmId}`);
      await expect(bobPage.getByText(editedToken)).toBeVisible();
      const refreshed = bobPage.waitForResponse(
        (response) =>
          new URL(response.url()).pathname.endsWith(
            `/oversight/conversations/${dmId}`,
          ) && response.status() === 200,
      );
      await bobPage
        .getByRole("button", { name: "Refresh this conversation" })
        .click();
      await refreshed;
      await expect(bobPage.getByText(editedToken)).toBeVisible();
      await expect(
        bobPage
          .getByTestId("oversight-message-item")
          .filter({ hasText: editedToken }),
      ).toContainText("Bob Oversight Agent, Bob Member");

      await board.alice.login(alicePage, "agents");
      await peopleRowLink(alicePage, "Bob Oversight Agent").click();
      await expect(paneState(alicePage)).toHaveText("AI");
      await choosePaneAction(alicePage, "Edit details");
      await choose(alicePage, "It belongs to", "Alice Owner, @alice");
      await paneButton(alicePage, "Save").click();
      await alicePage.getByRole("button", { name: "Change owner" }).click();
      await expect(paneState(alicePage)).toHaveText("Your AI");

      const postTransferToken = `b03after-${randomUUID().slice(0, 8)}`;
      await board.alice.message(
        `Post transfer secret ${postTransferToken}`,
        dmId,
      );

      await expect(bobPage.getByTestId("oversight-access-lost")).toBeVisible({
        timeout: 15_000,
      });
      await expect(bobPage.getByText(postTransferToken)).toHaveCount(0);
      const reloaded = await bobPage.reload();
      expect(reloaded?.status()).toBe(404);
      await expect(bobPage.getByTestId("oversight-access-lost")).toBeVisible();
      const postTransferBff = await bobPage.request.get(
        `${webOrigin}/api/workspaces/${board.slug}/oversight/conversations/${dmId}`,
      );
      expect(postTransferBff.status()).toBe(404);
    } finally {
      await closeContext(bobContext);
      await closeContext(aliceContext);
      await new Promise<void>((resolve) =>
        callbackServer.close(() => resolve()),
      );
    }
  });
});
