import AxeBuilder from "@axe-core/playwright";
import { NECH_WEBSITE_URL, WAITLIST_FORM_VERSION } from "@nech/contracts";
import { expect, test } from "@playwright/test";
import {
  answerApiCalls,
  boardAgent,
  boardMessages,
  CONFIRM_PAGE,
  countBoardPictures,
  countRunningAnimations,
  CURSOR_MESSAGE,
  expectFinishedRelay,
  expectNoLaterApiCall,
  expectPageToFitTheScreen,
  FIRST_MESSAGES,
  HEADLINE,
  hero,
  MISSING_PAGE,
  NOT_OPEN_MESSAGE,
  PLUGGED_IN_AGENTS,
  readCordsDrawnByTheServer,
  readCordsPaintedBetweenPlugsAndSockets,
  readSettledLayoutShift,
  readSitemapPaths,
  scrollToEnd,
  sendAddress,
} from "./support/landing";

test.describe("[control:marketing-hero-e2e]", () => {
  test("the first screen holds the headline and the whole form", async ({
    page,
    isMobile,
  }) => {
    if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    for (const part of [
      hero(page).getByRole("heading", { name: HEADLINE, level: 1 }),
      hero(page).getByRole("textbox", { name: "Email address" }),
      hero(page).getByRole("button", { name: "Join the waiting list" }),
      hero(page).getByRole("link", { name: "Privacy notice" }),
    ])
      await expect(part).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });

  test("a press plugs an agent in and adds its message", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const cursor = boardAgent(page, "Cursor");
    await expect(cursor).toHaveAttribute("aria-pressed", "false");
    await expect(boardMessages(page)).toContainText(FIRST_MESSAGES);
    await cursor.click();
    await expect(cursor).toHaveAttribute("aria-pressed", "true");
    await expect(boardMessages(page)).toContainText([
      ...FIRST_MESSAGES,
      CURSOR_MESSAGE,
    ]);
  });
});

test.describe("[control:marketing-still-e2e]", () => {
  test("reduced motion shows the finished board and relay with no motion", async ({
    page,
    isMobile,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect
      .poll(() => readCordsPaintedBetweenPlugsAndSockets(page))
      .toEqual(PLUGGED_IN_AGENTS);
    expect(await countBoardPictures(page)).toBe(1);
    await expect(boardMessages(page)).toContainText(FIRST_MESSAGES);
    await expectFinishedRelay(page, isMobile);
    expect(await countRunningAnimations(page)).toBe(0);
    await scrollToEnd(page);
    expect(await countRunningAnimations(page)).toBe(0);
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("the server sends the headline, the messages, the cords and the relay", async ({
      page,
      isMobile,
    }) => {
      await page.goto("/");
      await expect(
        page.getByRole("heading", { name: HEADLINE, level: 1 }),
      ).toBeVisible();
      await expect(boardMessages(page)).toContainText(FIRST_MESSAGES);
      expect(await readCordsDrawnByTheServer(page)).toEqual(PLUGGED_IN_AGENTS);
      await expectFinishedRelay(page, isMobile);
      expect(await countRunningAnimations(page)).toBe(0);
    });

    test("the confirm page says that this step needs JavaScript", async ({
      page,
    }) => {
      await page.goto(CONFIRM_PAGE);
      const main = page.getByRole("main");
      await expect(
        main.getByRole("heading", { name: "Confirm your address.", level: 1 }),
      ).toBeVisible();
      await expect(main.getByRole("paragraph")).toContainText(
        "This step needs JavaScript.",
      );
    });
  });
});

test.describe("[control:marketing-a11y-e2e]", () => {
  for (const [path, status] of [
    ["/", 200],
    ["/privacy", 200],
    [CONFIRM_PAGE, 200],
    [MISSING_PAGE, 404],
  ] as const) {
    test(`${path} passes WCAG 2 A and AA in its finished state and fits the screen`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      const response = await page.goto(path);
      expect(response?.status()).toBe(status);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      expect(results.violations).toEqual([]);
      await expectPageToFitTheScreen(page);
    });
  }
});

test("[control:marketing-header-e2e] the header stays in one row on a phone that is 360 px wide", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  for (const path of ["/", "/docs"]) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    const links = page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link");
    const middles = await links.evaluateAll((items) =>
      items.map((item) => {
        const { top, height } = item.getBoundingClientRect();
        return Math.round(top + height / 2);
      }),
    );
    expect(middles.length).toBeGreaterThan(1);
    expect(
      Math.max(...middles) - Math.min(...middles),
      `rows of the header on ${path}`,
    ).toBeLessThan(10);
  }
});

