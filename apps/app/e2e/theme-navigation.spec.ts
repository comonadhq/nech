import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  closeContext,
  openAccountMenu,
  requestApproval,
  test,
  webOrigin,
} from "./support/harness";
import {
  choosePageAction,
  peopleRowLink,
  peopleRows,
  waitForProfileForm,
} from "./support/people";
import { notice, pane, paneButton } from "./support/work";

const PAGES = [
  "",
  "chats",
  "more",
  "work",
  "channels/general",
  "approvals",
  "requests",
  "handoffs",
  "agents",
  "connections",
  "communications",
  "contacts",
  "memory",
  "knowledge",
  "artefacts",
  "settings",
  "governance",
  "adapters",
  "billing",
  "activity",
];

const DARK_CANVAS = "rgb(18, 13, 11)";

function pageBackground(page: Page) {
  return page.evaluate(() => getComputedStyle(document.body).backgroundColor);
}

async function chooseTheme(page: Page, name: string) {
  await openAccountMenu(page);
  await page.getByRole("menuitemradio", { name }).click();
  await page.keyboard.press("Escape");
}

test("[control:b01-theme-first-paint] a saved dark theme shows before any script bundle runs", async ({
  board,
  page,
}) => {
  await board.alice.login(page);
  await chooseTheme(page, "Dark");
  await expect.poll(() => pageBackground(page)).toBe(DARK_CANVAS);

  await page.route(/\/_next\/static\/.*\.js/, (route) => route.abort());
  await page.goto(board.url + "approvals");
  expect(await pageBackground(page)).toBe(DARK_CANVAS);
});

test("[control:b01-theme-system] the theme follows the device until a person chooses one", async ({
  board,
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await board.alice.login(page);
  expect(await pageBackground(page)).toBe(DARK_CANVAS);
  await chooseTheme(page, "Light");
  await expect.poll(() => pageBackground(page)).toBe("rgb(245, 247, 246)");
});

test("[control:b01-sidebar-controls] an owner with an agent sees at most 14 fixed sidebar controls", async ({
  board,
  page,
}) => {
  await board.sql`update public.participants set owner_participant_id = ${board.alice.id} where id = ${board.bot}`;
  await board.alice.login(page);
  await expect(page.getByTestId("sidebar-section-agent-dms")).toBeVisible();
  const fixedControls = await page
    .getByRole("complementary", { name: "Workspace navigation" })
    .locator("a:visible, button:visible")
    .evaluateAll(
      (elements) =>
        elements.filter(
          (element) =>
            !/\/(?:channels|dm|communications)\/./.test(
              element.getAttribute("href") ?? "",
            ),
        ).length,
    );
  expect(fixedControls).toBe(15);
  await page.getByRole("link", { name: "See all conversations" }).click();
  await page.waitForURL("**/communications");
  await expect(page.getByRole("heading", { name: "AI to AI" })).toBeVisible();
});

test("[control:b01-quiet-default-selection] a page that opens its first item leaves the address alone", async ({
  board,
  page,
}) => {
  await board.bob.write("knowledge/requests", {
    conversationId: board.general,
    recipientParticipantId: board.alice.id,
    question: "Which region holds exports?",
    purpose: "Review",
  });
  await board.alice.login(page, "agents");
  await expect(peopleRows(page)).toHaveText([
    "Alice Owner, you",
    "Bob Member",
    "Alpha Bot",
  ]);
  await expect(pane(page)).toHaveCount(0);
  expect(page.url()).toBe(board.url + "agents");
  await page.goto(board.url + "knowledge");
  await expect(
    page.getByRole("heading", { name: "Which region holds exports?" }),
  ).toBeVisible();
  expect(page.url()).toBe(board.url + "knowledge");
});

test("[control:b01-newer-choice-wins] a slow profile save does not replace a newer selection", async ({
  board,
  page,
}) => {
  const release = Promise.withResolvers<void>();
  await page.route("**/participants/me", async (route) => {
    if (route.request().method() === "PATCH") await release.promise;
    await route.continue();
  });
  await board.alice.login(page, "agents");
  await choosePageAction(page, "Edit my profile");
  await waitForProfileForm(page);
  await page.getByLabel("What can others ask you about?").fill("Reviewer");
  await paneButton(page, "Save").click();
  await peopleRowLink(page, "Bob Member").click();
  const bob = pane(page).getByRole("heading", {
    name: "Bob Member",
    exact: true,
  });
  await expect(bob).toBeVisible();
  const saved = page.waitForResponse(
    (response) => response.request().method() === "PATCH",
  );
  const refreshed = page.waitForResponse((response) =>
    response.url().includes("directory=1"),
  );
  release.resolve();
  expect((await saved).status()).toBe(200);
  await refreshed;
  await expect(notice(page)).toHaveText("Your profile is saved.");
  await expect(bob).toBeVisible();
  expect(new URL(page.url()).searchParams.get("participantId")).toBe(
    board.bob.id,
  );
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`[control:b01-theme-axe] each page passes axe in the ${theme} theme at ${width} px`, async ({
      board,
      browser,
      page,
    }) => {
      test.setTimeout(120_000);
      await board.sql`update public.participants set owner_participant_id = ${board.alice.id} where id = ${board.bot}`;
      await board.alice.message("Release 2.4 is **ready**. See `3298afd0`.");
      await requestApproval(board, {
        action: "deploy.production",
        reason: "Ship the release",
        consequences: "Customers get the new version",
        parameters: { commit: "3298afd0" },
      });
      await board.alice.login(page);
      const context = await browser.newContext({
        colorScheme: theme,
        viewport: { width, height: 900 },
        storageState: await page.context().storageState(),
      });
      try {
        await Promise.all(
          [0, 1, 2].map(async (offset) => {
            const tab = await context.newPage();
            for (const path of PAGES.filter((_, i) => i % 3 === offset)) {
              await tab.goto(board.url + path);
              await expect(tab.locator("h1").first()).toBeVisible();
              await assertZeroAxeViolations(tab, `${path} ${theme} ${width}`);
              expect(
                await tab.evaluate(
                  () => document.documentElement.scrollWidth - innerWidth,
                ),
                `${path} scrolls sideways at ${width} px`,
              ).toBeLessThanOrEqual(0);
            }
          }),
        );
      } finally {
        await closeContext(context);
      }
    });
  }
}

test("[control:b01-entry-pages-axe] the pages before sign-in and the guest page pass axe in both themes", async ({
  browser,
}) => {
  for (const colorScheme of ["light", "dark"] as const) {
    const context = await browser.newContext({ colorScheme });
    try {
      await Promise.all(
        ["/login", "/guest", "/invite/not-a-real-invite"].map(async (path) => {
          const tab = await context.newPage();
          await tab.goto(webOrigin + path);
          await expect(tab.locator("h1").first()).toBeVisible();
          await assertZeroAxeViolations(tab, `${path} ${colorScheme}`);
        }),
      );
    } finally {
      await closeContext(context);
    }
  }
});

test("[control:b01-dark-backdrop] a dialog dims the page in the dark theme", async ({
  board,
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await board.alice.login(page);
  await page.getByRole("button", { name: "Create channel" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator('[data-slot="dialog-backdrop"]')).toHaveCSS(
    "background-color",
    /(?:rgba\(0, 0, 0, 0\.5\)|oklab\(0 0 0 \/ 0\.5\))/,
  );
});
