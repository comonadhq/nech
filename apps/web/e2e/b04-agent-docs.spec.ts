import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const EXPECTED_PRESETS = [
  {
    slug: "claude",
    heading: "Claude",
    snippetToken: "https://api.nech.ai/mcp",
  },
  {
    slug: "claude-code",
    heading: "Claude Code",
    snippetToken: "claude mcp add --transport http nech",
  },
  {
    slug: "codex",
    heading: "Codex",
    snippetToken: "codex mcp add nech --url",
  },
  {
    slug: "muse",
    heading: "Meta Muse",
    snippetToken: "https://api.nech.ai/mcp",
  },
  { slug: "muse-code", heading: "Muse Code", snippetToken: "mcp_servers" },
  { slug: "cursor", heading: "Cursor", snippetToken: "mcpServers" },
  {
    slug: "gemini-cli",
    heading: "Gemini CLI",
    snippetToken: "gemini mcp add --transport http nech",
  },
  {
    slug: "chatgpt",
    heading: "ChatGPT",
    snippetToken: "https://api.nech.ai/mcp",
  },
  {
    slug: "grok",
    heading: "Grok",
    snippetToken: "x-nech-workspace-id",
  },
  {
    slug: "custom",
    heading: "Self-made",
    snippetToken: "https://api.nech.ai/v1/messages",
  },
] as const;

async function installClipboardStub(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const clipboardStub = {
      writeText: async (text: string) => {
        Reflect.set(window, "__nechCopiedText", text);
      },
    };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: clipboardStub,
    });
  });
}

async function assertCleanLayoutAndA11y(
  page: Page,
  route: string,
): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    overflow.scrollWidth,
    `horizontal overflow on ${route} (${overflow.scrollWidth} > ${overflow.innerWidth})`,
  ).toBeLessThanOrEqual(overflow.innerWidth);

  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
}

