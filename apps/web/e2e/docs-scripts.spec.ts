import { gzipSync } from "node:zlib";
import { expect, test, type Page, type Response } from "@playwright/test";
import {
  HOME_SCRIPT_LIMIT_BYTES,
  SCRIPT_LIMIT_BYTES,
} from "./support/script-limits";

const HTML_LIMIT_BYTES = 1_000_000;

const PRESS_DELAYS_MS = [0, 5, 10, 15, 20, 40, 80] as const;

const PUBLIC_PAGES = [
  "/docs",
  "/docs/quickstarts",
  "/docs/agents",
  "/docs/agents/codex",
  "/docs/agents/custom",
  "/docs/agents/communication",
  "/docs/shareable-links",
  "/docs/mcp",
  "/docs/api",
  "/docs/api/memories",
  "/docs/cli",
  "/docs/security",
  "/privacy",
  "/no-such-page",
] as const;

async function scriptBytes(page: Page, path: string): Promise<number> {
  const sizes: Promise<number>[] = [];
  const weigh = (response: Response) => {
    if (response.request().resourceType() === "script")
      sizes.push(response.body().then((body) => gzipSync(body).byteLength));
  };
  page.on("response", weigh);
  await page.goto(path, { waitUntil: "networkidle" });
  page.off("response", weigh);
  return (await Promise.all(sizes)).reduce((total, size) => total + size, 0);
}

function rowHeights(page: Page, selector: string): Promise<readonly number[]> {
  return page
    .locator(selector)
    .evaluateAll((rows) =>
      rows
        .map((row) => Math.round(row.getBoundingClientRect().height))
        .filter((height) => height > 0),
    );
}

const openRecipe = (page: Page) =>
  page
    .getByRole("tablist", { name: "Self-made agent transports" })
    .getByRole("tab", { selected: true });

const shownPart = (page: Page, address: string) =>
  page.locator(address).filter({ visible: true });

async function holdFrames(page: Page): Promise<() => Promise<void>> {
  await page.addInitScript(() => {
    const held: FrameRequestCallback[] = [];
    const nextFrame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => held.push(callback);
    Reflect.set(window, "__nechShowRows", () => {
      window.requestAnimationFrame = nextFrame;
      held.splice(0).forEach((callback) => nextFrame(callback));
    });
  });
  return () =>
    page.evaluate(() => {
      const show: unknown = Reflect.get(window, "__nechShowRows");
      if (typeof show === "function") show();
    });
}

test.describe("a reader without scripts", () => {
  test.use({ javaScriptEnabled: false });

  for (const address of [
    "/docs/agents/custom#recipe-rest",
    "/docs/api/handoffs#post-v1-handoffs",
  ])
    test(`[control:docs-one-copy] sees one copy of the part at ${address}`, async ({
      page,
    }) => {
      await page.goto(address);
      const part = new URL(page.url()).hash;
      await expect(page.locator(part)).toHaveCount(2);
      await expect(shownPart(page, part)).toHaveCount(1);
      await expect(shownPart(page, part)).toBeInViewport();
    });
});

