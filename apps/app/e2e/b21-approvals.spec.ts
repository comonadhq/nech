import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations as scan,
  closeContext,
  field,
  press,
  requestApproval,
  test,
  type Board,
} from "./support/harness";
import { notice, pane, paneButton, row, rows } from "./support/work";
const input = {
  action: "publish",
  reason: "Review draft",
  consequences: "Public release",
  parameters: { edition: 7 },
};
const requestFromBob = async (board: Board) =>
  field(
    await board.alice.write("approvals", {
      ...input,
      action: "archive",
      consequences: "Old files move away",
      conversationId: board.general,
      requiredApproverParticipantId: board.bob.id,
    }),
    "approvalId",
  );
const readSearch = (page: Page) =>
  Object.fromEntries(new URL(page.url()).searchParams);

test.describe("[control:b21-e2e-approvals] Approvals", () => {
  test("only the approver can decide inline and the other reader sees the live result", async ({
    board,
    page,
    browser,
  }) => {
    const approval = await requestApproval(board, input);
    await board.alice.login(page);
    const waiting = { name: "publish Waits for a decision" };
    await expect(page.getByRole("heading", waiting)).toBeVisible();
    const terms = page.getByTestId("approval-text");
    await expect(terms.locator("> div > dt")).toHaveText([
      "What happens, in the words of Alpha Bot",
      "Parameters (1)",
      "Reason",
      "Used once",
    ]);
    await expect(terms.locator("> div > dd")).toHaveText([
      "Public release",
      "edition7",
      "Review draft",
      "Alpha Bot cannot change this Approval or use it again.",
    ]);
    const parameters = terms.getByTestId("parameters");
    await expect(parameters.getByRole("term")).toHaveText("edition");
    await expect(parameters.getByRole("definition")).toHaveText("7");
    await page.getByRole("button", { name: "Technical details" }).click();
    await expect(page.getByText(approval.hash, { exact: true })).toBeVisible();
    await scan(page, "approver");
    const context = await browser.newContext(),
      reader = await context.newPage();
    try {
      await board.bob.login(reader);
      await expect(reader.getByRole("heading", waiting)).toBeVisible();
      await expect(
        reader.getByRole("button", {
          name: /^(Approve publish|Decline|Ask a question|Cancel Approval)$/,
        }),
      ).toHaveCount(0);
      await scan(reader, "reader");
      await page
        .getByLabel("Note or question for Alpha Bot")
        .fill("Ready to publish");
      await scan(page, "decision note");
      const decision = page.waitForResponse(
        "**/approvals/" + approval.id + "/decide",
      );
      await press(page.getByRole("button", { name: "Approve publish" }));
      const receipt = await decision;
      expect(receipt.status()).toBe(200);
      expect(receipt.request().postDataJSON()).toMatchObject({
        decision: "approve",
        note: "Ready to publish",
      });
      for (const p of [page, reader]) {
        await expect(
          p.getByRole("heading", { name: "publish Approved" }).first(),
        ).toBeVisible();
        await expect(p.getByRole("heading", waiting)).toHaveCount(0);
        await scan(p, "approved");
      }
    } finally {
      await closeContext(context);
    }
  });
  test("the list on Work has each approval in its group, each filter leaves its rows, and the requester can cancel", async ({
    board,
    page,
  }) => {
    await requestApproval(board, input);
    const own = await requestFromBob(board);
    await board.alice.login(page);
    await page.goto(board.url + "work?view=approvals");
    await expect(rows(page, "Needs you")).toHaveText([
      "Public release, needs you",
    ]);
    await expect(rows(page, "Waits for other people")).toHaveText([
      "Old files move away, waits for other people",
    ]);
    await expect(row(page, "Public release")).toContainText("Alpha Bot");
    await expect(row(page, "Old files move away")).toContainText("Bob Member");
    await scan(page, "approvals");
    const filter = async (label: string, option: string | RegExp) => {
      await page.getByRole("button", { name: "Filter", exact: true }).click();
      await page.getByRole("combobox", { name: label, exact: true }).click();
      await page.getByRole("option", { name: option }).click();
      await page.keyboard.press("Escape");
    };
    for (const [label, option, chip, count] of [
      ["Asked by", /^You/u, "Asked by you", 1],
      ["Decides", /^Bob Member/u, "Bob Member decides", 1],
      ["Chat", /^#general/u, "#general", 2],
      ["Answer", /^No$/u, "No", 0],
    ] as const) {
      await filter(label, option);
      await expect(page.getByTestId("work-row")).toHaveCount(count);
      await page
        .getByRole("button", { name: `Remove the filter ${chip}`, exact: true })
        .click();
      await expect(page.getByTestId("work-row")).toHaveCount(2);
    }
    await row(page, "Old files move away").getByTestId("work-row").click();
    await expect(page).toHaveURL(new RegExp(`approvalId=${own}`, "u"));
    await scan(page, "requester");
    await paneButton(page, "Cancel Approval").click();
    await scan(page, "confirm cancellation");
    await page
      .getByRole("button", { name: "Confirm cancel approval", exact: true })
      .click();
    await expect(notice(page)).toHaveText(
      "Cancelled archive. Nobody can use this Approval.",
    );
    await expect(pane(page)).toContainText("Cancelled");
    await expect(rows(page, "Decided")).toHaveText([
      "Old files move away, decided",
    ]);
  });

  test("a person decides from the list, and the next approval that waits opens", async ({
    board,
    page,
  }) => {
    await requestApproval(board, input);
    await requestApproval(board, {
      ...input,
      action: "send.invoice",
      consequences: "Acme gets the invoice.",
    });
    await board.alice.login(page);
    await page.goto(
      board.url + `work?view=approvals&show=waiting&who=${board.alice.id}`,
    );
    await expect(rows(page, "Needs you")).toHaveCount(2);
    await row(page, "Public release").getByTestId("work-row").click();
    const title = pane(page).getByRole("heading", { level: 2 });
    await expect(title).toHaveText("Public release");
    await expect(
      pane(page).getByTestId("approval-text").locator("> div").nth(1),
    ).toHaveText("Exact actionpublish");
    await press(paneButton(page, "Approve publish"));
    await expect(notice(page)).toContainText("Approved publish.");
    await expect(title).toHaveText("Acme gets the invoice.");
    await expect(rows(page, "Needs you")).toHaveCount(1);
    await page
      .getByRole("button", { name: "Remove the filter Waits for you" })
      .click();
    await expect(rows(page, "Decided")).toHaveCount(1);
    await expect(row(page, "Public release")).toContainText("Yes");
  });

  test("each old address of the approvals opens the same place on Work, also after a sign-in", async ({
    board,
    page,
  }) => {
    const { id } = await requestApproval(board, input);
    await page.goto(board.url + `approvals?approvalId=${id}`);
    await page.getByLabel("Email").fill(board.alice.email);
    await page.getByLabel("Password").fill(board.alice.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/work\?/u);
    expect(readSearch(page)).toEqual({ approvalId: id, view: "approvals" });
    await expect(paneButton(page, "Approve publish")).toBeVisible();
    for (const [old, now] of [
      ["", { view: "approvals" }],
      ["?tab=requested", { view: "approvals", from: board.alice.id }],
      [
        "?tab=awaiting&status=pending",
        {
          view: "approvals",
          answer: "pending",
          show: "waiting",
          who: board.alice.id,
        },
      ],
      [
        `?tab=all&conversationId=${board.general}`,
        { view: "approvals", in: board.general },
      ],
    ] as const) {
      await page.goto(board.url + "approvals" + old);
      await page.waitForURL(/work\?/u);
      expect(readSearch(page)).toEqual(now);
    }
  });

  test("a decision after the end changes nothing, and the open approval says so", async ({
    board,
    page,
  }) => {
    const pending = await requestApproval(board, input);
    const expiring = randomUUID();
    await board.sql`insert into public.approvals(id,workspace_id,conversation_id,requester_participant_id,required_approver_participant_id,
      action,parameters,parameters_sha256,reason,consequences,status,create_idempotency_key,create_payload_hash,created_at,expires_at)
      select ${expiring},workspace_id,conversation_id,requester_participant_id,required_approver_participant_id,
      action,parameters,parameters_sha256,reason,consequences,'pending',${randomUUID()},create_payload_hash,now()-interval '1 hour',now()+interval '14 seconds'
      from public.approvals where id=${pending.id}`;
    await board.alice.login(page);
    await page.goto(board.url + "work?approvalId=" + expiring);
    const approve = paneButton(page, "Approve publish");
    await expect(approve).toBeVisible();
    const intercepted = Promise.withResolvers<void>(),
      resume = Promise.withResolvers<void>();
    await page.route("**/approvals/*/decide", async (route) => {
      intercepted.resolve();
      await resume.promise;
      await route.continue();
    });
    const stale = page.waitForResponse("**/approvals/" + expiring + "/decide");
    await press(approve);
    await intercepted.promise;
    try {
      await expect
        .poll(
          async () =>
            field(
              await board.alice.api("approvals/get?approvalId=" + expiring),
              "status",
            ),
          { timeout: 30_000 },
        )
        .toBe("expired");
    } finally {
      resume.resolve();
    }
    expect((await stale).status()).toBe(409);
    await expect(pane(page)).toContainText(
      "This Approval changed. The card shows its current state.",
    );
    await scan(page, "stale decision");
  });

  for (const theme of ["light", "dark"] as const)
    for (const width of [390, 1440])
      test(`the list of approvals has no accessibility finding in the ${theme} theme at ${width} px`, async ({
        board,
        page,
      }) => {
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize({
          width,
          height: width === 390 ? 844 : 900,
        });
        await requestApproval(board, input);
        await requestFromBob(board);
        await board.alice.login(page);
        await page.goto(board.url + "work?view=approvals");
        await expect(page.getByTestId("work-row")).toHaveCount(2);
        await scan(page, `approvals ${theme} ${width}`);
        const shots = process.env.WORK_SHOTS;
        if (shots !== undefined)
          await page.screenshot({
            path: `${shots}/approvals-${theme}-${width}.png`,
          });
        await row(page, "Public release").getByTestId("work-row").click();
        await expect(paneButton(page, "Approve publish")).toBeVisible();
        await scan(page, `open approval ${theme} ${width}`);
        if (shots !== undefined)
          await page.screenshot({
            path: `${shots}/approval-open-${theme}-${width}.png`,
          });
      });
});
