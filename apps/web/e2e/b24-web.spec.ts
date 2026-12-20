import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("[control:b24-web-e2e]", () => {
  for (const [path, heading, entry] of [
    ["/", "Nech workspace"],
    ["/docs", "Documentation"],
    ["/docs/api", "API reference", "GET /v1/participants/me"],
    ["/docs/mcp", "MCP tools", "whoami"],
    ["/docs/cli", "CLI operations", "inbox.poll"],
    ["/docs/quickstarts", "Quickstarts"],
    ["/docs/security", "Security and data residency"],
    ["/status", "System status"],
  ] as const) {
    test(`${path} serves its content and passes WCAG 2 A and AA`, async ({
      page,
    }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(
        page.getByRole("heading", { name: heading, level: 1 }),
      ).toBeVisible();
      if (entry) {
        const detail = page.locator('[data-slot="collapsible"]').filter({
          has: page.locator('[data-slot="collapsible-trigger"]', {
            hasText: entry,
          }),
        });
        await detail.locator('[data-slot="collapsible-trigger"]').click();
        await expect(detail.locator("pre")).toBeVisible();
      }
      if (path === "/status") {
        const probe = await page.request.get(
          new URL("/ready", process.env.NECH_API_URL ?? "http://127.0.0.1:3701")
            .href,
        );
        expect(probe.status()).toBe(200);
        expect(await probe.json()).toMatchObject({ ok: true });
        await expect(page.getByRole("term")).toHaveText("API");
        await expect(page.getByRole("definition")).toHaveText("operational");
      }
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(
        overflow.scrollWidth,
        `horizontal overflow on ${path} (${overflow.scrollWidth} > ${overflow.innerWidth})`,
      ).toBeLessThanOrEqual(overflow.innerWidth);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }

  test("both apps serve uncached health and readiness responses", async ({
    request,
    baseURL,
  }) => {
    for (const [origin, check] of [
      [baseURL, "reference"],
      [process.env.NECH_WEB_ORIGIN ?? "http://localhost:3700", "api"],
    ] as const) {
      for (const endpoint of ["health", "ready"]) {
        const response = await request.get(
          new URL("/api/" + endpoint, origin).href,
        );
        expect(response.status()).toBe(200);
        expect(response.headers()["cache-control"]).toContain("no-store");
        expect(await response.json()).toEqual(
          endpoint === "health"
            ? { ok: true }
            : { ok: true, checks: { [check]: true } },
        );
      }
    }
  });
});
