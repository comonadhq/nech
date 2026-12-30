import { expect, type Browser, type Dialog, type Page } from "@playwright/test";
import {
  installPageTools,
  joinChat,
  makeBrowserLink,
  openBrowserOfGuest,
} from "./support/guest";
import {
  assertZeroAxeViolations,
  closeContext,
  field,
  test,
  type Board,
} from "./support/harness";

const ALL_SCOPES = [
  "messages:read",
  "messages:send",
  "artefacts:read",
  "artefacts:write",
];

const messageField = (tab: Page) => tab.getByLabel("Post to #General");
const sendButton = (tab: Page) =>
  tab.getByRole("button", { name: "Send message" });
const uploadButton = (tab: Page) =>
  tab.getByRole("button", { name: "Upload file" });
const end = (tab: Page) => tab.getByTestId("guest-terminal-state");
const leaveQuestion = (tab: Page) =>
  tab.getByRole("alertdialog", { name: "Leave #General of Board?" });

async function withGuest(
  board: Board,
  browser: Browser,
  walk: (tab: Page) => Promise<void>,
): Promise<void> {
  const link = await makeBrowserLink(board, { scopes: ALL_SCOPES });
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await installPageTools(tab);
    await joinChat(tab, link);
    await expect(messageField(tab)).toBeVisible();
    await walk(tab);
  } finally {
    await closeContext(context);
  }
}

async function loseNextAnswer(tab: Page, path: string): Promise<void> {
  let isLost = false;
  await tab.route(`**${path}`, async (route) => {
    if (isLost || route.request().method() !== "POST") return route.fallback();
    isLost = true;
    const answer = await route.fetch();
    expect(answer.ok()).toBe(true);
    await route.abort("connectionreset");
  });
}

async function postAsAi(tab: Page, text: string): Promise<unknown> {
  const result = tab.evaluate(async (message) => {
    const tools: unknown = Reflect.get(window, "__nechWebMcpTools");
    const tool: unknown =
      tools instanceof Map ? tools.get("nech_post_message") : undefined;
    if (
      typeof tool !== "object" ||
      tool === null ||
      !("execute" in tool) ||
      typeof tool.execute !== "function"
    )
      throw new Error("Expected the page tool");
    return tool.execute({ text: message });
  }, text);
  await tab.getByTestId("webmcp-confirm-approve").click();
  return result;
}

const readTexts = async (board: Board): Promise<readonly string[]> =>
  (
    await board.sql<{ text: string }[]>`
      select block.value ->> 'text' as text
      from public.messages message
      cross join jsonb_array_elements(message.blocks) block
      join public.participants sender
        on sender.id = message.sender_participant_id
      where message.workspace_id = ${board.id}
        and sender.kind = 'external_contact'
        and block.value ->> 'type' = 'text'
      order by message.sequence`
  ).map(({ text }) => text);

const readFiles = async (board: Board): Promise<readonly string[]> =>
  (
    await board.sql<{ title: string }[]>`
      select title from public.artefacts
      where workspace_id = ${board.id} order by created_at`
  ).map(({ title }) => title);

async function tryToGoAndStay(
  tab: Page,
  way: "reload" | "back",
): Promise<void> {
  const question = tab.waitForEvent("dialog", { timeout: 5_000 });
  await tab.evaluate((chosen) => {
    setTimeout(() => {
      if (chosen === "back") window.history.back();
      else window.location.reload();
    }, 0);
  }, way);
  const dialog = await question;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
}

async function reloadWithNoQuestion(tab: Page): Promise<void> {
  const questions: string[] = [];
  const accept = async (dialog: Dialog) => {
    questions.push(dialog.type());
    await dialog.accept();
  };
  tab.on("dialog", accept);
  await tab.reload();
  tab.off("dialog", accept);
  expect(questions).toEqual([]);
}

