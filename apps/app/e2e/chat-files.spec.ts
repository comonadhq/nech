import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { assertZeroAxeViolations, test } from "./support/harness";

const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const composerOf = (page: Page) =>
  page.getByRole("textbox", { name: "Message #general" });
const tilesOf = (page: Page) => page.getByTestId("file-tile");
const sendOf = (page: Page) =>
  page.getByRole("button", { name: "Send message" });
const unsentOf = (page: Page) => page.getByTestId("unsent-message");
const heightOf = async (page: Page) =>
  (await page.getByTestId("composer-area").boundingBox())?.height ?? NaN;

interface SentFile {
  readonly name: string;
  readonly type: string;
  readonly text?: string;
  readonly bytes?: number;
}

async function give(
  page: Page,
  how: "drag" | "drop" | "paste",
  files: readonly SentFile[],
): Promise<void> {
  const data = await page.evaluateHandle(
    ({ items, pixel }) => {
      const transfer = new DataTransfer();
      for (const { name, type, text, bytes } of items) {
        const content =
          bytes !== undefined
            ? new Uint8Array(bytes)
            : (text ??
              Uint8Array.from(atob(pixel), (letter) => letter.charCodeAt(0)));
        transfer.items.add(new File([content], name, { type }));
      }
      return transfer;
    },
    { items: files, pixel: PIXEL },
  );
  if (how === "paste") {
    await composerOf(page).evaluate((field, clipboardData) => {
      field.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, data);
    return;
  }
  const area = page.getByTestId("composer-area");
  await area.dispatchEvent("dragenter", { dataTransfer: data });
  await area.dispatchEvent("dragover", { dataTransfer: data });
  if (how === "drop") await area.dispatchEvent("drop", { dataTransfer: data });
}

test("[control:chat-files-e2e-send] dropped, pasted and chosen files go out with one message, and a file above the limit does not", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await give(page, "drag", [{ name: "window.png", type: "image/png" }]);
  await expect(page.getByText("Drop your files into #general")).toBeVisible();
  await expect(
    page.getByText("1 person and 1 AI see them after you press Send"),
  ).toBeVisible();
  await give(page, "drop", [
    { name: "window.png", type: "image/png" },
    { name: "workshop.mov", type: "video/quicktime", bytes: 5_000_000 },
  ]);
  await expect(page.getByText("Drop your files into #general")).toBeHidden();
  await give(page, "paste", [{ name: "image.png", type: "image/png" }]);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this device" }).click();
  await (
    await chooser
  ).setFiles({
    name: "prices.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Chair,120"),
  });
  await expect(tilesOf(page)).toHaveCount(4);
  await expect(tilesOf(page).nth(1)).toHaveText(
    "workshop.mov5 MB. The limit is 4 MB",
  );
  await expect(tilesOf(page).nth(2)).toContainText("Pasted picture 20");
  await expect(page.getByTestId("composer-area")).toContainText(
    "1 person and 1 AI in #general get 3 files",
  );
  await assertZeroAxeViolations(page, "files in the field");
  await sendOf(page).click();
  await expect(page.getByTestId("composer-area")).toContainText(
    "Write a few words about the file first. A message needs some text.",
  );
  await expect(composerOf(page)).toBeFocused();
  await composerOf(page).fill("The window of today, and the prices");
  await sendOf(page).click();
  await expect(composerOf(page)).toHaveValue("");
  const stays = page.getByTestId("composer-area").getByTestId("file-tile");
  await expect(stays).toHaveText("workshop.mov5 MB. The limit is 4 MB");
  await expect(composerOf(page)).toBeFocused();

  const message = page
    .getByTestId("message-item")
    .filter({ hasText: "The window of today, and the prices" });
  await expect(message.getByTestId("artefact-card")).toHaveCount(3, {
    timeout: 30_000,
  });
  await expect(unsentOf(page)).toHaveCount(0);
  const files = await board.sql<{ filename: string }[]>`
    select version.filename from public.artefact_versions version
    where version.workspace_id = ${board.id} order by version.filename`;
  expect(files.map(({ filename }) => filename)).toEqual([
    expect.stringMatching(/^Pasted picture .+\.png$/),
    "prices.csv",
    "window.png",
  ]);
});

