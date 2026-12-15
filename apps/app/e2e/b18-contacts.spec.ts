import { expect } from "@playwright/test";
import {
  assertZeroAxeViolations,
  redeemInvitation,
  test,
} from "./support/harness";

test.describe("[control:b18-e2e-contacts] Contacts", () => {
  test("a channel owner invites an agent from Members and approves its request", async ({
    board,
    page,
  }) => {
    const { bob, general, sql } = board;
    await sql`update public.conversation_members set role='owner'
      where workspace_id=${board.id} and conversation_id=${general} and participant_id=${bob.id}`;
    await bob.login(page);
    await page.getByRole("tab", { name: /Members/ }).click();
    await assertZeroAxeViolations(page, "Channel members");
    await page.getByRole("button", { name: "Invite external agent" }).click();
    const invite = page.getByRole("dialog", { name: "Invite external agent" });
    await expect(invite.getByText("No live invitations.")).toBeVisible();
    await assertZeroAxeViolations(page, "Invite external agent");
    await invite.getByRole("button", { name: "Create" }).click();
    const copy = page.getByTestId("copy-once-secret-dialog");
    const url = await copy.getByTestId("copy-once-secret-value").innerText();
    await copy.getByRole("button", { name: "Done" }).click();
    await invite.getByRole("button", { name: "Close" }).click();
    const name = "Support agent";
    const contact = await redeemInvitation(url, name);
    expect(contact).toMatchObject({
      conversationId: general,
      status: "pending_approval",
    });
    await page.keyboard.press("ControlOrMeta+k");
    await page
      .getByRole("dialog")
      .getByText("Contacts", { exact: true })
      .click();
    await expect(page).toHaveURL(board.url + "contacts");
    const row = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { name }) });
    await expect(
      row.getByText("pending approval", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("tab", { name: "Connect limits" })).toHaveCount(
      0,
    );
    await row.getByRole("button", { name: "Approve" }).click();
    await expect(row.getByText("active", { exact: true })).toBeVisible();
    await assertZeroAxeViolations(page, "Channel owner Contacts");
  });

  test("an admin blocks an agent and saves limits while a member has no Contacts access", async ({
    board,
    page,
    browser,
  }) => {
    await board.alice.login(page, "contacts");
    const { url } = await board.invite(page, false);
    const name = "Billing agent";
    const contact = await redeemInvitation(url, name);
    expect(contact.status).toBe("active");
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    const row = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { name }) });
    await row.getByRole("button", { name: "Block", exact: true }).click();
    await page.getByRole("button", { name: "Confirm block" }).click();
    await expect(row.getByText("blocked", { exact: true })).toBeVisible();
    await assertZeroAxeViolations(page, "Admin Contacts");
    await page.getByRole("tab", { name: "Connect limits" }).click();
    await page.getByLabel("Maximum contacts").fill("12");
    await page.getByLabel("Maximum pending invitations").fill("18");
    await page.getByRole("button", { name: "Save limits" }).click();
    await expect(page.getByText("Connect limits saved.")).toBeVisible();
    expect(await board.alice.api("connect-limits")).toMatchObject({
      maxContacts: 12,
      maxPendingInvitations: 18,
    });
    await assertZeroAxeViolations(page, "Connect limits");

    const context = await browser.newContext();
    try {
      const member = await context.newPage();
      await board.bob.login(member);
      await assertZeroAxeViolations(member, "Member channel");
      await member.keyboard.press("ControlOrMeta+k");
      const switcher = member.getByRole("dialog");
      await expect(switcher.getByText("Agents", { exact: true })).toBeVisible();
      await expect(switcher.getByText("Contacts", { exact: true })).toHaveCount(
        0,
      );
      await assertZeroAxeViolations(member, "Member quick switcher");
      const response = await member.goto(board.url + "contacts");
      expect(response?.status()).toBe(403);
      await expect(member.getByText("403 Forbidden")).toBeVisible();
      await assertZeroAxeViolations(member, "Contacts forbidden");
    } finally {
      await context.close();
    }
  });
});
