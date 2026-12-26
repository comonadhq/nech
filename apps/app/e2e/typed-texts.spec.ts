import { expect, type Locator, type Page } from "@playwright/test";
import { press, test, webOrigin, type Board } from "./support/harness";
import {
  choosePageAction,
  openPeople,
  peopleRowLink,
  waitForProfileForm,
} from "./support/people";
import { notice, openWork, pane, paneButton } from "./support/work";

test.use({ viewport: { width: 1440, height: 900 } });

const questionTo = (page: Page, name: string): Locator =>
  page.getByRole("textbox", { name: `Ask ${name} a question` });
const profileText = (page: Page): Locator =>
  page.getByLabel("What can others ask you about?");
const askDialog = (page: Page): Locator =>
  page.getByRole("dialog", { name: "Ask question" });

async function goThroughMenu(page: Page, name: string): Promise<void> {
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
}

async function stayAfterReload(page: Page): Promise<void> {
  const question = page.waitForEvent("dialog", { timeout: 5_000 });
  await page.evaluate(() => {
    setTimeout(() => window.location.reload(), 0);
  });
  const dialog = await question;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
}

const WAYS_OUT: Readonly<
  Record<string, (page: Page, otherRow: string) => Promise<void>>
> = {
  "a different row": (page, otherRow) => peopleRowLink(page, otherRow).click(),
  Close: async (page) => {
    await paneButton(page, "Close").click();
    await expect(pane(page)).toHaveCount(0);
  },
  "the Back button of the browser": async (page) => {
    await page.goBack();
    await expect(pane(page)).toHaveCount(0);
  },
  "a link in the menu": async (page) => {
    await goThroughMenu(page, "Work");
    await goThroughMenu(page, "People and AI");
  },
  "a reload": stayAfterReload,
};

for (const [way, leave] of Object.entries(WAYS_OUT))
  test(`[control:people-e2e-text-stays] a question, a profile text and a topic stay after ${way}`, async ({
    page,
    board,
  }) => {
    await board.alice.login(page);
    await openPeople(page, board);
    await peopleRowLink(page, "Bob Member").click();
    await questionTo(page, "Bob Member").pressSequentially("Where is the van");
    await leave(page, "Alpha Bot");
    if (way !== "a reload") await peopleRowLink(page, "Bob Member").click();
    await expect(questionTo(page, "Bob Member")).toHaveValue(
      "Where is the van",
    );

    await openPeople(page, board);
    await peopleRowLink(page, "Alice Owner, you").click();
    await choosePageAction(page, "Edit my profile");
    await waitForProfileForm(page);
    await profileText(page).fill("The rent and");
    const topics = page.getByRole("combobox", { name: "Topics" });
    await topics.fill("car insurance");
    await leave(page, "Bob Member");
    if (way !== "a reload")
      await peopleRowLink(page, "Alice Owner, you").click();
    await expect(profileText(page)).toHaveValue("The rent and");
    await expect(
      pane(page)
        .getByRole("button", { name: "Remove car insurance" })
        .or(pane(page).locator("input[value='car insurance']")),
    ).toBeVisible();
  });

test("[control:people-e2e-newer-text] the newer text always wins, and the older one comes back only when its place is free", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openPeople(page, board);
  await peopleRowLink(page, "Alice Owner, you").click();
  const edit = paneButton(page, "Edit what others can ask you");
  await edit.click();
  await waitForProfileForm(page);
  await profileText(page).fill("The older text");
  await paneButton(page, "Discard").click();
  await expect(notice(page)).toContainText("Your changes are gone.");
  await edit.click();
  await waitForProfileForm(page);
  await profileText(page).fill("The newer text");
  const bringBack = page.getByRole("button", { name: "Bring back" });
  await bringBack.click();
  await expect(notice(page)).toContainText(
    "You have a newer text here. Nech did not replace it.",
  );
  await expect(profileText(page)).toHaveValue("The newer text");
  await profileText(page).fill("");
  await bringBack.click();
  await expect(profileText(page)).toHaveValue("The older text");
});

const DIALOG_PAGES: Readonly<
  Record<
    string,
    {
      readonly open: (page: Page, board: Board) => Promise<void>;
      readonly ask: (page: Page) => Promise<void>;
      readonly leave: (page: Page) => Promise<void>;
    }
  >
> = {
  Home: {
    open: async (page, board) => {
      await page.goto(board.url);
    },
    ask: (page) =>
      page.getByRole("button", { name: "Ask", exact: true }).click(),
    leave: async (page) => {
      await page.keyboard.press("Escape");
      await expect(askDialog(page)).toHaveCount(0);
      await goThroughMenu(page, "Work");
      await goThroughMenu(page, "Home");
    },
  },
  Knowledge: {
    open: async (page, board) => {
      await page.goto(`${webOrigin}/w/${board.slug}/knowledge`);
    },
    ask: (page) => page.getByRole("button", { name: "Ask question" }).click(),
    leave: async (page) => {
      await askDialog(page)
        .getByRole("button", { name: /^(Close|Cancel)$/u })
        .click();
      await expect(askDialog(page)).toHaveCount(0);
    },
  },
  "People and AI": {
    open: async (page, board) => {
      await openPeople(page, board);
      await peopleRowLink(page, "Bob Member").click();
    },
    ask: (page) => paneButton(page, "More options").click(),
    leave: async (page) => {
      await page.goBack();
      await expect(askDialog(page)).toHaveCount(0);
      await peopleRowLink(page, "Bob Member").click();
    },
  },
};