test.describe("[control:docs-scripts]", () => {
  test("a page of this suite reaches no address outside this machine", async ({
    page,
  }) => {
    const [blocked] = await Promise.all([
      page.waitForEvent("requestfailed"),
      page.goto("/terms"),
    ]);
    expect([
      new URL(blocked.url()).origin,
      blocked.failure()?.errorText,
    ]).toEqual(["https://plausible.io", "net::ERR_PROXY_CONNECTION_FAILED"]);
  });

  test("each public page loads at most 160 KB of scripts before the reader uses a control", async ({
    page,
  }) => {
    for (const path of PUBLIC_PAGES) {
      const bytes = await scriptBytes(page, path);
      expect(bytes, `scripts of ${path}`).toBeGreaterThan(0);
      expect(bytes, `scripts of ${path}`).toBeLessThanOrEqual(
        SCRIPT_LIMIT_BYTES,
      );
    }
  });

  test("the home page loads at most 200 KB of scripts", async ({ page }) => {
    const bytes = await scriptBytes(page, "/");
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThanOrEqual(HOME_SCRIPT_LIMIT_BYTES);
  });

  for (const [path, textOfSchema] of [
    ["/docs/mcp", "GetContactSelfInput"],
    ["/docs/api/messages", "SendMessageResponse"],
  ] as const)
    test(`${path} sends a schema one time and stays below 1 MB`, async ({
      request,
    }) => {
      const html = await (await request.get(path)).text();
      expect(Buffer.byteLength(html)).toBeLessThan(HTML_LIMIT_BYTES);
      expect(html.split(textOfSchema)).toHaveLength(2);
    });

  test("the copy of a part of a route is the schema that the part shows", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            Reflect.set(window, "__nechCopiedText", text);
          },
        },
      });
    });
    await page.goto("/docs/api/messages#post-v1-messages");
    const row = shownPart(page, "#post-v1-messages");
    await expect(row.getByRole("button", { name: /^POST/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(
      page.locator('.docs-directory [aria-expanded="true"]'),
    ).toHaveCount(1);
    await expect(row.getByRole("button", { name: /^Copy / })).toHaveCount(0);
    await row.getByRole("button", { name: /^Body / }).click();
    await row.getByRole("button", { name: /^Copy / }).click();
    const copied = await page.evaluate(() =>
      String(Reflect.get(window, "__nechCopiedText")),
    );
    expect(JSON.parse(copied)).toMatchObject({ required: true });
    expect(copied).toBe(await row.locator("pre").first().textContent());
  });

  test("the first press on a reference row opens it, with a mouse and with a keyboard", async ({
    page,
  }) => {
    await page.goto("/docs/mcp");
    await page.getByRole("button", { name: /^whoami / }).click();
    await expect(
      page.getByRole("button", { name: /^whoami / }),
    ).toHaveAttribute("aria-expanded", "true");

    await page.goto("/docs/cli");
    const row = page.getByRole("button", { name: /^audit\.list / });
    await row.focus();
    await page.keyboard.press("Enter");
    await expect(row).toHaveAttribute("aria-expanded", "true");
    await expect(
      page.getByRole("button", { name: "Copy audit.list" }),
    ).toBeVisible();
  });

  for (const [way, address] of [
    ["the address of a route", "#post-v1-handoffs"],
    ["a press on a route", ""],
  ] as const)
    test(`[control:docs-first-row] ${way} opens its row, also when the scripts are ready before the rows`, async ({
      page,
    }) => {
      const showRows = await holdFrames(page);
      await page.goto(`/docs/api/handoffs${address}`, {
        waitUntil: "networkidle",
      });
      const row = shownPart(page, "#post-v1-handoffs");
      await expect(row).toBeVisible();
      await expect(row.getByRole("button")).toHaveCount(0);
      if (address === "") await row.click();
      await showRows();
      await expect(row.getByRole("button", { name: /^POST/ })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      await expect(
        page.locator('.docs-directory [aria-expanded="true"]'),
      ).toHaveCount(1);
    });

  test("[control:docs-first-press] a press opens its row, also when React makes the rows again before they work", async ({
    page,
  }) => {
    await page.goto("/docs/mcp", { waitUntil: "networkidle" });
    const scripts = Promise.withResolvers<void>();
    await page.route("**/*.js", async (route) => {
      await scripts.promise;
      await route.continue();
    });
    const asked = page.waitForRequest("**/*.js");
    const pressed = await page
      .getByRole("button", { name: /^whoami / })
      .elementHandle();
    await pressed?.click();
    await asked;
    await pressed?.evaluate((button) => {
      button.prepend("a different text ");
    });
    scripts.resolve();
    await expect(
      page.getByRole("button", { name: /^whoami / }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(await pressed?.evaluate((button) => button.isConnected)).toBe(false);
  });

  test("an open route with its longest part open stays shorter than two windows", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 720 });
    await page.goto("/docs/api/handoffs#post-v1-handoffs");
    const row = shownPart(page, "#post-v1-handoffs");
    await row.getByRole("button", { name: /^Responses / }).click();
    await expect(row.locator("pre").last()).toBeVisible();
    const { height } = (await row.boundingBox()) ?? { height: Infinity };
    expect(height).toBeLessThan(2 * 720);
  });

  test("[control:docs-one-copy] a reader sees one copy of a part while React keeps a second one ready, and two seen copies fail", async ({
    page,
  }) => {
    const showRows = await holdFrames(page);
    await page.goto("/docs/agents/custom#recipe-rest", {
      waitUntil: "networkidle",
    });
    const heading = shownPart(page, "#recipe-rest");
    await expect(page.locator("#recipe-rest")).toHaveCount(2);
    await expect(heading).toHaveText("REST API");
    await showRows();
    await expect(page.locator("#recipe-rest")).toHaveCount(1);
    await expect(heading).toHaveText("REST API");
    await heading.evaluate((seen) => seen.after(seen.cloneNode(true)));
    await expect(heading.textContent()).rejects.toThrow(
      "strict mode violation",
    );
  });

  for (const [address, tab] of [
    ["#recipe-rest", "REST API"],
    ["#recipe-webhook", "Standard Webhooks"],
    ["#recipe-cli", "@nech/cli"],
  ] as const)
    test(`the address ${address} opens the recipe ${tab} at its heading`, async ({
      page,
    }) => {
      await page.goto(`/docs/agents/custom${address}`);
      const heading = shownPart(page, address);
      await expect(heading).toHaveText(tab);
      await expect(heading).toBeInViewport();
      await expect(
        page.getByRole("tab", { name: tab, exact: true }),
      ).toHaveAttribute("aria-selected", "true");
    });

  test("a recipe that the reader chooses stays open after the address changed, and the address of another recipe opens that one", async ({
    page,
  }) => {
    await page.goto("/docs/agents/custom#recipe-cli");
    await expect(openRecipe(page)).toHaveText("@nech/cli");
    await page.getByRole("link", { name: "Go to the steps" }).click();
    const chosen = page.getByRole("tab", { name: "Streamable HTTP MCP" });
    await chosen.click();
    await expect(openRecipe(page)).toHaveText("Streamable HTTP MCP");
    await expect(chosen).toBeFocused();
    await page.evaluate(() => {
      location.hash = "recipe-webhook";
    });
    await expect(openRecipe(page)).toHaveText("Standard Webhooks");
    await expect(shownPart(page, "#recipe-webhook")).toBeInViewport();
  });

  for (const address of ["#recipe-rest", "#recipe-cli"])
    test(`a reload of ${address} leaves the reader at the same place`, async ({
      page,
    }) => {
      await page.goto(`/docs/agents/custom${address}`);
      await expect(shownPart(page, address)).toBeInViewport();
      await page.evaluate(() => scrollTo(0, 2000));
      await page.reload({ waitUntil: "networkidle" });
      await expect(shownPart(page, address)).toBeVisible();
      expect(await page.evaluate(() => scrollY)).toBe(2000);
    });

  test("one press opens a row once, also when it comes while the page gets ready", async ({
    page,
  }) => {
    const states: string[] = [];
    for (const delay of PRESS_DELAYS_MS) {
      await page.goto("/docs/mcp", { waitUntil: "networkidle" });
      const row = page.getByRole("button", { name: /^whoami / });
      await row.evaluate(async (button, wait) => {
        button.dispatchEvent(
          new PointerEvent("pointerover", { bubbles: true }),
        );
        await new Promise((resolve) => setTimeout(resolve, wait));
        if (button instanceof HTMLElement) button.click();
      }, delay);
      await page.waitForTimeout(500);
      states.push(`${delay} ms ${await row.getAttribute("aria-expanded")}`);
    }
    expect(states).toEqual(PRESS_DELAYS_MS.map((delay) => `${delay} ms true`));
  });

  test("a control that did not load works on the next press", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async () => undefined },
      });
    });
    await page.goto("/docs/quickstarts", { waitUntil: "networkidle" });
    const copy = page.getByRole("button", {
      name: /^Cop(?:y|ied) Verify your identity/,
    });
    await page.route("**/*.js", (route) => route.abort());
    await copy.click();
    await expect(copy).toHaveText("Copy");
    await page.unroute("**/*.js");
    await copy.click();
    await expect(copy).toHaveText("Copied");
    await expect(
      page.getByRole("heading", { name: "Quickstarts", level: 1 }),
    ).toBeVisible();
  });

  for (const [path, selector] of [
    ["/docs/agents/codex", ".docs-code"],
    ["/docs/mcp", ".docs-directory .border-b"],
  ] as const)
    test(`${path} shows the same text at the same height without scripts`, async ({
      page,
      browser,
      baseURL,
      viewport,
    }) => {
      await page.goto(path, { waitUntil: "networkidle" });
      const withScripts = await rowHeights(page, selector);
      const context = await browser.newContext({
        javaScriptEnabled: false,
        ...(baseURL === undefined ? {} : { baseURL }),
        viewport,
      });
      try {
        const still = await context.newPage();
        await still.goto(path, { waitUntil: "networkidle" });
        expect(withScripts.length).toBeGreaterThan(3);
        expect(await rowHeights(still, selector)).toEqual(withScripts);
      } finally {
        await context.close();
      }
    });
});
