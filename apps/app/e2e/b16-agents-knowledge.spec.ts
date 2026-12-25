import { expect } from "@playwright/test";
import { OUTCOME_WORDS } from "../src/components/knowledge/knowledge-model";
import {
  assertZeroAxeViolations,
  choose,
  closeContext,
  field,
  isRecord,
  press,
  test,
} from "./support/harness";

test("[control:b16-agents-ui] [control:b16-knowledge-ui] edits profiles, asks in a DM, cancels and answers with five outcomes and live redaction", async ({
  board,
  page,
  browser,
}) => {
  const { alice, bob, url, vault, general, base } = board;
  await alice.login(page, "agents");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Edit participant").click();
  await expect(page.getByLabel("Handle", { exact: true })).toBeDisabled();
  await page.getByLabel("Description").fill("Knows the release process");
  await page.getByRole("combobox", { name: "Knowledge domains" }).fill("docs");
  await page
    .getByRole("combobox", { name: "Knowledge domains" })
    .press("Enter");
  await button("Save profile").click();
  await expect(page.getByText("Knows the release process")).toBeVisible();
  await page.getByRole("tab", { name: "Knowledge sources" }).click();
  await expect(page.getByRole("button", { name: /Alpha Bot/ })).toHaveCount(0);
  const domains = page.getByRole("combobox", { name: "Domains" });
  await domains.fill("docs");
  await domains.press("Enter");
  await expect(page.getByRole("button", { name: /Alpha Bot/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await assertZeroAxeViolations(page, "Knowledge sources");
  await page.getByRole("tab", { name: "People and AI" }).click();
  await button("Edit my profile").click();
  await page.getByLabel("Description").fill("Revision one");
  await alice.api("participants/profile", {
    description: "Concurrent revision",
  });
  await button("Save profile").click();
  await expect(page.getByText(/This profile changed/)).toBeVisible();
  await button("Reload profile").click();
  await expect(page.getByLabel("Description")).toHaveValue(
    "Concurrent revision",
  );
  await page.getByLabel("Description").fill("Reviewer");
  await button("Save profile").click();
  await expect(page.getByText("Reviewer", { exact: true })).toBeVisible();
  await page.getByLabel("Find a person or an AI").fill("Bob");
  await page.getByRole("button", { name: /Bob Member/ }).click();
  await assertZeroAxeViolations(page, "Agents directory");
  await button("Message").click();
  await expect(
    page.getByRole("heading", { name: "Bob Member", exact: true }),
  ).toBeVisible();
  await page.waitForURL("**/dm/*");
  const dm = page.url();
  await page.goto(url + "agents?participantId=" + bob.id);
  await button("Ask question").click();
  await page
    .getByLabel("Question", { exact: true })
    .fill("Can you review this?");
  await page.getByLabel("Purpose").fill("Release");
  await assertZeroAxeViolations(page, "Ask a question");
  await button("Send question").click();
  await expect(
    page.getByRole("heading", { name: "Can you review this?" }),
  ).toBeVisible();
  await button("Cancel").click();
  await button("Confirm cancel").click();
  await expect(page.getByText("cancelled", { exact: true })).toBeVisible();
  await page.goto(dm);
  await expect(page.getByText("Can you review this?").first()).toBeVisible();
  const privateMessage = await alice.message("Private source", vault);
  const context = await browser.newContext();
  const reader = await context.newPage();
  try {
    await bob.login(reader, "knowledge");
    await page.goto(url + "knowledge");
    await choose(page, "Role", "recipient");
    for (const outcome of [
      "answered",
      "partial",
      "unknown",
      "restricted",
      "declined",
    ] as const) {
      const question = "Review " + outcome;
      const result = await bob.write("knowledge/requests", {
        conversationId: general,
        recipientParticipantId: alice.id,
        question,
        purpose: "Release",
      });
      const id = field(result.request);
      await page.getByRole("button", { name: question + " · open" }).click();
      await reader.getByRole("button", { name: question + " · open" }).click();
      await page
        .getByLabel("Answer", { exact: true })
        .fill("The release is ready.");
      await page.getByLabel("Note", { exact: true }).fill("Private note");
      if (outcome !== "answered")
        await choose(page, "Outcome", OUTCOME_WORDS[outcome]);
      if (outcome === "answered") {
        await choose(page, "Source type", "Message");
        await page.getByLabel("Source ID").fill(privateMessage);
        await button("Add source").click();
        await assertZeroAxeViolations(page, "Knowledge answer");
      }
      const withheld = outcome !== "answered" && outcome !== "partial";
      if (withheld)
        await expect(page.getByLabel("Answer", { exact: true })).toHaveCount(0);
      const receipt = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === base + "knowledge/" + id &&
          res.request().method() === "POST",
      );
      await press(button("Send answer"));
      const response = await receipt;
      expect(response.status()).toBe(201);
      const submitted: unknown = response.request().postDataJSON();
      if (withheld) {
        if (!isRecord(submitted)) throw new Error("Expected knowledge answer");
        expect(Object.keys(submitted).sort()).toEqual([
          "action",
          "idempotencyKey",
          "outcome",
        ]);
        await expect(reader.getByText("Private note")).toHaveCount(0);
      }
      await expect(reader.getByText(outcome, { exact: true })).toBeVisible();
      if (outcome === "answered") {
        await expect(
          reader.getByText(/Source unavailable · access_lost/),
        ).toBeVisible();
        await expect(reader.locator("body")).not.toContainText(privateMessage);
        await assertZeroAxeViolations(
          reader,
          "Knowledge detail with hidden source",
        );
      }
    }
  } finally {
    await closeContext(context);
  }
});
