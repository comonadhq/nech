import { createHash } from "node:crypto";
import { expect } from "@playwright/test";
import {
  assertZeroAxeViolations,
  closeContext,
  requestApproval,
  test,
  webOrigin,
} from "./support/harness";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";

test.describe("[control:b23-e2e-compliance]", () => {
  test("an owner filters, pages and inspects audit events while members cannot open channel audit", async ({
    board,
    page,
    browser,
  }) => {
    await board.alice.login(page, "activity");
    for (let i = 0; i < 21; i++) {
      const response = await page.request.patch(
        webOrigin + board.base + "compliance/retention",
        {
          headers: {
            origin: webOrigin,
            [EXPECTED_PERSON_ID_HEADER]: board.alice.user,
          },
          data: { deletedMessageRetentionDays: 30 + (i % 2) },
        },
      );
      expect(response.status()).toBe(200);
    }
    await page
      .getByLabel("eventType", { exact: true })
      .fill("workspace.retention_updated");
    const rows = page.getByRole("button", {
      name: /workspace\.retention_updated/,
    });
    await expect(rows).toHaveCount(20);
    await page.getByRole("button", { name: "Load more" }).click();
    await expect(rows).toHaveCount(21);
    await rows.first().click();
    await expect(page.getByText("metadata", { exact: true })).toBeVisible();
    await assertZeroAxeViolations(page, "Activity audit detail");
    await page.goto(board.url + "channels/general?view=audit");
    await expect(
      page.getByRole("tab", { name: "Channel Audit" }),
    ).toHaveAttribute("aria-selected", "true");
    const context = await browser.newContext();
    try {
      const member = await context.newPage();
      await board.bob.login(member, "channels/general?view=audit");
      await expect(
        member.getByRole("tab", { name: "Channel Audit" }),
      ).toHaveCount(0);
    } finally {
      await closeContext(context);
    }
  });
  test("channel redaction removes content and records the event in both audit views", async ({
    board,
    page,
  }) => {
    await requestApproval(board, {
      action: "publish",
      reason: "draft",
      consequences: "public",
      parameters: {},
    });
    await board.alice.login(page);
    await page
      .getByRole("button", { name: "Redact", exact: true })
      .first()
      .click();
    await page
      .getByRole("button", { name: "Personal data", exact: true })
      .click();
    await page
      .getByTestId("danger-question")
      .getByRole("button", { name: "Remove the text" })
      .click();
    await expect(
      page.getByText("Content redacted", { exact: true }).first(),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Channel Audit" }).click();
    await expect(
      page.getByRole("button", { name: /message\.correlated_redacted/ }),
    ).toBeVisible();
    await page.goto(board.url + "activity");
    await expect(
      page.getByRole("button", { name: /message\.correlated_redacted/ }),
    ).toBeVisible();
    await assertZeroAxeViolations(page, "Correlated redaction audit");
  });
  test("retention respects plan bounds and a ready export downloads through the proxy", async ({
    board,
    page,
  }) => {
    await board.alice.login(page, "activity?tab=retention");
    const days = page.getByRole("spinbutton", {
      name: /deletedMessageRetentionDays/,
    });
    await days.fill("31");
    await page.getByRole("button", { name: "Save retention" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Retention saved." }),
    ).toBeVisible();
    await days.fill("9999");
    await page.getByRole("button", { name: "Save retention" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Invalid retention window" }),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Exports" }).click();
    await page.getByRole("button", { name: "Create export" }).click();
    const download = page.getByRole("link", { name: "Download ZIP" });
    await expect(async () => {
      await page.getByRole("button", { name: "Refresh exports" }).click();
      await expect(download).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 30000 });
    const href = await download.getAttribute("href");
    if (!href) throw Error("Missing download link");
    const res = await page.request.get(webOrigin + href);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("application/zip");
    const bytes = await res.body();
    expect(bytes.subarray(0, 2).toString()).toBe("PK");
    expect(res.headers()["x-nech-sha256"]).toBe(
      createHash("sha256").update(bytes).digest("hex"),
    );
    expect(res.headers()["cache-control"]).toContain("no-store");
    expect(res.headers()["cache-control"]).toContain("private");
    expect(res.headers()["x-content-type-options"]).toBe("nosniff");
    expect(res.headers()["content-security-policy"]).toBe("sandbox");
    expect(res.headers()["referrer-policy"]).toBe("no-referrer");
    expect(res.headers()["cross-origin-resource-policy"]).toBe("same-origin");
    expect(res.headers()["accept-ranges"]).toBe("none");
    expect((await page.request.head(webOrigin + href)).status()).toBe(405);
    await assertZeroAxeViolations(page, "Ready export");
  });
  test("[control:export-admin-page] an admin changes the retention, reads its audit event and sees who can export the Workspace", async ({
    board,
    page,
  }) => {
    await board.sql`
      update public.participants set role = 'admin' where id = ${board.alice.id}`;
    await board.alice.login(page, "activity?tab=retention");
    await page
      .getByRole("spinbutton", { name: /deletedMessageRetentionDays/ })
      .fill("31");
    await page.getByRole("button", { name: "Save retention" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Retention saved." }),
    ).toBeVisible();
    await page.goto(board.url + "activity");
    await expect(
      page.getByRole("button", { name: /workspace\.retention_updated/ }),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Deletion" }).click();
    await expect(page.getByRole("tabpanel", { name: "Deletion" })).toHaveText(
      "No deletion scheduled.Only the workspace owner can change deletion.",
    );
    await page.getByRole("tab", { name: "Exports" }).click();
    await expect(page.getByRole("tabpanel", { name: "Exports" })).toHaveText(
      "Only an owner of the Workspace can export it. An export has the private Conversations of each person.",
    );
    await assertZeroAxeViolations(page, "Exports for an admin");
  });
  test("the owner schedules deletion, observes the write lock and restores writes", async ({
    board,
    page,
  }) => {
    await board.alice.login(page, "activity?tab=deletion");
    await page.getByRole("button", { name: "Schedule deletion" }).click();
    await page.getByRole("button", { name: "Delete in 7 days" }).click();
    await expect(page.getByText(/days remaining/)).toBeVisible();
    await expect(
      board.alice.message("Blocked during deletion"),
    ).rejects.toThrow(/messages 402 .*deletion_scheduled/);
    await assertZeroAxeViolations(page, "Deletion grace");
    await page.getByRole("button", { name: "Cancel deletion" }).click();
    await expect(page.getByText("No deletion scheduled.")).toBeVisible();
    expect(await board.alice.message("Writes restored")).toMatch(
      /^[0-9a-f-]{36}$/,
    );
  });
});
