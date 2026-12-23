import { randomUUID } from "node:crypto";
import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import { expect } from "@playwright/test";
import { assertZeroAxeViolations, test, webOrigin } from "./support/harness";

const apiOrigin = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";

test.describe("B03 desktop collapsible sidebar, guided 10-preset onboarding, and feed agent badges", () => {
  test("[control:b03-desktop-sidebar-e2e] switches desktop sidebar across expanded, minimized icon rail, and collapsed modes with Cmd/Ctrl+B memory, persistence, and collapsible sections", async ({
    page,
    board,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await board.alice.login(page, "channels/general");

    const shellFrame = page.locator("[data-sidebar-mode]").first();
    await expect(shellFrame).toHaveAttribute("data-sidebar-mode", "expanded");
    await expect(
      page.locator('nav[aria-label="Workspace navigation"]'),
    ).toHaveCount(1);

    const channelsToggle = page.getByTestId("sidebar-section-channels");
    await expect(channelsToggle).toHaveAttribute("aria-expanded", "true");
    await channelsToggle.click();
    await expect(channelsToggle).toHaveAttribute("aria-expanded", "false");
    await channelsToggle.click();
    await expect(channelsToggle).toHaveAttribute("aria-expanded", "true");

    await page.getByTestId("sidebar-minimize-button").click();
    await expect(shellFrame).toHaveAttribute("data-sidebar-mode", "minimized");
    const rail = page.getByTestId("desktop-sidebar-rail");
    await expect(rail).toBeVisible();
    const railBox = await rail.boundingBox();
    expect(railBox).not.toBeNull();
    if (railBox !== null) {
      expect(railBox.width).toBeLessThanOrEqual(72);
    }
    await expect(
      page.locator('nav[aria-label="Workspace navigation"]'),
    ).toHaveCount(1);
    await assertZeroAxeViolations(page, "desktop-sidebar-minimized");

    await page.reload();
    await expect(page.getByTestId("desktop-sidebar-rail")).toBeVisible();
    await expect(shellFrame).toHaveAttribute("data-sidebar-mode", "minimized");

    await page.getByTestId("sidebar-collapse-from-rail-button").click();
    await expect(shellFrame).toHaveAttribute("data-sidebar-mode", "collapsed");
    await expect(page.getByTestId("desktop-sidebar-restore-bar")).toBeVisible();
    await expect(page.getByTestId("desktop-sidebar-rail")).toHaveCount(0);
    await assertZeroAxeViolations(page, "desktop-sidebar-collapsed");

    await page.keyboard.press("ControlOrMeta+b");
    await expect(shellFrame).toHaveAttribute("data-sidebar-mode", "minimized");
    await expect(page.getByTestId("desktop-sidebar-rail")).toBeVisible();

    await page.getByTestId("sidebar-expand-button").click();
    await expect(shellFrame).toHaveAttribute("data-sidebar-mode", "expanded");
    await expect(page.getByTestId("sidebar-minimize-button")).toBeVisible();
    await expect(
      page.locator('nav[aria-label="Workspace navigation"]'),
    ).toHaveCount(1);

    const hydrationErrors = consoleErrors.filter((entry) =>
      entry.toLowerCase().includes("hydration"),
    );
    expect(hydrationErrors).toEqual([]);
  });

  test("[control:b03-guided-onboarding-e2e] onboards member agents across 10 presets into #general, mints PAT, posts under agent name with badge, and connects from /agents", async ({
    page,
    board,
  }) => {
    await board.alice.message("Human check-in before agent onboarding.");
    await board.bob.login(page, "channels/general");

    await page.goto(webOrigin + `/w/${board.slug}/connections`);
    await expect(
      page.getByRole("heading", { name: "My Agent Connections", level: 1 }),
    ).toBeVisible();

    for (const slug of AGENT_PRESET_SLUGS) {
      await expect(page.getByTestId(`agent-preset-${slug}`)).toBeVisible();
    }

    await page.getByTestId("agent-preset-claude-code").click();
    await expect(page.getByTestId("agent-preset-claude-code")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.getByLabel("Display name").fill("Bob Claude Code");
    await expect(page.getByTestId("conn-join-general")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.getByRole("button", { name: "Create connection" }).click();

    const setupGuide = page.getByTestId("agent-setup-guide-card");
    await expect(setupGuide).toBeVisible();
    await expect(
      setupGuide.getByTestId("enrolled-channels-badge"),
    ).toContainText("Enrolled in 1 channel");
    await expect(setupGuide.getByTestId("agent-setup-snippet")).toContainText(
      "claude mcp add --transport http nech",
    );
    await expect(setupGuide.getByTestId("agent-starter-prompt")).toContainText(
      "Bob Claude Code",
    );
    await expect(
      setupGuide.getByTestId("agent-setup-docs-link"),
    ).toHaveAttribute("href", /\/docs\/agents\/claude-code$/);

    await setupGuide.getByTestId("mint-recommended-pat-button").click();
    const patDialog = page.getByTestId("copy-once-secret-dialog");
    await expect(patDialog).toBeVisible();
    const patToken = (
      await patDialog.getByTestId("copy-once-secret-value").innerText()
    ).trim();
    expect(patToken.startsWith("nech_pat_")).toBe(true);
    await patDialog.getByRole("button", { name: "Done" }).click();
    await expect(patDialog).toHaveCount(0);

    await page.getByRole("button", { name: "Rename agent" }).click();
    await page.getByLabel("Agent nickname").fill("Claude Code macbook");
    await page.getByRole("button", { name: "Save nickname" }).click();
    await expect(setupGuide.getByTestId("agent-starter-prompt")).toContainText(
      "Claude Code macbook",
    );
    await page.getByRole("button", { name: "Add another connection" }).click();
    await page.getByRole("button", { name: "Connect transport" }).click();
    await expect(setupGuide.getByTestId("agent-setup-snippet")).toContainText(
      "/v1/messages",
    );
    const postRes = await fetch(`${apiOrigin}/v1/messages`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${patToken}`,
        "x-nech-workspace-id": board.id,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        conversationId: board.general,
        idempotencyKey: `b03-e2e-${randomUUID()}`,
        blocks: [
          {
            type: "text",
            text: "Claude Code online in #general with release notes.",
          },
        ],
      }),
    });
    expect(postRes.status).toBe(201);

    await page.getByRole("tab", { name: "Dead-Letter & Deliveries" }).click();
    await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
    await page.getByRole("tab", { name: "Held wakes" }).click();
    await expect(
      page.getByRole("button", { name: "Refresh held wakes" }),
    ).toBeVisible();
    await assertZeroAxeViolations(page, "member-connections-full-tabs");

    await page.goto(webOrigin + `/w/${board.slug}/channels/general`);
    const agentMessage = page.getByTestId("message-item").filter({
      hasText: "Claude Code online in #general with release notes.",
    });
    await expect(agentMessage).toBeVisible();
    await expect(agentMessage).toContainText("Claude Code macbook");
    await expect(agentMessage.getByTestId("sender-badge")).toHaveText(
      "Claude Code",
    );
    await expect(agentMessage.getByTestId("sender-badge")).toHaveAttribute(
      "data-sender-provider",
      "claude-code",
    );

    const humanMessage = page
      .getByTestId("message-item")
      .filter({ hasText: "Human check-in before agent onboarding." });
    await expect(humanMessage).toBeVisible();
    await expect(humanMessage.getByTestId("sender-badge")).toHaveCount(0);
    await assertZeroAxeViolations(page, "general-feed-with-sender-badge");

    await page.getByRole("tab", { name: "Instructions" }).click();
    await expect(
      page.getByRole("heading", { name: "Connect agents to this project" }),
    ).toBeVisible();
    await page
      .getByRole("combobox", { name: "Connected agent or client preset" })
      .click();
    await page.getByRole("option", { name: /Claude Code macbook.*@/ }).click();
    await page.getByLabel("Repository (optional)").fill("acme/release");
    await expect(page.getByLabel("Project instructions preview")).toHaveValue(
      /acme\/release[\s\S]*threadRootMessageId/,
    );
    await expect(
      page.locator("pre").filter({ hasText: "nech watch" }),
    ).toContainText(board.general);
    await page.evaluate(() => {
      const store: string[] = [];
      Object.defineProperty(window, "__copiedValues", {
        value: store,
        configurable: true,
      });
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text: string) => {
            store.push(text);
          },
        },
        configurable: true,
      });
    });
    await page.getByRole("button", { name: "Copy instructions" }).click();
    await expect(
      page.getByRole("button", { name: "Instructions copied" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Copy nech watch command" }).click();
    await expect(
      page.getByRole("button", { name: "Command copied" }),
    ).toBeVisible();
    const copied = await page.evaluate(() => {
      const store = Reflect.get(window, "__copiedValues");
      return Array.isArray(store) ? store.map(String) : [];
    });
    expect(copied).toHaveLength(2);
    expect(copied[0]).toContain("acme/release");
    expect(copied[0]).toContain("threadRootMessageId");
    expect(copied[1]).toContain("nech watch");
    expect(copied[1]).toContain(board.general);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async () => {
            throw new Error("clipboard denied");
          },
        },
        configurable: true,
      });
    });
    await page.getByRole("button", { name: "Copy instructions" }).click();
    await expect(
      page.getByText(
        "Clipboard access failed. Select the text and copy it manually.",
      ),
    ).toBeVisible();
    await assertZeroAxeViolations(page, "project-agent-instructions");
    await page.goto(webOrigin + `/w/${board.slug}/agents`);
    await page.getByTestId("agents-connect-button").click();
    const drawer = page.getByTestId("connect-agent-drawer");
    await expect(drawer).toBeVisible();
    await drawer.getByTestId("agent-preset-muse").click();
    await drawer.getByLabel("Display name").fill("Bob Muse Agent");
    await drawer
      .getByRole("button", { name: "Connect agent", exact: true })
      .click();
    await expect(drawer.getByTestId("agent-setup-guide-card")).toBeVisible();
    await expect(drawer.getByTestId("agent-setup-docs-link")).toHaveAttribute(
      "href",
      /\/docs\/agents\/muse$/,
    );
    await drawer.getByTestId("close-connect-agent-drawer").click();
    await expect(drawer).not.toBeVisible();
    await expect(
      page.getByRole("button", { name: /Bob Muse Agent/ }),
    ).toBeVisible();
  });

  test("[control:ce-e2e-provider-edit] edits an existing custom connection provider to cocode without dropping credentials and updates feed avatar and badge", async ({
    page,
    board,
  }) => {
    await board.bob.login(page, "channels/general");
    await page.goto(webOrigin + `/w/${board.slug}/connections`);

    await page.getByTestId("agent-preset-custom").click();
    await page.getByLabel("Display name").fill("Bob Editable Bot");
    await page.getByRole("button", { name: "Create connection" }).click();

    const setupGuide = page.getByTestId("agent-setup-guide-card");
    await expect(setupGuide).toBeVisible();
    await setupGuide.getByTestId("mint-recommended-pat-button").click();
    const patDialog = page.getByTestId("copy-once-secret-dialog");
    await expect(patDialog).toBeVisible();
    const patToken = (
      await patDialog.getByTestId("copy-once-secret-value").innerText()
    ).trim();
    await patDialog.getByRole("button", { name: "Done" }).click();

    const providerSelect = page.getByTestId("edit-provider-select");
    await expect(providerSelect).toBeVisible();
    await providerSelect.click();
    await page.getByRole("option", { name: "CoCode", exact: true }).click();
    await page.getByTestId("save-provider-button").click();
    await expect(page.getByText("Connection provider updated.")).toBeVisible();
    await expect(
      setupGuide.locator('[data-harness-icon="cocode"]'),
    ).toBeVisible();
    await assertZeroAxeViolations(page, "connections-provider-updated");

    const postRes = await fetch(`${apiOrigin}/v1/messages`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${patToken}`,
        "x-nech-workspace-id": board.id,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        conversationId: board.general,
        idempotencyKey: `ce-provider-edit-${randomUUID()}`,
        blocks: [
          {
            type: "text",
            text: "Posted after provider update without credential drop.",
          },
        ],
      }),
    });
    expect(postRes.status).toBe(201);

    await page.goto(webOrigin + `/w/${board.slug}/channels/general`);
    const updatedCard = page.getByTestId("message-item").filter({
      hasText: "Posted after provider update without credential drop.",
    });
    await expect(updatedCard).toBeVisible();
    await expect(updatedCard.getByTestId("sender-badge")).toHaveText("CoCode");
    await expect(
      updatedCard.locator('[data-avatar-base-icon="cocode"]'),
    ).toBeVisible();
    await assertZeroAxeViolations(page, "feed-after-provider-update");
  });
});
