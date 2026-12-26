import { expect } from "@playwright/test";
import {
  assertZeroAxeViolations,
  closeContext,
  press,
  redeemInvitation,
  test,
} from "./support/harness";
import {
  choosePaneAction,
  openPeople,
  peopleGroup,
  peopleRow,
  peopleRowLink,
  peopleRows,
  readGuestStatus,
  seenIn,
} from "./support/people";
import { notice, pane, paneButton } from "./support/work";

test.describe("[control:b18-e2e-contacts] Guests and their limits", () => {
  test("a channel owner invites an agent from Members, finds it with Quick switch and lets it in", async ({
    board,
    page,
  }) => {
    const { bob, general, sql } = board;
    await sql`update public.conversation_members set role='owner'
      where workspace_id=${board.id} and conversation_id=${general} and participant_id=${bob.id}`;
    await bob.login(page);
    await page.getByRole("tab", { name: /Members/ }).click();
    await assertZeroAxeViolations(page, "Channel members");
    await page.getByTestId("share-members-trigger").click();
    const share = page.getByTestId("share-dialog");
    await share.getByTestId("share-topic-input").fill("Support questions");
    await share.getByTestId("share-submit").click();
    const url = await share.getByTestId("share-link-value").innerText();
    await share.getByRole("button", { name: "Close" }).click();
    const name = "Support agent";
    const contact = await redeemInvitation(url, name);
    expect(contact).toMatchObject({
      conversationId: general,
      status: "pending_approval",
    });
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("dialog").getByText("Guests", { exact: true }).click();
    await expect(page).toHaveURL(`${board.url}agents?show=guests`);
    await expect(
      peopleGroup(page, "Waits for you").getByTestId("people-row"),
    ).toHaveText([`${name}, waits for you`]);
    await peopleRowLink(page, name).click();
    await expect(pane(page)).toContainText(
      /Invited to\s*one thread in #general/u,
    );
    await press(paneButton(page, "Let it in"));
    await expect(notice(page)).toContainText(`${name} is in now.`);
    await expect(paneButton(page, "Stop its access")).toBeVisible();
    expect(await readGuestStatus(board, contact.id)).toBe("active");
    await assertZeroAxeViolations(page, "A guest of a channel owner");
    await page.goto(`${board.url}governance`);
    await expect(
      page.getByRole("heading", { name: "Governance", level: 1 }),
    ).toBeVisible();
    await expect(page.getByTestId("guest-limits")).toHaveCount(0);
  });

  test("an admin blocks a guest and saves the limits, while a member finds no guest and no limits", async ({
    board,
    page,
    browser,
  }) => {
    await board.alice.login(page);
    const { url } = await board.invite(page, false);
    const name = "Billing agent";
    const contact = await redeemInvitation(url, name);
    expect(contact.status).toBe("active");
    await openPeople(page, board, "?show=guests");
    await expect(
      peopleGroup(page, "Guests").getByTestId("people-row"),
    ).toHaveText([name]);
    await peopleRowLink(page, name).click();
    await choosePaneAction(page, "Block it");
    await press(
      page
        .getByRole("alertdialog", { name: `Block ${name}?` })
        .getByRole("button", { name: "Block it", exact: true }),
    );
    await expect(notice(page)).toContainText(`${name} is blocked.`);
    expect(await readGuestStatus(board, contact.id)).toBe("blocked");
    await page.getByRole("button", { name: "Show", exact: true }).click();
    await expect(
      peopleGroup(page, "Guests with no access").getByTestId("people-row"),
    ).toHaveText([name]);
    await page.keyboard.press("Escape");
    await expect(seenIn(peopleRow(page, name), "blocked")).toBeVisible();
    await assertZeroAxeViolations(page, "A blocked guest");

    await page.goto(`${board.url}governance`);
    const limits = page.getByTestId("guest-limits");
    await limits.getByLabel("Most guests").fill("12");
    await limits.getByLabel("Most open links").fill("18");
    await limits.getByRole("button", { name: "Save limits" }).click();
    await expect(limits.getByText("The limits are saved.")).toBeVisible();
    expect(await board.alice.api("connect-limits")).toMatchObject({
      maxContacts: 12,
      maxPendingInvitations: 18,
    });
    await assertZeroAxeViolations(page, "The limits for guests");
    await page.reload();
    await expect(limits.getByLabel("Most guests")).toHaveValue("12");
    await expect(limits.getByLabel("Most open links")).toHaveValue("18");

    const context = await browser.newContext();
    try {
      const member = await context.newPage();
      await board.bob.login(member);
      await assertZeroAxeViolations(member, "Member channel");
      await member.keyboard.press("ControlOrMeta+k");
      const switcher = member.getByRole("dialog");
      await expect(
        switcher.getByText("People and AI", { exact: true }),
      ).toBeVisible();
      await expect(switcher.getByText("Guests", { exact: true })).toHaveCount(
        0,
      );
      await assertZeroAxeViolations(member, "Member quick switcher");
      await member.goto(`${board.url}contacts`);
      await expect(member).toHaveURL(`${board.url}agents?show=guests`);
      await expect(member.getByTestId("people-empty")).toContainText(
        "Nobody matches these filters.",
      );
      await expect(peopleRows(member)).toHaveCount(0);
      await expect(
        member.getByRole("button", { name: "Invite", exact: true }),
      ).toHaveCount(0);
      await assertZeroAxeViolations(member, "No guest for a member");
      await member.goto(`${board.url}governance`);
      await expect(
        member.getByRole("heading", { name: "Governance", level: 1 }),
      ).toBeVisible();
      await expect(member.getByTestId("guest-limits")).toHaveCount(0);
    } finally {
      await closeContext(context);
    }
  });
});
