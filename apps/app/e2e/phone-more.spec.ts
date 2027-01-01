import { expect } from "@playwright/test";
import { assertZeroAxeViolations, test } from "./support/harness";
import {
  back,
  backToChats,
  expectSafeControls,
  lowMore,
  moreTab,
  PHONE,
  setSafeArea,
  tabs,
} from "./support/phone";

test.use({ viewport: PHONE });

test("[control:phone-more-rows] More has four rows, the Workspace menu and the account menu", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await page
    .getByRole("textbox", { name: "Message #general" })
    .fill("The offer for the fair");
  await backToChats(page).click();
  await setSafeArea(page);
  await moreTab(page).click();
  await expect(page).toHaveURL(board.url + "more");
  await expect(page).toHaveTitle("Nech");
  await expect(moreTab(page)).toHaveAttribute("aria-current", "page");
  const main = page.getByRole("main");
  const rows = main.getByRole("navigation", { name: "More" });
  await expect(rows.getByRole("link")).toHaveText(["Library", "Settings"]);
  await expect(rows.getByRole("button")).toHaveCount(2);
  const workspace = rows.getByRole("button", { name: /Workspace.*Board/u });
  const account = rows.getByRole("button", { name: /Account.*Alice Owner/u });
  await expect(workspace).toContainText("Live");
  await expect(account).toBeVisible();
  await expect(rows).not.toContainText("general");
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await assertZeroAxeViolations(page, "More in " + theme);
    await expectSafeControls(page.locator("button:visible, a:visible"));
  }
  await workspace.click();
  await expect(
    page.getByRole("menuitem", { name: "Rename workspace" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await account.click();
  await page.getByRole("menuitemradio", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-color-scheme",
    "light",
  );
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  const question = page.getByTestId("sign-out-question");
  await expect(question).toContainText("You did not send or save a message");
  await question.getByRole("button", { name: "Stay here" }).click();
  await expect(account).toBeVisible();
  await account.click();
  await page.getByRole("menuitem", { name: "Your profile" }).click();
  await expect(page).toHaveURL(
    board.url + "agents?participantId=" + board.alice.id,
  );
});

test("[control:phone-more-low] More shows every destination inside the edges when the tabs are hidden", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "work");
  const main = page.getByRole("main");
  const rows = main.getByRole("navigation", { name: "More" });

  await setSafeArea(page, "landscape");
  await page.setViewportSize({ width: 667, height: 375 });
  await expect(lowMore(page)).toHaveAttribute(
    "href",
    "/w/" + board.slug + "/more",
  );
  await lowMore(page).click();
  await expect(tabs(page)).toBeHidden();
  await expect(rows.getByRole("link")).toHaveText([
    "Home",
    "Chats",
    "Work",
    "People and AI",
    "Library",
    "Settings",
  ]);
  await expectSafeControls(main.locator("a:visible, button:visible"));
  await assertZeroAxeViolations(page, "More on a low phone");
  await page.setViewportSize({ width: 568, height: 320 });
  await expectSafeControls(main.locator("a:visible, button:visible"));
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(rows.getByRole("link")).toHaveCount(6);
  await expectSafeControls(main.locator("a:visible, button:visible"));
  await rows.getByRole("link", { name: "Chats" }).click();
  await expect(page).toHaveURL(board.url + "chats");
});

for (const legacy of [false, true])
  test(`[control:phone-more-back] Back crosses Library once, with navigation history ${legacy ? "hidden" : "available"}`, async ({
    page,
    board,
  }) => {
    if (legacy)
      await page.addInitScript(() =>
        Object.defineProperty(window, "navigation", { value: undefined }),
      );
    await board.alice.login(page, "work?kind=request");
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByLabel("Quick switcher").fill("Rules for AI");
    await page
      .getByRole("dialog")
      .getByText("Rules for AI", { exact: true })
      .click();
    await expect(page).toHaveURL(board.url + "settings?open=rules");
    await back(page).click();
    await expect(page).toHaveURL(board.url + "work?kind=request");
    await moreTab(page).click();
    await page.getByRole("link", { name: "Library" }).click();
    await page.getByRole("link", { name: "Artefacts" }).click();
    await expect(page).toHaveURL(board.url + "artefacts");
    await back(page).dblclick();
    await expect(page).toHaveURL(board.url + "more");
    await page.goBack();
    await expect(page).toHaveURL(board.url + "work?kind=request");
  });

test("[control:phone-more-draft] Back waits for the choice about a change to Rules for AI", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "more");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const row = page.getByTestId("rule-maxHopDepth");
  await row.click();
  const field = page.getByRole("textbox", {
    name: "Automatic steps",
    exact: true,
  });
  await field.fill("1");
  await page.keyboard.press("Escape");
  await expect(row).toContainText("Unsaved changes");
  await back(page).click();
  await page.getByRole("button", { name: "Continue editing" }).click();
  await expect(field).toHaveValue("1");
  await page.keyboard.press("Escape");
  await back(page).click();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(page).toHaveURL(board.url + "more");
});
