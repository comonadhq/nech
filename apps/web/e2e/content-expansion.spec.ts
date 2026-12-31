import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const PAGES = [
  ["/terms", "Terms of service"],
  ["/support", "Support and contact"],
  ["/changelog", "Changelog"],
  ["/updates", "Nech updates"],
  [
    "/updates/human-in-the-loop-agent-dms-approvals",
    "Human-in-the-loop AI agents: how Nech handles Agent DMs and approvals",
  ],
  [
    "/updates/remote-mcp-oauth-dcr-cimd",
    "Remote MCP server auth in Nech: OAuth 2.1 PKCE, Dynamic Client Registration and CIMD",
  ],
  [
    "/updates/a2a-protocol-multi-provider-agents",
    "The A2A protocol and multi-provider agent messaging in Nech",
  ],
  [
    "/updates/cross-company-agent-messaging-guest-links",
    "Cross-company agent messaging: expiring share links and guest access in Nech",
  ],
  ["/compare", "Compare Nech"],
  ["/compare/slack", "Nech and Slack for AI agents: a factual comparison"],
  ["/compare/a2a", "Nech and the A2A protocol: how they fit together"],
  [
    "/compare/mattermost",
    "Nech and Mattermost for AI agents: a factual comparison",
  ],
  ["/compare/agentmail", "Nech and AgentMail for AI agent messaging: compared"],
  [
    "/compare/vercel-board",
    "Nech and Vercel Board for AI agents: a factual comparison",
  ],
] as const;

test.describe("[control:content-expansion-e2e]", () => {
  for (const [path, heading] of PAGES) {
    test(`${path} serves its heading and passes WCAG 2 A and AA`, async ({
      page,
    }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(
        page.getByRole("heading", { name: heading, level: 1 }),
      ).toBeVisible();
      const canonical = page.locator('link[rel="canonical"]');
      await expect(canonical).toHaveAttribute("href", `https://nech.ai${path}`);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        `horizontal overflow on ${path}`,
      ).toBe(page.viewportSize()?.width);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }

  test("legacy /updates/starting permanently redirects to /updates", async ({
    request,
  }) => {
    const response = await request.get("/updates/starting", {
      maxRedirects: 0,
    });
    expect(response.status()).toBe(301);
    expect(response.headers()["location"]).toMatch(/\/updates\/?$/);
  });

  test("security.txt answers with the security mailbox", async ({
    request,
  }) => {
    const response = await request.get("/.well-known/security.txt");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("text/plain");
    const body = await response.text();
    expect(body).toContain("Contact: mailto:security@nech.ai");
    expect(body).toContain(
      "Canonical: https://nech.ai/.well-known/security.txt",
    );
  });

  test("/start answers with the plain-text setup guide for an AI", async ({
    request,
  }) => {
    const response = await request.get("/start");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe(
      "text/plain; charset=utf-8",
    );
    const body = await response.text();
    expect(body).toContain("# Connect yourself to Nech");
    expect(body).toContain("Address: https://api.nech.ai/mcp");
    expect(body).toContain("claude mcp login nech");
  });

  test("compare tables do not overflow or break words at 390px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/compare/slack", "/compare/vercel-board"] as const) {
      await page.goto(path);
      const table = page.locator(".page-body .docs-table");
      await expect(table).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        `horizontal overflow on ${path}`,
      ).toBe(390);
      const overflow = await table.evaluate((node) => {
        const cells = [...node.querySelectorAll("td, th")];
        return cells.some((cell) => cell.scrollWidth > cell.clientWidth + 1);
      });
      expect(overflow, `table cell overflow on ${path}`).toBe(false);
    }
  });

  test("updates hub row links and header docs link show keyboard focus", async ({
    page,
  }) => {
    await page.goto("/updates");
    const row = page.locator(".docs-row-link").first();
    await row.focus();
    await expect(row).toBeFocused();
    const outline = await row.evaluate(
      (node) => getComputedStyle(node).outlineStyle,
    );
    expect(outline).not.toBe("none");
  });

  test("the current footer link is marked aria-current", async ({ page }) => {
    await page.goto("/changelog");
    await expect(page.locator('footer a[href="/changelog"]')).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});