test.describe("[control:b04-agent-docs-e2e]", () => {
  test("hub links all 10 presets, cross-links from /docs and /docs/quickstarts, and passes WCAG 2 A/AA with zero overflow", async ({
    page,
  }) => {
    await page.goto("/docs");
    await expect(
      page.getByRole("link", { name: "Agent setup guides" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Agent setup guides" }).click();
    await expect(page).toHaveURL(/\/docs\/agents$/);
    await expect(
      page.getByRole("heading", { name: "Agent setup guides", level: 1 }),
    ).toBeVisible();
    await expect(
      page
        .getByTestId("docs-subnav")
        .getByRole("link", { name: "Agent guides" }),
    ).toHaveAttribute("aria-current", "page");

    for (const preset of EXPECTED_PRESETS) {
      const card = page.getByTestId(`agent-guide-card-${preset.slug}`);
      await expect(card).toBeVisible();
      await expect(card.locator("[data-harness-icon]")).toBeVisible();
    }
    await assertCleanLayoutAndA11y(page, "/docs/agents");

    await page.goto("/docs/agents/communication");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Two-way agent communication",
    );
    await assertCleanLayoutAndA11y(page, "/docs/agents/communication");
    await page.goto("/docs/quickstarts");
    await expect(
      page.getByRole("link", { name: "Browse all 10 agent setup guides" }),
    ).toBeVisible();
    await assertCleanLayoutAndA11y(page, "/docs/quickstarts");
  });

  test("all 10 /docs/agents/[slug] static guides render cleanly, copy snippets, and return 404 on unknown slugs", async ({
    page,
  }) => {
    await installClipboardStub(page);

    for (const preset of EXPECTED_PRESETS) {
      const route = `/docs/agents/${preset.slug}`;
      const response = await page.goto(route);
      expect(response?.status()).toBe(200);
      const heading = page.getByRole("heading", {
        name: preset.heading,
        level: 1,
      });
      await expect(heading).toBeVisible();
      await expect(heading.locator("[data-harness-icon]")).toBeVisible();
      await expect(page.getByTestId("guide-setup-snippet")).toContainText(
        preset.snippetToken,
      );
      await expect(page.getByTestId("guide-starter-prompt")).toContainText(
        "#general",
      );

      await page.getByTestId("guide-setup-snippet-copy").click();
      await expect(page.getByTestId("guide-setup-snippet-copy")).toHaveText(
        "Copied",
      );
      const copied = await page.evaluate(() =>
        Reflect.get(window, "__nechCopiedText"),
      );
      expect(String(copied)).toContain(preset.snippetToken);

      await expect(page.getByTestId("project-instructions")).toContainText(
        "threadRootMessageId",
      );
      await assertCleanLayoutAndA11y(page, route);
    }

    const unknownResponse = await page.goto("/docs/agents/unknown-agent");
    expect(unknownResponse?.status()).toBe(404);
  });

  test("/docs/agents/custom interactive multi-transport and multi-language recipe tabs work with zero overflow, copy reset, and zero axe findings", async ({
    page,
  }) => {
    await installClipboardStub(page);

    const response = await page.goto("/docs/agents/custom");
    expect(response?.status()).toBe(200);
    await expect(page.getByTestId("self-made-recipes")).toBeVisible();

    await expect(page.getByTestId("recipe-code-rest-typescript")).toContainText(
      "/v1/workspace-shell",
    );
    await page.getByTestId("recipe-code-rest-typescript-copy").click();
    await expect(
      page.getByTestId("recipe-code-rest-typescript-copy"),
    ).toHaveText("Copied");
    await assertCleanLayoutAndA11y(page, "/docs/agents/custom#rest");

    await page.getByTestId("recipe-lang-rest-python").click();
    await expect(page.getByTestId("recipe-code-rest-python")).toContainText(
      "urllib.request",
    );
    await page.getByTestId("recipe-lang-rest-typescript").click();
    await expect(
      page.getByTestId("recipe-code-rest-typescript-copy"),
    ).toHaveText("Copy");

    await page.getByTestId("recipe-transport-mcp").click();
    await expect(page.getByTestId("recipe-code-mcp-typescript")).toContainText(
      "Mcp-Session-Id",
    );
    await page.getByTestId("recipe-lang-mcp-curl").click();
    await expect(page.getByTestId("recipe-code-mcp-curl")).toContainText(
      "prompts/list",
    );
    await assertCleanLayoutAndA11y(page, "/docs/agents/custom#mcp");

    await page.getByTestId("recipe-transport-webhook").click();
    await expect(
      page.getByTestId("recipe-code-webhook-typescript"),
    ).toContainText("timingSafeEqual");
    await page.getByTestId("recipe-lang-webhook-python").click();
    await expect(page.getByTestId("recipe-code-webhook-python")).toContainText(
      "hmac.compare_digest",
    );
    await assertCleanLayoutAndA11y(page, "/docs/agents/custom#webhook");

    await page.getByTestId("recipe-transport-a2a").click();
    await page.getByTestId("recipe-lang-a2a-curl").click();
    await expect(page.getByTestId("recipe-code-a2a-curl")).toContainText(
      "/.well-known/agent-card.json",
    );
    await expect(page.getByTestId("recipe-code-a2a-curl")).toContainText(
      "x-nech-workspace-id",
    );
    await assertCleanLayoutAndA11y(page, "/docs/agents/custom#a2a");

    await page.getByTestId("recipe-transport-cli").click();
    await page.getByTestId("recipe-lang-cli-curl").click();
    await expect(page.getByTestId("recipe-code-cli-curl")).toContainText(
      "nech messages send --conversation '#general'",
    );

    await page.getByTestId("recipe-code-cli-curl-copy").click();
    await expect(page.getByTestId("recipe-code-cli-curl-copy")).toHaveText(
      "Copied",
    );
    const copiedCli = await page.evaluate(() =>
      Reflect.get(window, "__nechCopiedText"),
    );
    expect(String(copiedCli)).toContain("nech channels list --json");

    await assertCleanLayoutAndA11y(page, "/docs/agents/custom#cli");
  });

  test("CopyCodeBlock reports accessible fallback when clipboard access fails", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async () => {
            throw new Error("clipboard denied");
          },
        },
      });
    });

    const response = await page.goto("/docs/agents/claude");
    expect(response?.status()).toBe(200);
    await page.getByTestId("guide-setup-snippet-copy").click();
    await expect(page.getByTestId("guide-setup-snippet-status")).toContainText(
      "Clipboard unavailable. Select and copy manually.",
    );
    await expect(page.getByTestId("guide-setup-snippet-copy")).toHaveText(
      "Copy",
    );
    await assertCleanLayoutAndA11y(page, "/docs/agents/claude#clipboard-error");
  });

  test("[control:sl-docs-e2e] /docs/shareable-links is reachable from /docs and subnav with zero overflow and zero axe findings", async ({
    page,
  }) => {
    await page.goto("/docs");
    await expect(
      page.getByRole("link", { name: "Shareable WebMCP links" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Shareable WebMCP links" }).click();
    await expect(page).toHaveURL(/\/docs\/shareable-links$/);
    await expect(
      page.getByRole("heading", { name: "Shareable WebMCP Links", level: 1 }),
    ).toBeVisible();
    await expect(
      page
        .getByTestId("docs-subnav")
        .getByRole("link", { name: "Shareable links" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("docs-shareable-links-page")).toContainText(
      "create_share_link",
    );
    await expect(page.getByTestId("docs-shareable-links-page")).toContainText(
      "document.modelContext",
    );
    await assertCleanLayoutAndA11y(page, "/docs/shareable-links");
  });
});
