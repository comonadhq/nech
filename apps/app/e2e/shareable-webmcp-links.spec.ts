import { randomBytes, randomUUID } from "node:crypto";
import { hashBearerToken } from "@nech/auth";
import { expect, type Page } from "@playwright/test";
import { assertZeroAxeViolations, test, webOrigin } from "./support/harness";

const API_ORIGIN = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";

async function assertNoHorizontalOverflow(
  page: Page,
  label: string,
): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `horizontal overflow on ${label}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

async function installWebMcpStub(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const tools = new Map<
      string,
      {
        readonly name: string;
        readonly annotations?: Readonly<Record<string, unknown>>;
        readonly execute: (
          input: Readonly<Record<string, unknown>>,
        ) => Promise<unknown>;
      }
    >();
    const modelContext = {
      registerTool: (
        tool: {
          readonly name: string;
          readonly annotations?: Readonly<Record<string, unknown>>;
          readonly execute: (
            input: Readonly<Record<string, unknown>>,
          ) => Promise<unknown>;
        },
        options?: { readonly signal?: AbortSignal },
      ) => {
        tools.set(tool.name, tool);
        options?.signal?.addEventListener("abort", () => {
          tools.delete(tool.name);
        });
      },
      unregisterTool: (name: string) => {
        tools.delete(name);
      },
    };
    Object.defineProperty(document, "modelContext", {
      configurable: true,
      value: modelContext,
    });
    Reflect.set(window, "__nechWebMcpTools", tools);
  });
}

test.describe("Shareable WebMCP Links S2 E2E", () => {
  test("[control:sl-e2e-human-guest] manager mints pinned-thread Share Link, guest collaborates on desktop and 390x844 with confirmed WebMCP and file upload, and revocation cuts access immediately", async ({
    board,
    browser,
    page,
  }) => {
    await board.alice.message("Unrelated internal channel thread");
    await board.alice.login(page, "channels/general");

    await page.getByTestId("share-channel-trigger").click();
    await expect(page.getByTestId("share-channel-dialog")).toBeVisible();
    await expect(page.getByTestId("share-channel-risk-warning")).toBeVisible();
    await assertZeroAxeViolations(page, "ShareChannelDialog");

    await page
      .getByTestId("share-channel-topic-input")
      .fill("Partner architecture review");
    await expect(page.getByTestId("share-channel-submit")).toBeDisabled();
    await page.getByTestId("share-channel-risk-confirm").click();
    await expect(page.getByTestId("share-channel-submit")).toBeEnabled();
    await page.getByTestId("share-channel-submit").click();

    const copyDialog = page.getByTestId("copy-once-secret-dialog");
    await expect(copyDialog).toBeVisible();
    const shareUrl = (
      await copyDialog.getByTestId("copy-once-secret-value").textContent()
    )?.trim();
    if (!shareUrl || !shareUrl.startsWith(`${webOrigin}/connect/nech_inv_`)) {
      throw new Error(`Unexpected share URL: ${String(shareUrl)}`);
    }
    await copyDialog.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "Close" }).click();

    const guestContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const guestPage = await guestContext.newPage();
    await installWebMcpStub(guestPage);
    try {
      const connectRes = await guestPage.goto(shareUrl);
      expect(connectRes?.status()).toBe(200);
      await expect(
        guestPage.getByTestId("connect-risky-share-notice"),
      ).toBeVisible();
      await assertNoHorizontalOverflow(guestPage, "/connect (390x844)");
      await assertZeroAxeViolations(guestPage, "/connect web_view (390x844)");

      await guestPage.getByLabel("Display name").fill("Partner Guest");
      await guestPage
        .getByLabel("External identifier")
        .fill("partner-guest@external.test");
      await guestPage
        .getByRole("button", { name: "Redeem and open Guest Web View" })
        .click();

      await guestPage.waitForURL((url) => url.pathname === "/guest");
      await expect(
        guestPage.getByTestId("guest-guardrails-banner"),
      ).toBeVisible();
      await expect(
        guestPage.getByTestId("guest-pending-approval-alert"),
      ).toBeVisible();
      expect((await guestPage.content()).includes("nech_ext_")).toBe(false);
      await assertNoHorizontalOverflow(guestPage, "/guest pending (390x844)");
      await assertZeroAxeViolations(guestPage, "/guest pending (390x844)");

      await page.goto(`${webOrigin}/w/${board.slug}/contacts`);
      await expect(page.getByText("Partner Guest")).toBeVisible();
      await page.getByRole("button", { name: "Approve" }).click();
      await expect(page.getByText("active")).toBeVisible();

      await expect(guestPage.getByTestId("guest-messages-panel")).toBeVisible({
        timeout: 20_000,
      });
      await expect(
        guestPage.getByTestId("guest-pinned-composer-lock"),
      ).toBeVisible();
      await expect(guestPage.getByTestId("guest-message-list")).toContainText(
        "Partner architecture review",
      );
      await expect(
        guestPage.getByTestId("guest-message-list"),
      ).not.toContainText("Unrelated internal channel thread");
      await expect(
        guestPage.getByTestId("webmcp-tool-badge-nech_post_message"),
      ).toBeVisible();
      await assertNoHorizontalOverflow(guestPage, "/guest active (390x844)");
      await assertZeroAxeViolations(guestPage, "/guest active (390x844)");

      await guestPage
        .locator("#guest-message-input")
        .fill("Hello from mobile guest view");
      await guestPage.getByTestId("guest-send-message-button").click();
      await expect(guestPage.getByTestId("guest-message-list")).toContainText(
        "Hello from mobile guest view",
      );

      await guestPage.setViewportSize({ width: 1280, height: 800 });
      await assertNoHorizontalOverflow(guestPage, "/guest active (desktop)");

      const cancelPromise = guestPage.evaluate(async () => {
        const raw: unknown = Reflect.get(window, "__nechWebMcpTools");
        if (!(raw instanceof Map)) throw new Error("Missing WebMCP map");
        const tool: unknown = raw.get("nech_post_message");
        if (
          typeof tool !== "object" ||
          tool === null ||
          !("execute" in tool) ||
          typeof tool.execute !== "function"
        ) {
          throw new Error("Missing nech_post_message tool");
        }
        return tool.execute({ text: "Cancelled WebMCP message" });
      });
      await expect(
        guestPage.getByTestId("webmcp-confirm-dialog"),
      ).toBeVisible();
      await guestPage.getByTestId("webmcp-confirm-cancel").click();
      const cancelResult = await cancelPromise;
      expect(cancelResult).toMatchObject({ cancelled: true, wrote: false });
      await expect(
        guestPage.getByTestId("guest-message-list"),
      ).not.toContainText("Cancelled WebMCP message");

      const approvePromise = guestPage.evaluate(async () => {
        const raw: unknown = Reflect.get(window, "__nechWebMcpTools");
        if (!(raw instanceof Map)) throw new Error("Missing WebMCP map");
        const tool: unknown = raw.get("nech_post_message");
        if (
          typeof tool !== "object" ||
          tool === null ||
          !("execute" in tool) ||
          typeof tool.execute !== "function"
        ) {
          throw new Error("Missing nech_post_message tool");
        }
        return tool.execute({ text: "Confirmed WebMCP answer" });
      });
      await expect(
        guestPage.getByTestId("webmcp-confirm-dialog"),
      ).toBeVisible();
      await guestPage.getByTestId("webmcp-confirm-approve").click();
      const approveResult = await approvePromise;
      expect(approveResult).toMatchObject({ ok: true });
      await expect(guestPage.getByTestId("guest-message-list")).toContainText(
        "Confirmed WebMCP answer",
      );

      await guestPage
        .locator('#guest-artefact-file-input input[type="file"]')
        .setInputFiles({
          name: "partner-notes.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("Shared partner notes from guest view"),
        });
      await guestPage.getByTestId("guest-upload-artefact-button").click();
      await expect(guestPage.getByTestId("guest-artefact-list")).toContainText(
        "partner-notes.txt",
      );

      await page.goto(`${webOrigin}/w/${board.slug}/channels/general`);
      await expect(page.getByText("Partner architecture review")).toBeVisible();

      await page.goto(`${webOrigin}/w/${board.slug}/contacts`);
      await page.getByRole("button", { name: "Revoke" }).click();
      await page.getByRole("button", { name: "Confirm" }).click();

      await expect(guestPage.getByTestId("guest-terminal-state")).toBeVisible({
        timeout: 20_000,
      });
      await expect(
        guestPage.getByTestId("guest-terminal-state"),
      ).toHaveAttribute("data-terminal-reason", "revoked");
    } finally {
      await guestContext.close();
    }
  });

  test("[control:sl-e2e-mcp-agent] connected internal MCP agent mints Share Link, guest redeems into /guest, and channel-owner revokes access", async ({
    board,
    browser,
    page,
  }) => {
    const connectionId = randomUUID();
    const credentialId = randomUUID();
    const patToken = `nech_pat_${randomBytes(24).toString("base64url")}`;
    const tokenHash = hashBearerToken(patToken);

    await board.sql`
      update public.participants
      set owner_participant_id = ${board.alice.id}
      where workspace_id = ${board.id} and id = ${board.bot}
    `;
    await board.sql`
      insert into public.connections (id, workspace_id, participant_id, transport, provider, status)
      values (${connectionId}, ${board.id}, ${board.bot}, 'mcp', 'claude-code', 'active')
    `;
    await board.sql`
      insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, token_prefix, token_hint, scopes)
      values (
        ${credentialId},
        ${board.id},
        ${board.bot},
        ${connectionId},
        'machine',
        ${tokenHash},
        'nech_pat_',
        ${patToken.slice(-4)},
        array['messages:read', 'messages:send', 'artefacts:read', 'artefacts:write', 'invitations:write']::text[]
      )
    `;

    const initRes = await fetch(`${API_ORIGIN}/mcp`, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        authorization: `Bearer ${patToken}`,
        "x-nech-workspace-id": board.id,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "e2e-agent", version: "1.0.0" },
        },
      }),
    });
    expect(initRes.status).toBe(200);
    const mcpSessionId = initRes.headers.get("mcp-session-id");
    expect(mcpSessionId).toBeTruthy();

    const callRes = await fetch(`${API_ORIGIN}/mcp`, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        authorization: `Bearer ${patToken}`,
        "x-nech-workspace-id": board.id,
        ...(mcpSessionId ? { "mcp-session-id": mcpSessionId } : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "create_share_link",
          arguments: {
            conversationId: board.general,
            accessMode: "web_view",
            historyMode: "thread_only",
            topic: "Agent-minted partner handoff",
            scopes: ["messages:read", "messages:send"],
            requireApproval: true,
            expiresInSeconds: 3600,
            credentialTtlSeconds: 3600,
          },
        },
      }),
    });
    expect(callRes.status).toBe(200);
    const rawMcpBody = await callRes.text();
    const urlMatch = rawMcpBody.match(
      /https?:\/\/[^"\\\s]+\/connect\/nech_inv_[A-Za-z0-9_-]{43}/,
    );
    expect(urlMatch).not.toBeNull();
    const shareToken = urlMatch?.[0].split("/connect/")[1];
    if (!shareToken) throw new Error("Missing share token from MCP response");

    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();
    try {
      await guestPage.goto(`${webOrigin}/connect/${shareToken}`);
      await guestPage.getByLabel("Display name").fill("External Partner Agent");
      await guestPage
        .getByLabel("External identifier")
        .fill("agent@partner.test");
      await guestPage
        .getByRole("button", { name: "Redeem and open Guest Web View" })
        .click();
      await guestPage.waitForURL((url) => url.pathname === "/guest");
      await expect(
        guestPage.getByTestId("guest-pending-approval-alert"),
      ).toBeVisible();

      await board.sql`
        update public.conversation_members
        set role = 'owner'
        where workspace_id = ${board.id}
          and conversation_id = ${board.general}
          and participant_id = ${board.bob.id}
      `;
      await board.bob.login(page, "contacts");
      await expect(page.getByText("External Partner Agent")).toBeVisible();
      await page.getByRole("button", { name: "Approve" }).click();
      await expect(guestPage.getByTestId("guest-messages-panel")).toBeVisible({
        timeout: 20_000,
      });
      await expect(guestPage.getByTestId("guest-message-list")).toContainText(
        "Agent-minted partner handoff",
      );

      await page.getByRole("button", { name: "Revoke" }).click();
      await page.getByRole("button", { name: "Confirm" }).click();
      await expect(guestPage.getByTestId("guest-terminal-state")).toBeVisible({
        timeout: 20_000,
      });
    } finally {
      await guestContext.close();
    }
  });
});
