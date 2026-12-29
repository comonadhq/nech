import { expect, type Page } from "@playwright/test";
import { assertZeroAxeViolations, choose, test } from "./support/harness";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const field = (page: Page) =>
  page.getByRole("textbox", { name: "Automatic steps", exact: true });

test("keyboard Back restores the same row and switching targets never moves a zero limit", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "settings?open=rules");
  const row = page.getByTestId("rule-maxHopDepth");
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "The default is 3 automatic steps." }),
  ).toBeFocused();
  await field(page).fill("0");
  await page.keyboard.press("Escape");
  await expect(row).toBeFocused();
  await expect(row).toContainText("Unsaved changes");
  await page.getByRole("radio", { name: "Channel", exact: true }).click();
  await button(page, "Continue editing").click();
  await expect(field(page)).toHaveValue("0");
  await button(page, "Back").click();
  await expect(row).toBeFocused();
  await page.getByRole("radio", { name: "Channel", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard changes" })
    .click();
  await choose(page, "Choose a channel", "#general");
  await row.click();
  await expect(field(page)).toHaveValue("");
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);
});

test("a direct link has Back and asks before leaving a draft for another rule or page", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "governance?scope=workspace&rule=maxHopDepth");
  await field(page).fill("1");
  await button(page, "Back").click();
  await expect(page.getByTestId("rule-maxHopDepth")).toBeFocused();
  await page.getByTestId("rule-quiet").click();
  await button(page, "Continue editing").click();
  await expect(field(page)).toHaveValue("1");
  await page.getByRole("link", { name: "Plan and usage" }).click();
  await button(page, "Continue editing").click();
  await expect(field(page)).toHaveValue("1");
  await button(page, "Discard").click();
  await expect(page.getByTestId("rule-maxHopDepth")).toBeFocused();
});

test("the preview belongs to the reader and an AI keeps its name and handle", async ({
  page,
  board,
}) => {
  await board.alice.login(
    page,
    `settings?open=rules&scope=participant&participantId=${board.bot}&conversationId=${board.general}`,
  );
  await expect(
    page.getByRole("heading", { name: "Rules for Alpha Bot (@alpha-bot)" }),
  ).toBeVisible();
  await page.getByTestId("rule-effective").click();
  await expect(
    page.getByRole("heading", { name: "What applies to me in #general" }),
  ).toBeFocused();
  await expect(
    page.getByText("These are the combined rules for you in #general."),
  ).toBeVisible();
  await expect(page.locator('[data-slot="side-pane"]')).not.toContainText(
    "Alpha Bot",
  );
  await expect(button(page, "Save")).toHaveCount(0);
  await assertZeroAxeViolations(page, "reader preview");
});

test("a workspace hold explains missed notices and only confirmation writes", async ({
  page,
  board,
}) => {
  let writes = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/policies")) writes++;
  });
  await board.alice.login(page, "settings?open=rules&rule=paused");
  await page.getByRole("checkbox", { name: "Hold wake-ups" }).click();
  await button(page, "Save").click();
  const dialog = page.getByRole("alertdialog", { name: /Hold wake-ups for/ });
  await expect(dialog).toContainText(
    "People will miss email and Telegram notices during the hold.",
  );
  await assertZeroAxeViolations(page, "workspace hold");
  await button(page, "Cancel").click();
  expect(writes).toBe(0);
  await button(page, "Save").click();
  await dialog.getByRole("button", { name: "Hold wake-ups" }).click();
  await expect(page.getByText("Rule saved.")).toBeVisible();
  expect(writes).toBe(1);
  await expect(page.getByTestId("rule-paused")).toContainText(
    "You will miss email and Telegram notices during the hold.",
  );
});

test("a lost reply reads the saved version without replaying the write", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "settings?open=rules");
  const calls: string[] = [];
  await page.route(/\/policies(?:\?|$)/, async (route) => {
    const method = route.request().method();
    calls.push(method);
    if (method === "POST") {
      await route.fetch();
      await route.abort();
    } else await route.continue();
  });
  await page.getByTestId("rule-maxHopDepth").click();
  await field(page).fill("0");
  await button(page, "Save").click();
  await expect(
    page.getByText("Nech could not confirm the change."),
  ).toBeVisible();
  await expect(page.getByTestId("rule-maxHopDepth")).toHaveText(
    "An AI cannot start an automatic step here.",
  );
  expect(calls).toEqual(["POST", "GET"]);
});

test("Quick switch opens the workspace rules for every familiar search term", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await page.keyboard.press("ControlOrMeta+k");
  const result = page
    .getByRole("dialog")
    .getByText("Rules for AI", { exact: true });
  for (const term of [
    "Settings",
    "Rules for AI",
    "Governance",
    "Policy",
    "wake",
    "hop",
    "chain",
    "quiet hours",
  ]) {
    await page.getByLabel("Quick switcher").fill(term);
    await expect(result).toBeVisible();
  }
  await result.click();
  await expect(page).toHaveURL(board.url + "settings?open=rules");
  await expect(page.getByTestId("rule-maxHopDepth")).toBeInViewport();
});

test("changing the reader preview leaves the draft on the selected AI", async ({
  page,
  board,
}) => {
  await board.alice.login(
    page,
    "settings?open=rules&scope=participant&participantId=" +
      board.bot +
      "&conversationId=" +
      board.general,
  );
  await page.getByTestId("rule-maxHopDepth").click();
  await field(page).fill("0");
  await choose(page, "Preview chat", "#vault");
  await expect(page.getByTestId("rule-effective")).toContainText("#vault");
  await expect(field(page)).toHaveValue("0");
  const receipt = page.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/policies"),
  );
  await button(page, "Save").click();
  expect((await receipt).postDataJSON()).toMatchObject({
    target: { scope: "participant", participantId: board.bot },
    expectedVersion: 0,
    rules: { maxHopDepth: 0 },
  });
  await expect(page.getByText("Rule saved.")).toBeVisible();
  await field(page).fill("2");
  await expect(page.getByText("Rule saved.")).toHaveCount(0);
});

test("at 320 pixels the rules wrap and the approval editor scrolls to Save", async ({
  page,
  board,
}) => {
  await page.setViewportSize({ width: 320, height: 225 });
  await board.alice.login(page, "settings?open=rules");
  const rows = page.locator('[data-testid^="rule-"]');
  await expect(rows).toHaveCount(10);
  expect(
    await rows.evaluateAll((buttons) =>
      buttons.every(
        (row) =>
          row.getBoundingClientRect().height >= 44 &&
          row.scrollWidth <= row.clientWidth,
      ),
    ),
  ).toBe(true);
  await page.getByTestId("rule-maxApprovalTtlSeconds").click();
  await button(page, "1 hour").click();
  await expect(page.getByLabel("Approval time in seconds")).toHaveValue("3600");
  await expect(
    page.getByText(
      "An AI may lose the right to use an approval it already has.",
    ),
  ).toBeVisible();
  const pane = page.locator('[data-slot="side-pane"]');
  await button(page, "Save").scrollIntoViewIfNeeded();
  await expect(button(page, "Save")).toBeInViewport();
  expect(
    await pane.evaluate(
      (el) => el.scrollTop > 0 && el.scrollWidth <= el.clientWidth,
    ),
  ).toBe(true);
  await assertZeroAxeViolations(page, "short approval pane");
});