async function chooseFile(tab: Page): Promise<void> {
  const files = tab.getByRole("button", { name: "Files", exact: true });
  if ((await files.getAttribute("aria-expanded")) === "false")
    await files.click();
  await tab
    .locator('#guest-artefact-file-input input[type="file"]')
    .evaluate((input) => {
      if (!(input instanceof HTMLInputElement))
        throw new Error("Expected the file field");
      const chosen = new DataTransfer();
      chosen.items.add(
        new File(["Table, 300"], "offer.txt", {
          type: "text/plain",
          lastModified: 1_790_000_000_000,
        }),
      );
      input.files = chosen.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
}

test("[control:guest-message-once] [control:guest-ai-once] [control:guest-text-waits] a message with a lost answer is there one time, also from the AI, and a slow page takes no text away", async ({
  board,
  browser,
}) => {
  await withGuest(board, browser, async (tab) => {
    const list = tab.getByTestId("guest-message-list");
    await loseNextAnswer(tab, "/api/guest/messages");
    await messageField(tab).fill("The price is 300");
    await sendButton(tab).click();
    const problem = tab
      .getByTestId("guest-messages-panel")
      .getByText("No answer from the server.");
    await expect(problem).toBeVisible();
    await expect(messageField(tab)).toHaveValue("The price is 300");
    await sendButton(tab).click();
    await expect(messageField(tab)).toHaveValue("");
    await expect(problem).toHaveCount(0);
    await expect(list).toContainText("The price is 300");
    expect(await readTexts(board)).toEqual(["The price is 300"]);

    await messageField(tab).fill("The price is 300");
    await sendButton(tab).click();
    await expect(messageField(tab)).toHaveValue("");
    expect(await readTexts(board)).toEqual([
      "The price is 300",
      "The price is 300",
    ]);

    await loseNextAnswer(tab, "/api/guest/messages");
    await messageField(tab).fill("The van comes on Monday");
    await sendButton(tab).click();
    await expect(problem).toBeVisible();
    await messageField(tab).fill("The van comes on Tuesday");
    await expect(problem).toHaveCount(0);
    await sendButton(tab).click();
    await expect(messageField(tab)).toHaveValue("");
    expect((await readTexts(board)).slice(2)).toEqual([
      "The van comes on Monday",
      "The van comes on Tuesday",
    ]);

    await loseNextAnswer(tab, "/api/guest/messages");
    await messageField(tab).fill("Yes");
    await sendButton(tab).click();
    await expect(problem).toBeVisible();
    await messageField(tab).fill("");
    await messageField(tab).fill("Yes");
    await expect(problem).toHaveCount(0);
    await sendButton(tab).click();
    await expect(messageField(tab)).toHaveValue("");
    expect((await readTexts(board)).slice(4)).toEqual(["Yes", "Yes"]);

    await tab.getByRole("button", { name: "Before you write" }).click();
    await expect(
      tab.getByTestId("webmcp-tool-badge-nech_post_message"),
    ).toBeVisible();
    await tab.getByRole("button", { name: "Before you write" }).click();
    await loseNextAnswer(tab, "/api/guest/messages");
    expect(await postAsAi(tab, "The van is free")).toMatchObject({
      ok: false,
      code: "NETWORK_ERROR",
    });
    expect(await postAsAi(tab, "The van is free")).toMatchObject({ ok: true });
    expect((await readTexts(board)).slice(6)).toEqual(["The van is free"]);
    expect(await postAsAi(tab, "The van is free")).toMatchObject({ ok: true });
    expect((await readTexts(board)).slice(6)).toEqual([
      "The van is free",
      "The van is free",
    ]);

    let letGo = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    await tab.route("**/api/guest/events*", (route) => route.abort());
    await tab.reload();
    await messageField(tab).fill("The first answer");
    await tab.route("**/api/guest/messages*", async (route) => {
      if (route.request().method() === "GET") await held;
      await route.fallback();
    });
    await sendButton(tab).click();
    await expect(messageField(tab)).toBeEnabled();
    await expect(messageField(tab)).toHaveValue("");
    await messageField(tab).fill("The second answer");
    letGo();
    await expect(tab.getByTestId("guest-message-list")).toContainText(
      "The first answer",
    );
    await expect(messageField(tab)).toHaveValue("The second answer");
    expect((await readTexts(board)).slice(8)).toEqual(["The first answer"]);

    let breakLine = (): void => undefined;
    const isBroken = new Promise<void>((resolve) => {
      breakLine = resolve;
    });
    await tab.route("**/api/guest/messages", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await isBroken;
      await route.abort("connectionreset");
    });
    await tab.getByRole("button", { name: "Reply in thread" }).last().click();
    const reply = tab.getByLabel("Reply in thread");
    await reply.fill("The answer in the thread");
    await sendButton(tab).click();
    const back = tab.getByRole("button", { name: "Back to all messages" });
    await expect(back).toBeDisabled();
    breakLine();
    await expect(tab.getByText("No answer from the server.")).toBeVisible();
    await expect(back).toBeEnabled();
    await expect(reply).toHaveValue("The answer in the thread");
  });
});

test("[control:guest-steady-send] Send message keeps its place while an empty chat loads again by itself", async ({
  board,
  browser,
}) => {
  await withGuest(board, browser, async (tab) => {
    const isEmpty = tab.getByTestId("guest-empty-feed");
    await expect(isEmpty).toBeVisible();
    await expect(tab.getByTestId("guest-stream-status")).toHaveText("Live");
    const asked = Promise.withResolvers<void>();
    const mayAnswer = Promise.withResolvers<void>();
    await tab.route("**/api/guest/messages*", async (route) => {
      if (route.request().method() === "GET") {
        asked.resolve();
        await mayAnswer.promise;
      }
      await route.fallback().catch(() => undefined);
    });
    await messageField(tab).fill("The price is in the file");
    const before = await sendButton(tab).boundingBox();
    await board.alice.api("artefacts", {
      conversationId: board.general,
      idempotencyKey: "steady-send",
      title: "Offer",
      filename: "offer.txt",
      content: "Twelve tables",
      encoding: "utf8",
    });
    await asked.promise;
    await expect(isEmpty).toBeVisible();
    expect(await sendButton(tab).boundingBox()).toEqual(before);
    mayAnswer.resolve();
  });
});

test("[control:guest-file-once] [control:guest-asks-before-reload] [control:guest-leave-question] a file with a lost answer is there one time, and each way out of the page asks before a text or a file goes away", async ({
  board,
  browser,
}) => {
  await withGuest(board, browser, async (tab) => {
    await loseNextAnswer(tab, "/api/guest/artefacts");
    await chooseFile(tab);
    await uploadButton(tab).click();
    const problem = tab
      .getByTestId("guest-artefacts-panel")
      .getByText("No answer from the server.");
    await expect(problem).toBeVisible();
    await tab.getByRole("button", { name: "Remove offer.txt" }).click();
    await expect(problem).toHaveCount(0);
    await chooseFile(tab);
    await expect(problem).toBeVisible();
    await uploadButton(tab).click();
    await expect(tab.getByText("No file selected")).toBeVisible();
    await expect(problem).toHaveCount(0);
    expect(await readFiles(board)).toEqual(["offer.txt"]);

    const sent = tab
      .getByTestId("guest-messages-panel")
      .getByText("No answer from the server.");
    const tick = tab.getByRole("checkbox", { name: "offer.txt" });
    await expect(tick).toBeVisible({ timeout: 40_000 });
    await tick.click();
    await messageField(tab).fill("The price is in the file");
    await loseNextAnswer(tab, "/api/guest/messages");
    await sendButton(tab).click();
    await expect(sent).toBeVisible();
    const [file] = await board.sql<{ id: string }[]>`
      select id from public.artefacts where workspace_id = ${board.id}`;
    await board.alice.api("artefacts/admin-revoke", {
      artefactId: field(file),
      reason: "The offer changed",
    });
    await expect(tick).toHaveCount(0);
    await expect(sent).toBeVisible();
    await expect(tab.getByText("goes out without it")).toHaveCount(0);
    await sendButton(tab).click();
    await expect(messageField(tab)).toHaveValue("");
    expect(await readTexts(board)).toEqual(["The price is in the file"]);

    await loseNextAnswer(tab, "/api/guest/messages");
    await messageField(tab).fill("One more price");
    await sendButton(tab).click();
    await expect(sent).toBeVisible();
    await tab.route("**/api/guest/messages", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 409,
            json: { error: { code: "CONFLICT", message: "archived" } },
          })
        : route.fallback(),
    );
    await sendButton(tab).click();
    await expect(
      tab.getByText("An earlier try can be in the chat already."),
    ).toBeVisible();
    await messageField(tab).fill("");

    await messageField(tab).pressSequentially("Can you do it for 250?");
    for (const way of ["reload", "back"] as const) {
      await tryToGoAndStay(tab, way);
      await expect(messageField(tab)).toHaveValue("Can you do it for 250?");
    }
    await messageField(tab).fill("");
    await chooseFile(tab);
    await tryToGoAndStay(tab, "reload");
    await tab.getByRole("button", { name: "Remove offer.txt" }).click();
    await reloadWithNoQuestion(tab);
    await expect(messageField(tab)).toBeVisible();

    const leave = tab.getByRole("button", { name: "Leave the chat" });
    await messageField(tab).fill("Can you do it for 250?");
    await leave.click();
    const question = leaveQuestion(tab);
    await expect(question).toContainText(
      "To come back, you need a new link from the person who sent you this one.",
    );
    await expect(question).toContainText(
      "The text in the message field goes away.",
    );
    await assertZeroAxeViolations(tab, "question before a guest leaves");
    await question.getByRole("button", { name: "Go back" }).click();
    await expect(question).toHaveCount(0);
    await expect(messageField(tab)).toHaveValue("Can you do it for 250?");

    await messageField(tab).fill("");
    await leave.click();
    await expect(question).not.toContainText("goes away");
    await question.getByRole("button", { name: "Go back" }).click();

    await messageField(tab).fill("One more thing");
    await chooseFile(tab);
    await leave.click();
    await expect(question).toContainText(
      "The text in the message field goes away. What you put into the file form goes away.",
    );
    await question.getByRole("button", { name: "Leave the chat" }).click();
    await expect(end(tab)).toHaveAttribute(
      "data-terminal-reason",
      "logged_out",
    );
    await expect(end(tab)).not.toContainText(
      "The text from your message field",
    );
    await expect(end(tab)).toBeFocused();
    await reloadWithNoQuestion(tab);
    await expect(end(tab)).toHaveAttribute("data-terminal-reason", "missing");
  });
});

test("[control:guest-end-keeps-text] a text that did not go out stays on the page when the access ends", async ({
  board,
  browser,
}) => {
  await withGuest(board, browser, async (tab) => {
    await messageField(tab).pressSequentially("The complete list of the work");
    const [dana] = await board.sql<{ id: string }[]>`
      select id from public.contacts where workspace_id = ${board.id}`;
    await board.alice.api("contacts/block", { contactId: field(dana) });
    await expect(end(tab)).toBeFocused({ timeout: 20_000 });
    const text = tab.getByLabel("The text from your message field");
    await expect(text).toHaveValue("The complete list of the work");
    await tryToGoAndStay(tab, "reload");
    await expect(text).toHaveValue("The complete list of the work");
    await assertZeroAxeViolations(tab, "end of an access with a kept text");
  });
});
