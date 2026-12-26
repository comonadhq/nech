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
import {
  choosePageAction,
  choosePaneAction,
  waitForProfileForm,
  openPeople,
  peopleRowLink,
  peopleRows,
  searchPeople,
} from "./support/people";
import { notice, pane, paneButton } from "./support/work";

test("[control:b16-agents-ui] [control:b16-knowledge-ui] edits profiles, asks in a DM, cancels and answers with five outcomes and live redaction", async ({
  board,
  page,
  browser,
}) => {
  const { alice, bob, bot, url, vault, general, base } = board;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await alice.login(page, `agents?participantId=${bot}`);
  await choosePaneAction(page, "Edit details");
  await waitForProfileForm(page);
  await page
    .getByLabel("What can others ask Alpha Bot about?")
    .fill("Knows the release process");
  await expect(page.getByLabel("Your name after the @")).toHaveCount(0);
  const topics = page.getByRole("combobox", { name: "Topics", exact: true });
  await topics.fill("docs");
  await topics.press("Enter");
  await assertZeroAxeViolations(page, "the details of an AI");
  await paneButton(page, "Save").click();
  await expect(notice(page)).toHaveText("The profile of Alpha Bot is saved.");
  await expect(pane(page)).toContainText("Knows the release process");
  await searchPeople(page).fill("docs");
  await expect(peopleRows(page)).toHaveText(["Alpha Bot"]);
  await assertZeroAxeViolations(page, "who knows about docs");
  await searchPeople(page).fill("");

  await choosePageAction(page, "Edit my profile");
  await waitForProfileForm(page);
  const ownText = page.getByLabel("What can others ask you about?");
  await ownText.fill("Revision one");
  await alice.api("participants/profile", {
    description: "Concurrent revision",
  });
  await paneButton(page, "Save").click();
  await expect(pane(page)).toContainText(
    "Somebody changed this profile. Your text is still here.",
  );
  await expect(ownText).toHaveValue("Revision one");
  await paneButton(page, "Load the new one").click();
  await expect(pane(page)).toContainText(
    "Saved a moment ago: Concurrent revision",
  );
  await expect(ownText).toHaveValue("Revision one");
  await paneButton(page, "Take this").click();
  await expect(ownText).toHaveValue("Concurrent revision");
  await ownText.fill("Reviewer");
  await paneButton(page, "Save").click();
  await expect(notice(page)).toHaveText("Your profile is saved.");
  await expect(pane(page).getByText("Reviewer", { exact: true })).toBeVisible();

  await searchPeople(page).fill("Bob");
  await peopleRowLink(page, "Bob Member").click();
  await expect(
    page.getByRole("textbox", { name: "Ask Bob Member a question" }),
  ).toBeVisible();
  await assertZeroAxeViolations(page, "the pane of a person");
  await paneButton(page, "Open in chat").click();
  await page.waitForURL("**/dm/*");
  await expect(
    page.getByRole("heading", { name: "Bob Member", exact: true }),
  ).toBeVisible();
  const dm = page.url();
  await openPeople(page, board, `?participantId=${bob.id}`);
  await paneButton(page, "More options").click();
  const form = page.getByRole("dialog", { name: "Ask question" });
  await form
    .getByLabel("Question", { exact: true })
    .fill("Can you review this?");
  await form.getByLabel("Purpose").fill("Release");
  await assertZeroAxeViolations(page, "Ask a question");
  await form.getByRole("button", { name: "Send question" }).click();
  await expect(form).toHaveCount(0);
  await expect(notice(page)).toHaveText("Your question is sent.");
  await button("Open").click();
  await page.waitForURL(/\/knowledge\?knowledgeRequestId=/u);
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
