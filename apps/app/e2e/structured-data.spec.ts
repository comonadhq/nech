import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import {
  assertZeroAxeViolations,
  field,
  press,
  test,
  webOrigin,
} from "./support/harness";
import { guestAi, addAi, joinGeneral, say } from "./support/ai";
import { homeGroup } from "./support/home";
import { joinChat, makeBrowserLink } from "./support/guest";

const invoice = {
  type: "data",
  title: "Studio furniture",
  schema: "invoice.summary",
  data: {
    Supplier: "Willow & Oak",
    Total: "£1,280",
    Paid: false,
    Delivery: { Date: "12 January", Address: "Bristol studio" },
    Items: ["Oak desk", "Two chairs"],
  },
};
const card = "structured-data-card";
test("[control:structured-data-chat] read, copy, reply and edit", async ({
  page,
  board,
}) => {
  const { alice, general } = board;
  const id = field(
    await alice.write("messages", {
      conversationId: general,
      blocks: [{ type: "text", text: "The quote includes delivery." }, invoice],
    }),
  );
  await alice.login(page);
  const feed = page.getByTestId("message-feed");
  const row = feed.locator(`[data-message-id="${id}"]`);
  const data = row.getByTestId(card);
  await expect(data).toContainText("£1,280");
  const details = data.getByRole("button", { name: /Details/ });
  await details.click();
  await expect(data.getByText("Bristol studio")).toBeVisible();
  for (const [device, width, height] of [
    ["phone", 390, 844],
    ["desktop", 1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await row.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await page.mouse.move(1, 1);
      await assertZeroAxeViolations(page, device + colorScheme);
      expect(
        await page.evaluate(() =>
          Array.from(
            document.querySelectorAll(
              'html,[data-testid="structured-data-card"],[data-testid="message-feed"]',
            ),
          ).every((e) => e.scrollWidth <= e.clientWidth),
        ),
      ).toBe(true);
      if (process.env.NECH_DATA_SHOTS)
        await page.screenshot({
          path: `${process.env.NECH_DATA_SHOTS}/${device}-${colorScheme}.png`,
          animations: "disabled",
        });
    }
  }
  await alice.write("messages", {
    conversationId: general,
    blocks: [{ type: "data", data: { Next: "Confirm the delivery date" } }],
  });
  await expect(feed.getByTestId(card)).toHaveCount(2);
  await expect(
    feed.getByText("Structured data", { exact: true }),
  ).toBeVisible();
  await page.context().grantPermissions(["clipboard-write", "clipboard-read"]);
  await data.getByRole("button", { name: "Copy JSON" }).click();
  await expect(data).toContainText("Copied");
  expect(
    JSON.parse(await page.evaluate(() => navigator.clipboard.readText())),
  ).toEqual(invoice.data);
  await row.getByRole("button", { name: "Reply in thread" }).click();
  await expect(
    page.getByTestId("thread-drawer").getByTestId(card),
  ).toContainText(invoice.title);
  await page.getByRole("button", { name: "Close thread" }).click();
  await row.getByRole("button", { name: "Edit", exact: true }).click();
  await row.getByRole("textbox").fill("Delivery is free.");
  await row.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(row).toContainText("Delivery is free.");
  await row.getByRole("button", { name: "View history" }).click();
  await expect(
    page.getByTestId("revision-current").getByTestId(card),
  ).toContainText(invoice.title);
  await expect(
    page.getByTestId("revision-item").getByTestId(card),
  ).toContainText(invoice.title);
});
test("[control:structured-data-review] an AI reply waits with its data", async ({
  page,
  board,
}) => {
  const ai = await addAi(board, "Order assistant", board.alice.id);
  await joinGeneral(board, ai);
  const guest = await guestAi(board, "Dana Reed");
  await say(guest, board.general, "What will the desks cost?");
  await ai.write("messages", {
    conversationId: board.general,
    blocks: [invoice],
    mentionParticipantIds: [guest.id],
    idempotencyKey: randomUUID(),
  });
  await board.alice.login(page);
  await page.goto(`${webOrigin}/w/${board.slug}`);
  await homeGroup(page, "needs_you").getByRole("link").first().click();
  await expect(
    page.getByTestId("pending-answer").getByTestId(card),
  ).toContainText(invoice.title);
  await assertZeroAxeViolations(page, "Held invoice");
  await press(page.getByRole("button", { name: "Add a text", exact: true }));
  const pending = page.getByTestId("pending-answer");
  await pending.getByLabel("Your text").fill("Delivery is free.");
  await expect(pending).toContainText(
    "1 data card goes out unchanged with your text.",
  );
  await expect(pending).toContainText("Nech tells Dana Reed");
  await expect(pending.getByTestId(card)).toContainText("£1,280");
});
test("[control:structured-data-guest] guest reads text without interpreting links", async ({
  page,
  board,
}) => {
  await board.alice.write("messages", {
    conversationId: board.general,
    blocks: [
      {
        ...invoice,
        data: {
          Note: "<script>alert(1)</script> https://example.com",
          Code: "x".repeat(400),
        },
      },
    ],
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await joinChat(
    page,
    await makeBrowserLink(board, {
      scopes: ["messages:read", "messages:send"],
    }),
  );
  const data = page.getByTestId("guest-feed").getByTestId(card);
  await expect(data).toContainText("<script>");
  await expect(data.locator("a,script")).toHaveCount(0);
  expect(await data.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await assertZeroAxeViolations(page, "Guest invoice");
});
