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
  if (status === 200) await expect(page.getByText("Rule saved.")).toBeVisible();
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
      const tab = page.getByRole("radio", {
        name:
          name === "participant"
            ? "Person or AI"
            : name.charAt(0).toUpperCase() + name.slice(1),
        exact: true,
      });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-checked", "true");
      if (name === "channel")
        await choose(page, "Choose a channel", "#general");
      if (name === "participant")
        await choose(page, "Choose a person or AI", "Alpha Bot (@alpha-bot)");
      if (name === "request") {
        await page.getByLabel("Find a recent request").fill("Review");
        await scan(page, "request lookup");
        await choose(page, "Choose a request", "Review in #general");
        await expect(page).toHaveURL(new RegExp(field(request.request)));
      }
      await expect(page.getByTestId("rule-maxHopDepth")).toBeVisible();
      await scan(page, name);
      await page
        .getByTestId(name === "workspace" ? "rule-quiet" : "rule-maxHopDepth")
        .click();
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
        await expect(
          page.getByText("Choose different start and end times."),
        ).toBeVisible();
        await expect(start).toBeFocused();
        await scan(page, "invalid window");
        expect(writes).toEqual([]);
        await start.fill("09:00");
        await end.fill("17:30");
        await scan(page, "valid window");
        expect(await save(page)).toMatchObject({
          rules: { quietWindow: { startMinute: 540, endMinute: 1050 } },
        });
        await expect(page.getByTestId("rule-quiet")).toContainText(
          "09:00 to 17:30 UTC",
        );
      } else {
        await page.getByLabel("Automatic steps", { exact: true }).fill("2");
        await scan(page, "edit " + name);
        expect(await save(page)).toMatchObject({ target: { scope: name } });
      }
      await button(page, "Back").click();
      await expect(button(page, "Save")).toHaveCount(0);
    }
    const context = await browser.newContext();
    try {
      const member = await context.newPage();
      await board.bob.login(member, "governance");
      await member.getByTestId("rule-effective").click();
      await expect(
        member.getByRole("heading", { name: /What applies to me in/ }),
      ).toBeVisible();
      await button(member, "Back").click();
      await member.getByTestId("rule-maxHopDepth").click();
      await expect(button(member, "Save")).toHaveCount(0);
      await expect(
        member.getByLabel("Automatic steps", { exact: true }),
      ).toHaveCount(0);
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
    await page.getByTestId("rule-maxHopDepth").click();
    await page.getByLabel("Automatic steps", { exact: true }).fill("2");
    expect(await save(page)).toMatchObject({ target: { scope: "channel" } });
    await page.goto(
      board.url + "governance?scope=channel&conversationId=" + board.vault,
    );
    await expect(
      page.getByText(
        "Only a person who manages this channel can change this rule.",
      ),
    ).toBeVisible();
    await expect(button(page, "Save")).toHaveCount(0);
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
        await p.getByTestId("rule-maxHopDepth").click();
        await p
          .getByLabel("Automatic steps", { exact: true })
          .fill(p === page ? "1" : "2");
        await scan(p, "draft");
      }
      const effective = page.getByTestId("rule-maxHopDepth");
      await expect(effective).toContainText("3 automatic steps");
      await save(other);
      await expect(effective).toContainText("2 automatic steps");
      await scan(page, "live update");
      await save(page, 409);
      await expect(page.getByText(/Somebody saved version 1/)).toBeVisible();
      await expect(
        page.getByLabel("Automatic steps", { exact: true }),
      ).toHaveValue("1");
      await expect(button(page, "Keep 2 automatic steps")).toBeVisible();
      await button(page, "Use 1 automatic step").click();
      await button(page, "Apply choices").click();
      await expect(
        page.getByLabel("Automatic steps", { exact: true }),
      ).toHaveValue("1");
      await scan(page, "rebased");
      expect(await save(page)).toMatchObject({
        expectedVersion: 1,
        rules: { maxHopDepth: 1 },
      });
      await expect(effective).toContainText("1 automatic step");
      await scan(page, "effective after save");
    } finally {
      await closeContext(context);
    }
  });
});
