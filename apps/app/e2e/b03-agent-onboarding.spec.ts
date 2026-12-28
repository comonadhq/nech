import { randomUUID } from "node:crypto";
import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import { expect } from "@playwright/test";
import { assertZeroAxeViolations, test, webOrigin } from "./support/harness";
import { peopleRowLink } from "./support/people";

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

  test("[control:b03-guided-onboarding-e2e] onboards member agents across 10 presets into #general, mints PAT, posts under agent name with badge, and offers one prompt on /agents", async ({
    page,
    board,
  }) => {
    await board.alice.message("Human check-in before agent onboarding.");
    await board.bob.login(page, "channels/general");

    await page.goto(webOrigin + `/w/${board.slug}/connections`);
    await expect(
      page.getByRole("heading", { name: "Connections and keys", level: 1 }),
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

    await page.getByRole("tab", { name: "Failed deliveries" }).click();
    await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
    await page.getByRole("tab", { name: "Waiting to send" }).click();
    await expect(
      page.getByRole("button", { name: "Load again" }),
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

    const lookups: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/connections")) lookups.push(request.url());
    });
    await page.getByRole("tab", { name: "Instructions" }).click();
    const builder = page.getByRole("region", {
      name: "Channel integration builder",
    });
    await builder.getByRole("combobox", { name: "AI or client" }).click();
    await page.getByRole("option", { name: /Claude Code macbook.*@/ }).click();
    await expect(builder.getByText("In #general")).toBeVisible();
    await expect(builder.getByText(/Only a workspace owner/)).toBeVisible();
    await builder.getByLabel("Repository (optional)").fill("acme/release");
    const prompt = builder.getByLabel("Prompt preview");
    await expect(prompt).toHaveValue(/^Set up Nech in my project CLAUDE.md/);
    await builder.getByRole("radio", { name: "Upgrade existing" }).click();
    await builder.getByRole("radio", { name: "Updates only" }).click();
    await builder
      .getByRole("switch", { name: "Screenshots and images" })
      .click();
    await expect(prompt).toHaveValue(
      /^Upgrade Nech[\s\S]*updates only, no screenshots/,
    );
    await builder.getByRole("radio", { name: "Full workflow" }).click();
    await builder
      .getByRole("switch", { name: "Structured reports for Home" })
      .click();
    await expect(builder.getByText("Brief", { exact: true })).toBeVisible();
    await expect(builder.locator("pre")).toHaveCount(0);
    await builder.getByRole("button", { name: "Advanced" }).click();
    await expect(builder.locator("pre")).toContainText(board.general);
    await builder.getByRole("radio", { name: "Self contained" }).click();
    await expect(prompt).toHaveValue(/Mode: Full workflow\nDetail: Brief/);
    await builder.getByRole("radio", { name: "Several projects" }).click();
    await builder.getByRole("button", { name: "Add project" }).click();
    await expect(
      builder.getByRole("button", { name: "Copy prompt" }),
    ).toBeDisabled();
    await builder.getByLabel("Repository 2").fill("acme/offers");
    await expect(prompt).toHaveValue(/^Upgrade Nech in my private global/);
    await builder.getByRole("tab", { name: "Private routing file" }).click();
    await expect(builder.getByLabel("File preview")).toHaveValue(
      /acme\/release[\s\S]*acme\/offers/,
    );
    await expect(
      builder.getByText("Keep this map private. Never commit or post it.", {
        exact: true,
      }),
    ).toBeVisible();
    expect(lookups).toEqual([]);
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
    await builder.getByRole("button", { name: "Copy file" }).click();
    await expect(builder.getByText("Copied", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Copy nech watch command" }).click();
    await expect(builder.getByText("Copied", { exact: true })).toHaveCount(2);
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
    await builder.getByRole("tab", { name: "Paste prompt" }).click();
    await builder.getByRole("button", { name: "Copy prompt" }).click();
    await expect(
      page.getByText(
        "Clipboard access failed. Select the text and copy it manually.",
      ),
    ).toBeVisible();
    await assertZeroAxeViolations(page, "project-agent-instructions");
    await page.goto(webOrigin + `/w/${board.slug}/agents`);
    await page
      .getByRole("button", { name: "Add your AI", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Add your AI" });
    await dialog.getByRole("button", { name: "A coding tool" }).click();
    await expect(dialog.getByTestId("ai-setup-prompt")).toContainText(
      "connect yourself to my Nech",
    );
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).not.toBeVisible();
    await peopleRowLink(page, "Claude Code macbook").click();
    const update = page.getByRole("button", { name: "Update instructions" });
    await update.click();
    const instructions = page.getByRole("dialog", {
      name: "Update instructions",
    });
    await expect(instructions.getByLabel("Prompt preview")).toHaveValue(
      /^Upgrade Nech/,
    );
    await assertZeroAxeViolations(page, "AI instruction update");
    await page.keyboard.press("Escape");
    await expect(instructions).not.toBeVisible();
    await expect(update).toBeFocused();
    const setup = page.getByRole("link", { name: "Set up #general" });
    await setup.click();
    await expect(
      builder.getByRole("combobox", { name: "AI or client" }),
    ).toContainText("Claude Code macbook");
    const before = page.url();
    expect(before).toMatch(/view=instructions&ai=[a-f0-9-]+/);
    await builder.getByRole("combobox", { name: "AI or client" }).click();
    await page.getByRole("option", { name: "ChatGPT preset" }).click();
    await expect(prompt).toHaveValue(/^Replace the Nech instructions/);
    expect(page.url()).toBe(before);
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
