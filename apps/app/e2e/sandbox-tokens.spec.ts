import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { test, assertZeroAxeViolations, webOrigin } from "./support/harness";

for (const theme of ["light", "dark"] as const)
  for (const width of [1440, 390]) {
    test(`[control:sandbox-dialog] grant and revoke in ${theme} at ${width}`, async ({
      board,
      page,
    }) => {
      const id = randomUUID(),
        connection = randomUUID();
      await board.sql`insert into public.participants (workspace_id,id,kind,role,display_name,owner_participant_id) values (${board.id},${id},'agent','member','Invoice assistant',${board.alice.id})`;
      await board.sql`insert into public.connections (workspace_id,id,participant_id,transport,provider) values (${board.id},${connection},${id},'mcp','codex')`;
      await board.sql`insert into public.conversation_members (workspace_id,conversation_id,participant_id,role) values(${board.id},${board.general},${id},'member')`;
      await board.sql`insert into private.credentials (workspace_id,connection_id,participant_id,principal_kind,token_prefix,token_hash,scopes) values (${board.id},${connection},${id},'machine','nech_pat_',${randomUUID().replaceAll("-", "").repeat(2)},array['messages:read','messages:send','requests:read','requests:write','artefacts:read','artefacts:write'])`;
      await board.sql`update public.channels set group_path='ops/billing' where conversation_id=${board.general}`;
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.emulateMedia({ colorScheme: theme });
      await board.alice.login(page);
      await page.goto(webOrigin + "/w/" + board.slug + "/connections");
      await page.getByRole("button", { name: /^Invoice assistant/ }).click();
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      await button("Sandbox tokens").click();
      await button("Create sandbox token").click();
      await page.getByLabel("Label (optional)").fill("Friday invoices");
      await button("ops/billing").click();
      await expect(
        page.getByRole("checkbox", { name: /#General.*ops\/billing/ }),
      ).toBeChecked();
      await expect(button("Create sandbox token")).toBeEnabled();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      expect(
        await page
          .getByRole("dialog")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await assertZeroAxeViolations(page, "Create sandbox token");
      const dir = process.env.NECH_SANDBOX_SCREENSHOTS;
      if (dir)
        await page.screenshot({
          path: `${dir}/${width === 390 ? "phone" : "desktop"}-${theme}.png`,
          animations: "disabled",
        });
      await button("Create sandbox token").click();
      await expect(button("Copy .env snippet")).toBeVisible();
      await button("Done").click();
      await button("Sandbox tokens").click();
      await expect(
        page.getByText("Friday invoices", { exact: true }),
      ).toBeVisible();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Revoke", exact: true })
        .click();
      await expect(page.getByText("No active sandbox tokens.")).toBeVisible();
    });
  }

test("[control:sandbox-agent-group] group selection includes a private channel only the owned AI joined", async ({
  board,
  page,
}) => {
  const connection = randomUUID();
  await board.sql`update public.participants set owner_participant_id=${board.bob.id} where workspace_id=${board.id} and id=${board.bot}`;
  await board.sql`insert into public.connections (workspace_id,id,participant_id,transport,provider) values (${board.id},${connection},${board.bot},'mcp','codex')`;
  await board.sql`insert into private.credentials (workspace_id,connection_id,participant_id,principal_kind,token_prefix,token_hash,scopes) values (${board.id},${connection},${board.bot},'machine','nech_pat_',${randomUUID().replaceAll("-", "").repeat(2)},array['messages:read'])`;
  await board.sql`insert into public.conversation_members (workspace_id,conversation_id,participant_id,role) values(${board.id},${board.vault},${board.bot},'member')`;
  await board.sql`update public.channels set group_path='ops/billing' where workspace_id=${board.id} and conversation_id=${board.vault}`;
  await board.bob.login(page);
  await page.goto(board.url + "connections");
  await page.getByRole("button", { name: /^Alpha Bot/ }).click();
  await page
    .getByRole("button", { name: "Sandbox tokens", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Create sandbox token" }).click();
  await expect(dialog.getByRole("checkbox", { name: /#Vault/ })).toBeVisible();
  await dialog.getByRole("button", { name: "ops/billing" }).click();
  await expect(dialog.getByRole("checkbox", { name: /#Vault/ })).toBeChecked();
  await expect(
    dialog.getByRole("checkbox", { name: /#General/ }),
  ).not.toBeChecked();
});

test("[control:sandbox-service] an admin can share only the service permissions and copy the two environment values", async ({
  board,
  page,
}) => {
  const participant = randomUUID(),
    connection = randomUUID();
  await board.sql`insert into public.participants (workspace_id,id,kind,role,display_name) values (${board.id},${participant},'service','member','Invoice service')`;
  await board.sql`insert into public.connections (workspace_id,id,participant_id,transport,provider) values (${board.id},${connection},${participant},'rest','invoices')`;
  await board.sql`insert into public.conversation_members (workspace_id,conversation_id,participant_id,role) values(${board.id},${board.general},${participant},'member')`;
  await board.sql`insert into private.credentials (workspace_id,connection_id,participant_id,principal_kind,token_prefix,token_hash,scopes) values (${board.id},${connection},${participant},'machine','nech_pat_',${randomUUID().replaceAll("-", "").repeat(2)},array['messages:read'])`;
  await page.addInitScript(() => {
    let snippet = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async writeText(text: string) {
          snippet = text;
        },
        async readText() {
          return snippet;
        },
      },
    });
  });
  await board.alice.login(page);
  await page.goto(webOrigin + "/w/" + board.slug + "/connections");
  await page.getByRole("button", { name: /^Invoice service/ }).click();
  await page
    .getByRole("button", { name: "Sandbox tokens", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  const create = dialog.getByRole("button", { name: "Create sandbox token" });
  await create.click();
  await expect(dialog.getByText("Send messages", { exact: true })).toHaveCount(
    0,
  );
  await dialog.getByText("#General", { exact: true }).click();
  await create.click();
  await dialog.getByRole("button", { name: "Copy .env snippet" }).click();
  await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(
    await page.evaluate(async () =>
      /^NECH_URL=https?:\/\/[^\s]+\nNECH_TOKEN=nech_sbx_[\w-]{43}\n$/.test(
        await navigator.clipboard.readText(),
      ),
    ),
  ).toBe(true);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
  expect((await page.content()).includes("nech_sbx_")).toBe(false);
});
