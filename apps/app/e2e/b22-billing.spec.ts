import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations as scan,
  closeContext,
  postStripeEvent,
  seedBilling,
  seedUsage,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";

function subscription(board: Board) {
  const suffix = board.id.replaceAll("-", "");
  return {
    customerId: "cus_" + suffix,
    subscriptionId: "sub_" + suffix,
    subscriptionCreatedSec: Math.floor(Date.now() / 1000) - 100,
  };
}
async function refused(board: Board) {
  await expect(board.alice.message("Refused message")).rejects.toThrow(
    /messages 402 .*QUOTA_EXCEEDED/,
  );
}
async function composer(page: Page, message: string) {
  const input = page.getByLabel("Message #general");
  await input.fill("Blocked message");
  await input.press("Control+Enter");
  await expect(
    page.getByRole("alert").filter({ hasText: message }),
  ).toBeVisible();
  await scan(page, message);
}
async function beta(page: Page) {
  await expect(page.getByText("Beta", { exact: true })).toBeVisible();
  await expect(page.getByText("Free during beta", { exact: true })).toHaveCount(
    4,
  );
  await expect(
    page.getByRole("button", { name: /Choose plan|Manage payment/ }),
  ).toHaveCount(0);
  await expect(page.locator("dd")).toHaveText([
    "0 / 25",
    "0 / 50",
    "0 GB / 1 GB",
    "0 / 10,000",
    "1 / 10",
    "0 / 250,000",
  ]);
}
test("[control:b22-e2e-billing-beta] owner and member compare beta usage and plans", async ({
  board,
  page,
  browser,
}) => {
  await board.alice.login(page);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("dialog").getByText("Billing", { exact: true }).click();
  await expect(page).toHaveURL(board.url + "billing");
  await beta(page);
  await scan(page, "Owner billing");
  await page.getByRole("tab", { name: "Year" }).click();
  await expect(page.getByRole("tab", { name: "Year" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await beta(page);
  await scan(page, "Annual plans");
  const context = await browser.newContext();
  const member = await context.newPage();
  try {
    await board.bob.login(member, "billing");
    await beta(member);
    await scan(member, "Member billing");
  } finally {
    await closeContext(context);
  }
});
test("[control:b22-e2e-billing-lock] cancellation preserves history, revocation and portal access", async ({
  board,
  page,
}) => {
  const sub = subscription(board);
  await seedBilling(board, { ...sub, plan: "team", status: "active" });
  await board.alice.message("History before cancellation");
  await board.alice.login(page);
  const invite = await board.invite(page, false);
  await page.goto(board.url + "billing");
  await expect(page.getByText("Subscription active")).toBeVisible();
  const event = {
    id: "evt_" + crypto.randomUUID().replaceAll("-", ""),
    object: "event",
    created: sub.subscriptionCreatedSec + 50,
    livemode: false,
    type: "customer.subscription.deleted",
    data: {
      object: {
        id: sub.subscriptionId,
        created: sub.subscriptionCreatedSec,
        customer: sub.customerId,
        status: "active",
        metadata: { nech_workspace_id: board.id },
        items: {
          data: [{ price: { id: "price_offlineteammonth" }, quantity: 1 }],
        },
      },
    },
  };
  expect(await postStripeEvent(event)).toEqual({
    status: 200,
    outcome: "applied",
  });
  await page.reload();
  await expect(page.getByText(/^Read-only/)).toBeVisible();
  await expect(page.getByText("Team", { exact: true })).toHaveCount(2);
  await scan(page, "Canceled subscription");
  await refused(board);
  await page.goto(board.url + "channels/general");
  await expect(
    page.getByText("History before cancellation", { exact: true }),
  ).toBeVisible();
  await composer(page, "workspace is read-only until billing is restored");
  const revoke = await page.request.delete(
    webOrigin + board.base + "invitations?invitationId=" + invite.invitation.id,
    {
      headers: {
        origin: webOrigin,
        [EXPECTED_PERSON_ID_HEADER]: board.alice.user,
      },
    },
  );
  expect(revoke.status()).toBe(200);
  await page.goto(board.url + "billing");
  await page.getByRole("button", { name: "Manage payment" }).click();
  await expect(page).toHaveURL(board.url + "billing?portal=offline");
  await scan(page, "Payment portal return");
  expect(await postStripeEvent(event)).toEqual({
    status: 200,
    outcome: "duplicate",
  });
  expect(
    await postStripeEvent({
      ...event,
      id: event.id + "old",
      created: event.created - 1,
      type: "customer.subscription.updated",
    }),
  ).toEqual({ status: 200, outcome: "stale" });
  await page.reload();
  await expect(page.getByText(/^Read-only/)).toBeVisible();
});
test("[control:b22-e2e-billing-quota] the last message fills the monthly quota", async ({
  board,
  page,
}) => {
  await seedUsage(board, { monthly_messages: 9999 });
  await board.alice.message("Last allowed message");
  await refused(board);
  await board.alice.login(page);
  await composer(page, "monthly messages quota exceeded (10001 of 10000)");
  await page.goto(board.url + "billing");
  await expect(
    page.getByText("10,000 / 10,000", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Limit reached")).toBeVisible();
  await scan(page, "Monthly quota");
});
test("[control:b22-e2e-billing-trial-expired] expired trial refuses writes", async ({
  board,
  page,
}) => {
  await seedBilling(board, {
    ...subscription(board),
    plan: "personal",
    status: "trialing",
  });
  await board.alice.login(page, "billing");
  await expect(page.getByText(/^Read-only/)).toBeVisible();
  await refused(board);
  await scan(page, "Expired trial");
});