test("[control:chat-files-e2e-phone] the empty field has one line, and a phone opens the camera with one press", async ({
  board,
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await board.bob.login(page);
  await composerOf(page).tap();
  expect(await heightOf(page)).toBeLessThanOrEqual(64);
  const photo = page.getByRole("button", { name: "Take a photo" });
  const box = await photo.boundingBox();
  expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(
    40,
  );
  const chooser = page.waitForEvent("filechooser");
  await photo.tap();
  const camera = await chooser;
  const input = camera.element();
  expect(await input.getAttribute("capture")).toBe("environment");
  expect(await input.getAttribute("accept")).toBe("image/*");
  await camera.setFiles({
    name: "IMG_1.png",
    mimeType: "image/png",
    buffer: Buffer.from(PIXEL, "base64"),
  });
  await expect(tilesOf(page)).toHaveText("IMG_1.png70 bytes");
  await page.getByRole("button", { name: "Remove IMG_1.png" }).tap();
  await expect(tilesOf(page)).toHaveCount(0);
  await expect.poll(() => heightOf(page)).toBeLessThanOrEqual(64);
  await context.close();
});

test("[control:chat-files-e2e-refused] a refused file keeps the text and the other files, and the message can go without it", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await page.route("**/api/workspaces/*/artefacts", async (route) => {
    const isBad =
      route.request().method() === "POST" &&
      route.request().postDataBuffer()?.includes("old.csv") === true;
    if (!isBad) return route.continue();
    await route.fulfill({
      status: 422,
      json: { error: { code: "INVALID_INPUT", message: "machine words" } },
    });
  });
  await give(page, "drop", [
    { name: "offer.csv", type: "text/csv", text: "Table,300" },
    { name: "old.csv", type: "text/csv", text: "Table,100" },
  ]);
  await composerOf(page).fill("The offer");
  await sendOf(page).click();
  const unsent = unsentOf(page);
  await expect(unsent).toHaveAttribute("data-status", "failed", {
    timeout: 30_000,
  });
  await expect(unsent).toContainText("The offer");
  await expect(unsent).toContainText("Nech did not take this file");
  await expect(unsent).not.toContainText("machine words");
  await assertZeroAxeViolations(page, "a refused file");
  await unsent.getByRole("button", { name: "Send without old.csv" }).click();
  const message = page
    .getByTestId("message-item")
    .filter({ hasText: "The offer" });
  await expect(message.getByTestId("artefact-card")).toHaveCount(1, {
    timeout: 30_000,
  });
});

test("[control:chat-files-e2e-leave] files and text wait while the person looks at a different page, and the browser asks before they are lost", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await give(page, "drop", [
    { name: "offer.csv", type: "text/csv", text: "Table,300" },
  ]);
  await composerOf(page).fill("Half a thought");
  await page.getByRole("tab", { name: "Tasks" }).click();
  await expect(composerOf(page)).toBeHidden();
  await page.getByRole("tab", { name: "Threads" }).click();
  await expect(tilesOf(page)).toHaveCount(1);
  await expect(composerOf(page)).toHaveValue("Half a thought");
  const question = page.waitForEvent("dialog");
  const loading = page.reload({ waitUntil: "commit" }).catch(() => undefined);
  const dialog = await question;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.accept();
  await loading;
});

