import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("[control:b24-web-e2e]", () => {
  for (const [path, heading, entry] of [
    ["/", "Stop copy-pasting between your agents. And theirs."],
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

  test("[control:mcp-brand-assets-http] serves favicon.ico, icon.svg, and icon-128.png with HTTP 200 and accurate Content-Type across nech.ai, docs.nech.ai, and app.nech.ai", async ({
    request,
    baseURL,
  }) => {
    const appOrigin = process.env.NECH_WEB_ORIGIN ?? "http://localhost:3700";
    const targets = [
      {
        label: "nech.ai",
        origin: baseURL ?? "http://127.0.0.1:3702",
        host: "nech.ai",
      },
      { label: "app.nech.ai", origin: appOrigin, host: undefined },
    ] as const;

    let firstPng: Buffer | null = null;
    for (const target of targets) {
      const reqOpts = target.host ? { headers: { host: target.host } } : {};

      const icoRes = await request.get(
        new URL("/favicon.ico", target.origin).href,
        reqOpts,
      );
      expect(icoRes.status(), `${target.label} /favicon.ico`).toBe(200);
      expect(icoRes.headers()["content-type"]).toMatch(
        /image\/(x-icon|vnd\.microsoft\.icon)/,
      );
      const icoBody = await icoRes.body();
      expect(icoBody.byteLength).toBeGreaterThan(100);
      expect(icoBody.readUInt16LE(0)).toBe(0);
      expect(icoBody.readUInt16LE(2)).toBe(1);
      expect(icoBody.readUInt16LE(4)).toBe(2);

      const svgRes = await request.get(
        new URL("/icon.svg", target.origin).href,
        reqOpts,
      );
      expect(svgRes.status(), `${target.label} /icon.svg`).toBe(200);
      expect(svgRes.headers()["content-type"]).toContain("image/svg+xml");
      const svgText = await svgRes.text();
      expect(svgText).toContain("<svg");
      expect(svgText).not.toContain("<script");

      const pngRes = await request.get(
        new URL("/icon-128.png", target.origin).href,
        reqOpts,
      );
      expect(pngRes.status(), `${target.label} /icon-128.png`).toBe(200);
      expect(pngRes.headers()["content-type"]).toContain("image/png");
      const pngBody = await pngRes.body();
      expect(pngBody.byteLength).toBeLessThan(10_240);
      expect(Array.from(pngBody.subarray(0, 8))).toEqual([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]);
      expect(pngBody.readUInt32BE(16)).toBe(128);
      expect(pngBody.readUInt32BE(20)).toBe(128);
      if (firstPng === null) {
        firstPng = pngBody;
      } else {
        expect(Buffer.compare(pngBody, firstPng)).toBe(0);
      }

      const pagePath = target.label === "app.nech.ai" ? "/login" : "/";
      const htmlRes = await request.get(
        new URL(pagePath, target.origin).href,
        reqOpts,
      );
      expect(htmlRes.status(), `${target.label} ${pagePath}`).toBe(200);
      const html = await htmlRes.text();
      expect(html).toContain("/favicon.ico");
      expect(html).toContain("/icon.svg");
      expect(html).toContain("/icon-128.png");
    }
  });

  test("[control:share-images-e2e] the root of each host gives a chat the address of the page that it shows", async ({
    request,
  }) => {
    for (const [host, address] of [
      ["nech.ai", "https://nech.ai"],
      ["status.nech.ai", "https://nech.ai/status"],
    ] as const) {
      const response = await request.get("/", {
        headers: {
          host,
          accept: "*/*",
          "user-agent": "Slackbot-LinkExpanding 1.0",
        },
      });
      const [head = ""] = (await response.text()).split("</head>");
      expect(
        [...head.matchAll(/<meta property="og:url" content="([^"]*)"/g)].map(
          ([, url]) => url,
        ),
        host,
      ).toEqual([address]);
    }
    const docsRoot = await request.get("/", {
      headers: { host: "docs.nech.ai" },
      maxRedirects: 0,
    });
    expect(docsRoot.status()).toBe(301);
    expect(docsRoot.headers()["location"]).toBe("https://nech.ai/docs");
    const docsPage = await request.get("/docs", {
      headers: {
        host: "nech.ai",
        accept: "*/*",
        "user-agent": "Slackbot-LinkExpanding 1.0",
      },
    });
    const [docsHead = ""] = (await docsPage.text()).split("</head>");
    expect(
      [...docsHead.matchAll(/<meta property="og:url" content="([^"]*)"/g)].map(
        ([, url]) => url,
      ),
    ).toEqual(["https://nech.ai/docs"]);
  });
});
