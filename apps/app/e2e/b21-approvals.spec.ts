import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import {
  assertZeroAxeViolations as scan,
  choose,
  closeContext,
  field,
  press,
  requestApproval,
  test,
} from "./support/harness";
const input = {
  action: "publish",
  reason: "Review draft",
  consequences: "Public release",
  parameters: { edition: 7 },
};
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
      "Action",
      "Parameters (1)",
      "Reason",
      "Used once",
    ]);
    await expect(terms.locator("> div > dd")).toHaveText([
      "Public release",
      "publish",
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
  test("queue filters, requester cancellation and stale decision after expiry", async ({
    board,
    page,
  }) => {
    const pending = await requestApproval(board, input);
    const own = field(
      await board.alice.write("approvals", {
        ...input,
        action: "archive",
        conversationId: board.general,
        requiredApproverParticipantId: board.bob.id,
      }),
      "approvalId",
    );
    await board.alice.login(page, "approvals");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    for (const [name, publish, archive] of [
      ["Awaiting my decision", 1, 0],
      ["Requested by me", 0, 1],
      ["All visible", 1, 1],
    ] as const) {
      await page.getByRole("tab", { name }).click();
      await expect(button("publish")).toHaveCount(publish);
      await expect(button("archive")).toHaveCount(archive);
      await scan(page, name);
    }
    for (const [label, value, count] of [
      ["Status", "Approved", 0],
      ["Status", "Waits for a decision", 1],
      ["Conversation", "Vault", 0],
      ["Conversation", "General", 1],
    ] as const) {
      await choose(page, label, value);
      await expect(button("archive")).toHaveCount(count);
      await scan(page, value);
    }
    await page.goto(board.url + "approvals?approvalId=" + own);
    const dialog = page.getByRole("dialog", { name: "Approval details" });
    await expect(
      dialog.getByRole("button", { name: "Cancel Approval" }),
    ).toBeVisible();
    await scan(page, "requester");
    await dialog.getByRole("button", { name: "Cancel Approval" }).click();
    await scan(page, "confirm cancellation");
    await button("Confirm cancel approval").click();
    await expect(dialog.getByText("Cancelled", { exact: true })).toBeVisible();
    await scan(page, "cancelled");
    const expiring = randomUUID();
    await board.sql`insert into public.approvals(id,workspace_id,conversation_id,requester_participant_id,required_approver_participant_id,
      action,parameters,parameters_sha256,reason,consequences,status,create_idempotency_key,create_payload_hash,created_at,expires_at)
      select ${expiring},workspace_id,conversation_id,requester_participant_id,required_approver_participant_id,
      action,parameters,parameters_sha256,reason,consequences,'pending',${randomUUID()},create_payload_hash,now()-interval '1 hour',now()+interval '10 seconds'
      from public.approvals where id=${pending.id}`;
    await page.goto(board.url + "approvals?approvalId=" + expiring);
    await expect(button("Approve publish")).toBeVisible();
    await scan(page, "pending detail");
    const intercepted = Promise.withResolvers<void>(),
      resume = Promise.withResolvers<void>();
    await page.route("**/approvals/*/decide", async (route) => {
      intercepted.resolve();
      await resume.promise;
      await route.continue();
    });
    const stale = page.waitForResponse("**/approvals/" + expiring + "/decide");
    await press(button("Approve publish"));
    await intercepted.promise;
    try {
      await expect
        .poll(async () =>
          field(
            await board.alice.api("approvals/get?approvalId=" + expiring),
            "status",
          ),
        )
        .toBe("expired");
    } finally {
      resume.resolve();
    }
    expect((await stale).status()).toBe(409);
    await expect(
      dialog.getByText(
        "This Approval changed. The card shows its current state.",
        {
          exact: false,
        },
      ),
    ).toBeVisible();
    await scan(page, "stale decision");
  });
});