test("[control:marketing-layout-shift-e2e] the home page stays still and fits the screen while it loads and scrolls", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await scrollToEnd(page);
  expect(await readSettledLayoutShift(page)).toBeLessThan(0.05);
  await expectPageToFitTheScreen(page);
});

test.describe("[control:waitlist-join-e2e]", () => {
  for (const [httpStatus, status, message] of [
    [200, "joined", "You are on the list."],
    [503, "not_open", NOT_OPEN_MESSAGE],
    [503, "unavailable", "We could not finish your sign-up. Try again later."],
  ] as const) {
    test(`one submit sends the pressed agents once and shows the ${status} reply`, async ({
      page,
    }) => {
      await page.clock.install();
      const calls = await answerApiCalls(page, httpStatus, { status });
      await page.goto("/", { waitUntil: "networkidle" });
      for (const name of ["Gemini CLI", "Cursor", "Codex"])
        await boardAgent(page, name).click();
      await sendAddress(page, "ada@example.com");
      await expect(hero(page).getByText(message)).toBeFocused();
      await expectNoLaterApiCall(page);
      expect(calls).toEqual([
        {
          method: "POST",
          url: expect.stringMatching(/^https?:\/\/[^/]+\/v1\/waitlist$/),
          body: {
            email: "ada@example.com",
            agents: ["cursor", "gemini-cli"],
            formVersion: WAITLIST_FORM_VERSION,
            website: "",
          },
        },
      ]);
    });
  }

  for (const [httpStatus, reply, heading, guides] of [
    [
      200,
      { status: "confirmed", agents: ["codex"] },
      "You are on the list.",
      ["Set up Codex"],
    ],
    [410, { status: "link_expired" }, "This link does not work any more.", []],
  ] as const) {
    test(`[control:waitlist-scan] a load of the confirm page sends nothing and one press shows the ${reply.status} reply`, async ({
      page,
    }) => {
      await page.clock.install();
      const calls = await answerApiCalls(page, httpStatus, reply);
      await page.goto(CONFIRM_PAGE, { waitUntil: "networkidle" });
      expect(calls).toEqual([]);
      await page.getByRole("button", { name: "Confirm my address" }).click();
      await expect(
        page.getByRole("heading", { name: heading, level: 1 }),
      ).toBeVisible();
      await expect(page.getByRole("link", { name: /^Set up / })).toHaveText([
        ...guides,
      ]);
      await expectNoLaterApiCall(page);
      expect(calls).toEqual([
        {
          method: "POST",
          url: expect.stringMatching(
            /^https?:\/\/[^/]+\/v1\/waitlist\/confirm$/,
          ),
          body: { token: "sealed-claim" },
        },
      ]);
    });
  }
});

test("[control:waitlist-origin-e2e] the API with no Resend key lets the site read that the list is not open", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await sendAddress(page, "ada@example.com");
  await expect(hero(page).getByText(NOT_OPEN_MESSAGE)).toBeVisible();
});

test.describe("[control:marketing-legal-e2e]", () => {
  test("the footer of each public page names the company and links to the privacy notice", async ({
    page,
  }) => {
    const listedPaths = await readSitemapPaths(page);
    expect(listedPaths).toEqual(
      expect.arrayContaining(["/", "/about", "/docs", "/privacy"]),
    );
    expect(listedPaths).not.toContain("/status");
    for (const path of [...listedPaths, CONFIRM_PAGE, MISSING_PAGE]) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      const footer = page.getByRole("contentinfo");
      await expect(footer, path).toContainText("company number 15713725");
      await expect(
        footer.getByRole("link", { name: "Privacy" }),
        path,
      ).toHaveAttribute("href", "/privacy");
    }
  });

  test("the notice, the share image, robots.txt and sitemap.xml answer 200 with their types", async ({
    page,
  }) => {
    await page.goto("/");
    const shareAddress = await page
      .locator('meta[property="og:image"]')
      .getAttribute("content");
    const { origin, pathname, search } = new URL(shareAddress ?? "");
    expect(origin).toBe(NECH_WEBSITE_URL);
    for (const [path, contentType] of [
      ["/privacy", "text/html; charset=utf-8"],
      [pathname + search, "image/png"],
      ["/robots.txt", "text/plain"],
      ["/sitemap.xml", "application/xml"],
    ] as const) {
      const response = await page.request.get(path);
      expect(response.status(), path).toBe(200);
      expect(response.headers()["content-type"], path).toBe(contentType);
    }
  });
});
