import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations as scan,
  choose,
  closeContext,
  field,
  test,
} from "./support/harness";
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function save(page: Page, status = 200) {
  const receipt = page.waitForResponse(
    (r) => r.url().endsWith("/policies") && r.request().method() === "POST",
  );
  await button(page, "Save").click();
  const response = await receipt;
  expect(response.status()).toBe(status);
  if (status === 200)
    await expect(page.getByText("Policy saved.")).toBeVisible();
  await scan(page, "policy save " + status);
  return response.request().postDataJSON();
}
test.describe("[control:b21-e2e-governance] Governance", () => {
  test("admins edit four scopes and validate UTC minutes while members only preview", async ({
    board,
    page,
    browser,
  }) => {
    const request = await board.alice.write("requests", {
      conversationId: board.general,
      assigneeParticipantId: board.bot,
      title: "Review",
      body: "Check draft",
    });
    await board.alice.login(page, "governance");
    for (const name of ["workspace", "channel", "participant", "request"]) {
      const tab = page.getByRole("tab", { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      if (name === "channel") await choose(page, "Conversation", "General");
      if (name === "participant")
        await choose(page, "Participant", "@alpha-bot · Alpha Bot");
      if (name === "request") {
        await page.getByLabel("Request ID").fill(field(request.request));
        await scan(page, "request lookup");
        await button(page, "Load request").click();
      }
      await expect(button(page, "Edit policy")).toBeVisible();
      await scan(page, name);
      await button(page, "Edit policy").click();
      if (name === "workspace") {
        const start = page.getByLabel(/Quiet start/),
          end = page.getByLabel(/Quiet end/);
        await start.fill("10:00");
        await end.fill("10:00");
        const writes: string[] = [];
        page.on("request", (r) => {
          if (r.method() === "POST") writes.push(r.url());
        });
        await button(page, "Save").click();
        await expect(page.getByText("Use distinct HH:MM times.")).toBeVisible();
        await scan(page, "invalid window");
        expect(writes).toEqual([]);
        await start.fill("09:00");
        await end.fill("17:30");
        await scan(page, "valid window");
        expect(await save(page)).toMatchObject({
          rules: { quietWindow: { startMinute: 540, endMinute: 1050 } },
        });
        await expect(page.getByText("09:00 to 17:30 UTC")).toBeVisible();
      } else {
        await page.getByLabel("maxHopDepth").fill("2");
        await scan(page, "edit " + name);
        expect(await save(page)).toMatchObject({ target: { scope: name } });
      }
    }
    const context = await browser.newContext();
    try {
      const member = await context.newPage();
      await board.bob.login(member, "governance");
      await expect(
        member.getByRole("heading", { name: "Effective Policy" }),
      ).toBeVisible();
      await expect(button(member, "Edit policy")).toHaveCount(0);
      await expect(member.getByTestId("guest-limits")).toHaveCount(0);
      await scan(member, "member preview");
    } finally {
      await closeContext(context);
    }
  });
  test("[control:policy-page-journey] an admin edits a public Channel and sees who decides the Policy of a private one", async ({
    board,
    page,
  }) => {
    await board.sql`
      update public.participants set role = 'admin' where id = ${board.bob.id}`;
    await board.sql`
      insert into public.conversation_members(workspace_id, conversation_id, participant_id, role)
      values (${board.id}, ${board.vault}, ${board.bob.id}, 'member')`;
    await board.bob.login(
      page,
      "governance?scope=channel&conversationId=" + board.general,
    );
    await button(page, "Edit policy").click();
    await page.getByLabel("maxHopDepth").fill("2");
    expect(await save(page)).toMatchObject({ target: { scope: "channel" } });
    await page.goto(
      board.url + "governance?scope=channel&conversationId=" + board.vault,
    );
    await expect(
      page.getByText(
        "Only a person who manages this Channel can change this Policy.",
      ),
    ).toBeVisible();
    await expect(button(page, "Edit policy")).toHaveCount(0);
    await scan(page, "private Channel");
  });
  test("live policy refresh preserves a draft across conflict and rebase", async ({
    board,
    page,
    browser,
  }) => {
    const context = await browser.newContext();
    try {
      const other = await context.newPage();
      for (const p of [page, other]) {
        await board.alice.login(p, "governance");
        await scan(p, "workspace preview");
        await button(p, "Edit policy").click();
        await p.getByLabel("maxHopDepth").fill(p === page ? "1" : "2");
        await scan(p, "draft");
      }
      const effective = page
        .locator("dl div")
        .filter({ hasText: "maxHopDepth" })
        .locator("dd");
      await expect(effective).toHaveText("3");
      await save(other);
      await expect(effective).toHaveText("2");
      await scan(page, "live update");
      await save(page, 409);
      await expect(page.getByText(/Somebody saved version 1/)).toBeVisible();
      await expect(page.getByLabel("maxHopDepth")).toHaveValue("1");
      await expect(button(page, "Keep 2")).toBeVisible();
      await button(page, "Use 1").click();
      await button(page, "Apply choices").click();
      await expect(page.getByLabel("maxHopDepth")).toHaveValue("1");
      await scan(page, "rebased");
      expect(await save(page)).toMatchObject({
        expectedVersion: 1,
        rules: { maxHopDepth: 1 },
      });
      await expect(effective).toHaveText("1");
      await scan(page, "effective after save");
    } finally {
      await closeContext(context);
    }
  });
});