test("[control:chat-files-e2e-receiver] a message and a reply with files arrive where the person pressed Send, also when a different chat is open then", async ({
  board,
  page,
}) => {
  const root = await board.alice.message("Who has the invoice?");
  const other = randomUUID();
  await board.sql`insert into public.conversations(id, workspace_id, kind) values (${other}, ${board.id}, 'public_channel')`;
  await board.sql`insert into public.channels(conversation_id, workspace_id, slug, name) values (${other}, ${board.id}, 'money', 'Money')`;
  await board.sql`insert into public.conversation_members(workspace_id, conversation_id, participant_id, role) values (${board.id}, ${other}, ${board.bob.id}, 'member')`;
  await board.bob.login(page);
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/workspaces/*/artefacts", async (route) => {
    if (route.request().method() === "POST") await gate.promise;
    await route.continue();
  });

  await give(page, "drop", [
    { name: "chat.csv", type: "text/csv", text: "Chair,120" },
  ]);
  await composerOf(page).fill("For the chat");
  await sendOf(page).click();
  const card = page
    .getByTestId("message-item")
    .filter({ hasText: "Who has the invoice?" });
  await card.hover();
  await card.getByRole("button", { name: "Reply in thread" }).click();
  const drawer = page.getByTestId("thread-drawer");
  const chooser = page.waitForEvent("filechooser");
  await drawer.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this device" }).click();
  await (
    await chooser
  ).setFiles({
    name: "reply.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Table,300"),
  });
  await expect(drawer.getByTestId("file-tile")).toHaveCount(1);
  await drawer
    .getByRole("textbox", { name: "Reply in thread" })
    .fill("For the thread");
  await drawer.getByRole("button", { name: "Send reply" }).click();
  await expect(drawer.getByTestId("unsent-message")).toBeVisible();

  await page.getByRole("link", { name: "money" }).click();
  await expect(
    page.getByRole("textbox", { name: "Message #money" }),
  ).toBeVisible();
  gate.resolve();
  const arrived = () => board.sql<
    { text: string; conversation: string; root: string | null; files: number }[]
  >`
    select message.blocks -> 0 ->> 'text' as text, message.conversation_id as conversation,
      message.thread_root_message_id as root, jsonb_array_length(message.blocks) - 1 as files
    from public.messages message
    where message.workspace_id = ${board.id} and message.sender_participant_id = ${board.bob.id}
    order by text`;
  await expect
    .poll(async () => [...(await arrived())], { timeout: 30_000 })
    .toEqual([
      {
        text: "For the chat",
        conversation: board.general,
        root: null,
        files: 1,
      },
      { text: "For the thread", conversation: board.general, root, files: 1 },
    ]);
});

test("[control:chat-files-e2e-many] with ten files on a small phone, the list scrolls and two messages stay in view", async ({
  board,
  browser,
}) => {
  await board.alice.message("Can you send me the photos of the stand?");
  await board.alice.message("All ten, please");
  const context = await browser.newContext({
    viewport: { width: 390, height: 664 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await board.bob.login(page);
  await give(
    page,
    "drop",
    Array.from({ length: 11 }, (_, index) => ({
      name: `stand-${index}.png`,
      type: "image/png",
    })),
  );
  await expect(tilesOf(page)).toHaveCount(10);
  const area = page.getByTestId("composer-area");
  await expect(area).toContainText(
    "One message takes 10 files. 1 file is not here.",
  );
  await composerOf(page).fill("All ten photos");
  for (const text of [
    "Can you send me the photos of the stand?",
    "All ten, please",
  ])
    await expect(page.getByText(text)).toBeInViewport({ ratio: 1 });
  await expect(composerOf(page)).toBeInViewport({ ratio: 1 });
  await tilesOf(page).last().scrollIntoViewIfNeeded();
  await expect(tilesOf(page).last()).toBeInViewport();
  await assertZeroAxeViolations(page, "ten files on a small phone");
  await context.close();
});

test("[control:chat-files-e2e-private] a private file and its text for one person reach nobody in a channel with a guest that is open then", async ({
  board,
  page,
}) => {
  const { sql, id, general, alice, bob } = board;
  const [guest, direct] = [randomUUID(), randomUUID()];
  await sql`insert into public.participants(id, workspace_id, kind, role, display_name, handle)
    values (${guest}, ${id}, 'external_contact', 'contact', 'Printer Guest', 'printer-guest')`;
  await sql`insert into public.conversation_members(workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
    values (${id}, ${general}, ${guest}, 'guest', 'authorised', 0)`;
  await sql`insert into public.conversations(id, workspace_id, kind, dm_pair_key)
    values (${direct}, ${id}, 'dm', ${[alice.id, bob.id].toSorted().join(":")})`;
  await sql`insert into public.conversation_members(workspace_id, conversation_id, participant_id, role)
    values (${id}, ${direct}, ${alice.id}, 'member'), (${id}, ${direct}, ${bob.id}, 'member')`;
  await bob.login(page, `dm/${direct}`);
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/workspaces/*/artefacts", async (route) => {
    if (route.request().method() === "POST") await gate.promise;
    await route.continue();
  });
  await give(page, "drop", [
    { name: "salary.csv", type: "text/csv", text: "Bob,1" },
  ]);
  await expect(page.getByTestId("composer-area")).toContainText(
    "1 person gets 1 file",
  );
  await page
    .getByRole("textbox", { name: /^Message / })
    .fill("Only for you, Alice");
  await sendOf(page).click();
  await expect(unsentOf(page)).toBeVisible();

  await page.getByRole("link", { name: "general" }).click();
  await expect(composerOf(page)).toBeVisible();
  await give(page, "drag", [{ name: "a.csv", type: "text/csv", text: "a" }]);
  await expect(
    page.getByText("1 person, 1 AI and 1 guest see them after you press Send"),
  ).toBeVisible();
  gate.resolve();
  const sent = () =>
    sql<{ conversation: string; files: number }[]>`
      select conversation_id as conversation, jsonb_array_length(blocks) - 1 as files
      from public.messages where workspace_id = ${id} and sender_participant_id = ${bob.id}`;
  await expect
    .poll(async () => [...(await sent())], { timeout: 30_000 })
    .toEqual([{ conversation: direct, files: 1 }]);
  const stored = await sql<{ conversation: string }[]>`
    select conversation_id as conversation from public.artefacts where workspace_id = ${id}`;
  expect([...stored]).toEqual([{ conversation: direct }]);
  await expect(page.getByText("Only for you, Alice")).toHaveCount(0);
});
