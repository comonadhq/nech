import { expect } from "@playwright/test";
import { test, assertZeroAxeViolations } from "./support/harness";
import { addChannel, openChats } from "./support/chats";

for (const theme of ["light", "dark"] as const)
  for (const width of [1440, 390]) {
    test(`[control:group-chat] channel groups in ${theme} at ${width}`, async ({
      board,
      page,
    }) => {
      const phone = width === 390;
      await page.setViewportSize({ width, height: phone ? 844 : 900 });
      await page.emulateMedia({ colorScheme: theme });
      const orders = await addChannel(board, "orders");
      const invoices = await addChannel(board, "invoices");
      const payments = await addChannel(board, "payments");
      await board.sql`update public.channels set group_path=case when conversation_id=${orders} then 'clients/willow-oak' else 'ops/billing' end where conversation_id in (${orders},${invoices},${payments})`;
      await board.bob.message("The oak tables arrive on Monday.", orders);
      await board.bob.message("The invoice for the tables is ready.", invoices);
      await board.bob.message("The deposit arrived today.", payments);
      await board.bob.message("Can we deliver the tables on Monday morning?");
      await board.alice.message("Yes. The team will be there from nine.");
      await board.alice.login(page);
      if (phone) await openChats(page, board);
      const group = page.getByRole("button", { name: /ops \/ billing/ });
      await expect(group).toBeVisible();
      expect((await group.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await group.click();
      await expect(group).toContainText("2 unread");
      await expect(page.getByRole("link", { name: /invoices/ })).toBeHidden();
      await group.click();
      await expect(page.getByRole("link", { name: /invoices/ })).toBeVisible();
      const check = async (name: string) => {
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        await assertZeroAxeViolations(page, name);
      };
      await check("Grouped channels");
      const dir = process.env.NECH_GROUP_SCREENSHOTS;
      if (dir)
        await page.screenshot({
          path: `${dir}/${phone ? "phone" : "desktop"}-${theme}.png`,
          animations: "disabled",
        });
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByLabel("Quick switcher").fill("ops/billing");
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByText(/#invoices.*ops\/billing/)).toBeVisible();
      await expect(dialog.getByText(/#orders/)).toHaveCount(0);
      await dialog.getByRole("button", { name: "Close" }).click();
      await expect(dialog).toBeHidden();
      if (phone) {
        await page.getByRole("button", { name: "New chat" }).click();
        await page.getByRole("menuitem", { name: "Create channel" }).click();
      } else await page.getByRole("button", { name: "Create channel" }).click();
      await dialog.getByLabel("Channel name").fill("Quotes");
      const field = dialog.getByLabel("Group (optional)");
      await field.fill("ops//billing");
      const create = dialog.getByRole("button", { name: "Create channel" });
      await expect(create).toBeDisabled();
      await field.fill("clients/willow-oak");
      await check("Create channel");
      await create.click();
      await expect(page).toHaveURL(/\/channels\/quotes$/);
      await page
        .locator("main")
        .getByRole("button", { name: "More", exact: true })
        .click();
      await page.getByRole("menuitem", { name: "Channel settings" }).click();
      await expect(field).toHaveValue("clients/willow-oak");
      await field.clear();
      await check("Edit channel");
      await dialog.getByRole("button", { name: "Save changes" }).click();
      await expect(dialog).toBeHidden();
      expect(
        await board.sql`select group_path from public.channels where workspace_id=${board.id} and slug='quotes'`,
      ).toMatchObject([{ group_path: null }]);
    });
  }
