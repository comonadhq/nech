import { expect, type Browser, type Page } from "@playwright/test";
import {
  installPageTools,
  joinChat,
  makeBrowserLink,
  openBrowserOfGuest,
} from "./support/guest";
import { closeContext, test, type Board } from "./support/harness";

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
      order by message.sequence`
  ).map(({ text }) => text);

const readFiles = async (board: Board): Promise<readonly string[]> =>
  (
    await board.sql<{ title: string }[]>`
      select title from public.artefacts
      where workspace_id = ${board.id} order by created_at`
  ).map(({ title }) => title);

async function chooseFile(tab: Page): Promise<void> {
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

    await expect(
      tab.getByTestId("webmcp-tool-badge-nech_post_message"),
    ).toBeVisible();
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
    const back = tab.getByRole("button", { name: "Back to channel feed" });
    await expect(back).toBeDisabled();
    breakLine();
    await expect(tab.getByText("No answer from the server.")).toBeVisible();
    await expect(back).toBeEnabled();
    await expect(reply).toHaveValue("The answer in the thread");
  });
});

test("[control:guest-file-once] a file with a lost answer is there one time after a second press", async ({
  board,
  browser,
}) => {
  await withGuest(board, browser, async (tab) => {
    await loseNextAnswer(tab, "/api/guest/artefacts");
    await chooseFile(tab);
    await tab.getByLabel("Title (optional)").fill("The offer");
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
    await expect(tab.getByLabel("Title (optional)")).toHaveValue("");
    await expect(problem).toHaveCount(0);
    expect(await readFiles(board)).toEqual(["The offer"]);
  });
});
