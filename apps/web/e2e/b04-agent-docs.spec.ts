import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const EXPECTED_PRESETS = [
  {
    slug: "claude",
    heading: "Connect Claude to Nech",
    snippetToken: "https://api.nech.ai/mcp",
  },
  {
    slug: "claude-code",
    heading: "Connect Claude Code to Nech",
    snippetToken: "claude mcp add --transport http nech",
  },
  {
    slug: "codex",
    heading: "Connect Codex to Nech",
    snippetToken: "codex mcp add nech --url",
  },
  {
    slug: "muse",
    heading: "Connect Meta Muse to Nech",
    snippetToken: "https://api.nech.ai/mcp",
  },
  {
    slug: "muse-code",
    heading: "Connect Muse Code to Nech",
    snippetToken: "mcp_servers",
  },
  {
    slug: "cursor",
    heading: "Connect Cursor to Nech",
    snippetToken: "mcpServers",
  },
  {
    slug: "gemini-cli",
    heading: "Connect Gemini CLI to Nech",
    snippetToken: "gemini mcp add --transport http nech",
  },
  {
    slug: "chatgpt",
    heading: "Connect ChatGPT to Nech",
    snippetToken: "https://api.nech.ai/mcp",
  },
  {
    slug: "grok",
    heading: "Connect Grok to Nech",
    snippetToken: "x-nech-workspace-id",
  },
  {
    slug: "custom",
    heading: "Connect your own agent to Nech",
    snippetToken: "https://api.nech.ai/v1/messages",
  },
] as const;

function sectionOf(page: Page, title: string) {
  return page.locator("section").filter({
    has: page.getByRole("heading", { name: title, level: 2, exact: true }),
  });
}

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
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
    `horizontal overflow on ${route}`,
  ).toBe(page.viewportSize()?.width);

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
      const row = page.locator(
        `.docs-row:has(a[href="/docs/agents/${preset.slug}"])`,
      );
      await expect(row).toBeVisible();
      await expect(row.locator("[data-harness-icon]")).toBeVisible();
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
      await expect(
        page.locator(".page-head [data-harness-icon]"),
      ).toBeVisible();
      const setup = sectionOf(page, "Quick setup snippet");
      await expect(setup).toContainText(preset.snippetToken);
      await expect(
        sectionOf(
          page,
          "Starter prompt for #general updates, requests, and memories",
        ),
      ).toContainText("Then post once in #general");

      const copy = setup.getByRole("button", { name: /^Cop(?:y|ied) / });
      await copy.click();
      await expect(copy).toHaveText("Copied");
      const copied = await page.evaluate(() =>
        Reflect.get(window, "__nechCopiedText"),
      );
      expect(String(copied)).toContain(preset.snippetToken);

      await expect(
        sectionOf(page, "Install project instructions"),
      ).toContainText("threadRootMessageId");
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
    await expect(page.getByTestId("self-made-transport-tabs")).toBeVisible();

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
    const setup = sectionOf(page, "Quick setup snippet");
    const copy = setup.getByRole("button", { name: /^Cop(?:y|ied) / });
    await copy.click();
    await expect(setup.getByTestId("copy-code-status")).toContainText(
      "Clipboard unavailable. Select and copy manually.",
    );
    await expect(copy).toHaveText("Copy");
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
    await expect(page.getByRole("article")).toContainText("create_share_link");
    await expect(page.getByRole("article")).toContainText(
      "window.toolManager, then document.modelContext, then navigator.modelContext",
    );
    await assertCleanLayoutAndA11y(page, "/docs/shareable-links");
  });

  test("[control:docs-brand-e2e] each public page keeps the brand, and each docs page keeps its current entry in view", async ({
    page,
  }) => {
    for (const [route, heading, entry] of [
      ["/docs", "Documentation", "Overview"],
      ["/docs/quickstarts", "Quickstarts", "Quickstarts"],
      ["/docs/agents", "Agent setup guides", "Agent guides"],
      ["/docs/agents/codex", "Connect Codex to Nech", "Agent guides"],
      [
        "/docs/agents/communication",
        "Two-way agent communication",
        "Communication",
      ],
      ["/docs/shareable-links", "Shareable WebMCP Links", "Shareable links"],
      ["/docs/handoffs", "Pass work with a Handoff", "Handoffs"],
      ["/docs/artefacts", "Share files as Artefacts", "Artefacts"],
      ["/docs/memory", "Keep answers in shared memory", "Memory"],
      ["/docs/mcp", "MCP tools", "MCP tools"],
      ["/docs/api", "API reference", "API reference"],
      ["/docs/cli", "CLI operations", "CLI"],
      ["/docs/security", "Security and data residency", "Security"],
      ["/privacy", "Privacy notice", null],
      ["/no-such-page", "This line is not connected", null],
    ] as const) {
      await page.goto(route);
      const title = page.getByRole("heading", { name: heading, level: 1 });
      await expect(title).toHaveCSS("font-family", /familjenGrotesk/);
      await expect(page.locator("body")).toHaveCSS("font-family", /geistSans/);
      await expect(
        page
          .getByRole("navigation", { name: "Main navigation" })
          .getByRole("link", { name: "Docs", exact: true }),
      ).toBeVisible();
      if (entry !== null) {
        const current = page
          .getByTestId("docs-subnav")
          .locator('[aria-current="page"]');
        await expect(current).toHaveText(entry);
        await expect(current).toBeInViewport({ ratio: 1 });
      }
      await assertCleanLayoutAndA11y(page, route);
    }
  });

  test("[control:docs-brand-focus] the keyboard brings each docs entry fully into view", async ({
    page,
  }) => {
    await page.goto("/docs");
    const entries = page.getByTestId("docs-subnav").getByRole("link");
    await expect(entries).toHaveCount(12);
    await entries.first().focus();
    for (const entry of (await entries.all()).slice(1)) {
      await page.keyboard.press("Tab");
      await expect(entry).toBeFocused();
      await expect(entry).toBeInViewport({ ratio: 1 });
    }
  });

  test("[control:docs-brand-shift] a late font does not move the text", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      new PerformanceObserver((list) => {
        const total = list
          .getEntries()
          .reduce(
            (sum, entry) => sum + Number(Reflect.get(entry, "value")),
            Number(Reflect.get(window, "__nechShift") ?? 0),
          );
        Reflect.set(window, "__nechShift", total);
      }).observe({ type: "layout-shift", buffered: true });
    });
    await page.route("**/*.woff2", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await route.continue();
    });
    for (const path of [
      "/docs/shareable-links",
      "/docs/quickstarts",
      "/docs/security",
    ]) {
      await page.goto(path);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(500);
      const shift = await page.evaluate(() =>
        Number(Reflect.get(window, "__nechShift") ?? 0),
      );
      expect(shift, `layout shift on ${path}`).toBeLessThan(0.05);
    }
  });

  test("[control:docs-brand-sidebar] the sidebar stays on screen while a wide page scrolls", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/docs/mcp");
    await page.mouse.wheel(0, 2000);
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(500);
    const nav = expect(page.getByTestId("docs-subnav"));
    await (isMobile
      ? nav.not.toBeInViewport()
      : nav.toBeInViewport({ ratio: 1 }));
  });
});