for (const [name, { open, ask, leave }] of Object.entries(DIALOG_PAGES))
  test(`[control:ask-e2e-text-stays] the question dialog on ${name} keeps its text until the person sends or discards it`, async ({
    page,
    board,
  }) => {
    await board.alice.login(page);
    await open(page, board);
    await ask(page);
    const question = askDialog(page).getByLabel("Question", { exact: true });
    await question.fill("Which bank?");
    await askDialog(page).getByLabel("Purpose").fill("The invoice");
    await leave(page);
    await ask(page);
    await expect(question).toHaveValue("Which bank?");
    await expect(askDialog(page).getByLabel("Purpose")).toHaveValue(
      "The invoice",
    );
    await stayAfterReload(page);
    await expect(question).toHaveValue("Which bank?");

    await askDialog(page).getByRole("button", { name: "Discard" }).click();
    await expect(question).toHaveValue("");
    await question.fill("Which bank now?");
    const bringBack = askDialog(page).getByRole("button", {
      name: "Bring back",
    });
    await bringBack.click();
    await expect(askDialog(page)).toContainText(
      "You have a newer text here. Nech did not replace it.",
    );
    await expect(question).toHaveValue("Which bank now?");
    await question.fill("");
    await bringBack.click();
    await expect(question).toHaveValue("Which bank?");
  });

test("[control:ask-e2e-lost] after a lost answer the question dialog sends the same question one time only, also when it was closed", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openPeople(page, board);
  await peopleRowLink(page, "Bob Member").click();
  await paneButton(page, "More options").click();
  let isLost = true;
  await page.route(`**${board.base}knowledge`, async (route) => {
    if (route.request().method() !== "POST" || !isLost) return route.continue();
    isLost = false;
    await route.fetch();
    await route.abort();
  });
  await askDialog(page)
    .getByLabel("Question", { exact: true })
    .fill("Which bank?");
  await askDialog(page).getByLabel("Purpose").fill("The invoice");
  await askDialog(page).getByRole("button", { name: "Send question" }).click();
  await expect(askDialog(page)).toContainText("The result is unknown.");
  await page.keyboard.press("Escape");
  await expect(askDialog(page)).toHaveCount(0);
  await paneButton(page, "More options").click();
  await askDialog(page).getByRole("button", { name: "Send again" }).click();
  await expect(askDialog(page)).toHaveCount(0);
  await expect(notice(page)).toHaveText("Your question is sent.");
  const stored = await board.sql`
    select question from public.knowledge_requests where workspace_id = ${board.id}`;
  expect(stored.map((row) => row.question)).toEqual(["Which bank?"]);
});

test("[control:typed-tag-e2e] a topic of two words counts on Save with no Enter in the profile, the question dialog, a new request and a memory", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openPeople(page, board);
  await peopleRowLink(page, "Alice Owner, you").click();
  await choosePageAction(page, "Edit my profile");
  await waitForProfileForm(page);
  await profileText(page).fill("The rent");
  await page.getByRole("combobox", { name: "Topics" }).fill("car insurance");
  await paneButton(page, "Save").click();
  await expect(notice(page)).toHaveText("Your profile is saved.");

  await peopleRowLink(page, "Bob Member").click();
  await paneButton(page, "More options").click();
  await askDialog(page)
    .getByLabel("Question", { exact: true })
    .fill("Which bank?");
  await askDialog(page).getByLabel("Purpose").fill("The invoice");
  await askDialog(page)
    .getByRole("combobox", { name: "Domains" })
    .fill("c++, car insurance");
  await askDialog(page).getByRole("button", { name: "Send question" }).click();
  await expect(
    askDialog(page).getByRole("button", { name: "Remove car-insurance" }),
  ).toBeVisible();
  await expect(askDialog(page)).toContainText("Nech cannot save c++.");
  await expect(askDialog(page).getByRole("alert")).toHaveText(
    "Change the word in Domains first. Then send your question.",
  );
  await expect(page.getByRole("option", { name: /^Add/u })).toHaveCount(0);
  await askDialog(page).getByRole("combobox", { name: "Domains" }).fill("");
  await expect(askDialog(page).getByRole("alert")).toHaveCount(0);
  await expect(askDialog(page)).not.toContainText("Nech cannot save c++.");
  await askDialog(page).getByRole("button", { name: "Send question" }).click();
  await expect(askDialog(page)).toHaveCount(0);

  await page.goto(`${webOrigin}/w/${board.slug}/memory`);
  await page.getByRole("button", { name: "Create memory" }).click();
  const memory = page.getByRole("dialog", { name: "Create memory" });
  await memory.getByLabel("Title").fill("The van is insured");
  await memory.getByRole("combobox", { name: "Tags" }).fill("car insurance");
  await memory.getByRole("button", { name: "Save memory" }).click();
  await expect(memory).toHaveCount(0);

  await openWork(page, board, "?new=request");
  await pane(page).getByLabel("Task", { exact: true }).fill("Insure the van");
  await page.getByRole("radio", { name: "The first one who can" }).click();
  await page
    .getByRole("combobox", { name: "What they must know, if anything" })
    .fill("car insurance");
  await press(paneButton(page, "Send request"));
  await expect(notice(page)).toContainText("Request sent.");

  const [stored] = await board.sql`
    select (select knowledge_domains from public.participants where id = ${board.alice.id}) as profile,
           (select domains from public.knowledge_requests where workspace_id = ${board.id}) as question,
           (select tags from public.memory_records where workspace_id = ${board.id}) as memory,
           (select required_capabilities from public.requests where workspace_id = ${board.id}) as request`;
  const kept = ["car-insurance"];
  expect(stored).toEqual({
    profile: kept,
    question: kept,
    memory: kept,
    request: kept,
  });
});
