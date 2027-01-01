import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { parseCreatedInvitation } from "../src/lib/contacts-model";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";
import { READY_AFTER_MS } from "../src/lib/decision-guard";
import {
  closeContext,
  assertZeroAxeViolations,
  test,
  webOrigin,
} from "./support/harness";
import { photoOf, PLACE_MARK } from "./support/photo";

const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const AVIF =
  "AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADybWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABGgAAAB0AAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAamlwcnAAAABLaXBjbwAAABRpc3BlAAAAAAAAAAIAAAACAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgQ0MAAAAABNjb2xybmNseAACAAIAAYAAAAAXaXBtYQAAAAAAAAABAAEEAQKDBAAAACVtZGF0EgAKCBgANogQEAwgMg8f8D///8WfhwB8+ErK42A=";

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
    { name: "workshop.mov", type: "video/quicktime", bytes: 26_214_401 },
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
    "workshop.mov26.3 MB. The limit is 25 MB",
  );
  await expect(tilesOf(page).nth(2)).toContainText("Pasted picture 20");
  await expect(page.getByTestId("composer-area")).toContainText(
    "1 person and 1 AI in #general get 3 files",
  );
  await assertZeroAxeViolations(page, "files in the field");
  await composerOf(page).fill("The window of today, and the prices");
  await sendOf(page).click();
  await expect(composerOf(page)).toHaveValue("");
  const stays = page.getByTestId("composer-area").getByTestId("file-tile");
  await expect(stays).toHaveText("workshop.mov26.3 MB. The limit is 25 MB");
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

async function chooseFile(
  page: Page,
  place: Pick<Page, "getByRole">,
  name: string,
  buffer: Buffer,
): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await place.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this device" }).click();
  await (await chooser).setFiles({ name, mimeType: "image/jpeg", buffer });
}

test("[control:message-files-e2e-only] a photo with no text goes out in a chat and in a thread, and the other person sees both", async ({
  board,
  browser,
  page,
}) => {
  await board.bob.login(page);
  const photo = await photoOf(page, 600, 400);
  const withPhoto = (reader: Page, name: string) =>
    reader.getByTestId("message-item").filter({
      has: reader.getByRole("img", { name }),
    });
  await chooseFile(page, page, "parcel.jpg", photo);
  await expect(tilesOf(page)).toHaveCount(1);
  await composerOf(page).press("Enter");
  const parcel = withPhoto(page, "parcel.jpg");
  await expect(parcel).toHaveCount(1, { timeout: 30_000 });
  await expect(unsentOf(page)).toHaveCount(0);

  await parcel.hover();
  await parcel.getByRole("button", { name: "Reply in thread" }).click();
  const drawer = page.getByTestId("thread-drawer");
  await chooseFile(page, drawer, "label.jpg", photo);
  await expect(drawer.getByTestId("file-tile")).toHaveCount(1);
  await drawer.getByRole("button", { name: "Send reply" }).click();
  const reply = drawer
    .getByTestId("thread-message-item")
    .filter({ has: page.getByRole("img", { name: "label.jpg" }) });
  await expect(reply).toHaveCount(1, { timeout: 30_000 });

  const stored = await board.sql<{ types: string; isReply: boolean }[]>`
    select jsonb_path_query_array(blocks, '$[*].type')::text as types,
      thread_root_message_id is not null as "isReply"
    from public.messages where workspace_id = ${board.id} order by sequence`;
  expect([...stored]).toEqual([
    { types: '["artefact_ref"]', isReply: false },
    { types: '["artefact_ref"]', isReply: true },
  ]);

  const context = await browser.newContext();
  const other = await context.newPage();
  await board.alice.login(other);
  const seen = withPhoto(other, "parcel.jpg");
  await expect(seen).toHaveCount(1);
  await expect(seen.getByTestId("latest-reply")).toHaveText(
    "Bob Member · label.jpg",
  );
  await assertZeroAxeViolations(other, "a message with only a photo");
  await seen.getByTestId("latest-reply-bar").click();
  await expect(
    other.getByTestId("thread-drawer").getByRole("img", { name: "label.jpg" }),
  ).toBeVisible();
  await closeContext(context);
});

test("[control:message-files-e2e-edit] a person adds a text to a message that had only a file", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await give(page, "drop", [
    { name: "offer.csv", type: "text/csv", text: "Table,300" },
  ]);
  await sendOf(page).click();
  const message = page
    .getByTestId("message-item")
    .filter({ hasText: "offer.csv" });
  await expect(message).toHaveCount(1, { timeout: 30_000 });
  await message.hover();
  await message.getByRole("button", { name: "Edit", exact: true }).click();
  const field = page.getByRole("textbox", { name: "Edit message" });
  await expect(field).toHaveValue("");
  const save = page.getByRole("button", { name: "Save changes" });
  await expect(save).toBeDisabled();
  await field.fill("The offer of today");
  await save.click();
  const edited = page
    .getByTestId("message-item")
    .filter({ hasText: "The offer of today" });
  await expect(edited.getByTestId("edited-badge")).toBeVisible();
  await expect(edited.getByTestId("artefact-card")).toHaveCount(1);
});

test("[control:message-files-e2e-refused] a refused message with only a file says the next step, offers no empty message, and gives the file back", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await page.route("**/api/workspaces/*/messages", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 400,
          json: {
            error: {
              code: "INVALID_INPUT",
              message: "invalid request payload",
            },
          },
        })
      : route.continue(),
  );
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
  const unsent = unsentOf(page);
  const sendOne = async (name: string) => {
    await give(page, "drop", [{ name, type: "text/csv", text: "Table,300" }]);
    await sendOf(page).click();
    await expect(unsent).toHaveAttribute("data-status", "failed", {
      timeout: 30_000,
    });
  };
  await sendOne("offer.csv");
  await expect(unsent).toContainText(
    "Nech takes no message without a text now. Retry in a few minutes, or delete it and write a new one with a text.",
  );
  await expect(unsent.getByRole("button", { name: "Retry" })).toBeVisible();
  await unsent.getByRole("button", { name: "Delete" }).click();
  await expect(unsent).toHaveCount(0);
  await expect
    .poll(async () => {
      const files = await board.sql<{ isBack: boolean }[]>`
        select revoked_at is not null as "isBack" from public.artefacts where workspace_id = ${board.id}`;
      return files.map(({ isBack }) => isBack);
    })
    .toEqual([true]);

  await sendOne("old.csv");
  await expect(unsent).toContainText("Nech did not take this file");
  await expect(
    unsent.getByRole("button", { name: /^Send without/ }),
  ).toHaveCount(0);
  await expect(unsent.getByRole("button")).toHaveText(["Retry", "Delete"]);
});

test("[control:message-files-e2e-gone] a message with a closed file of the chat waits also while the person looks at a different page, and it can go without that file", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await give(page, "drop", [
    { name: "prices.csv", type: "text/csv", text: "Chair,120" },
  ]);
  await sendOf(page).click();
  const messages = page.getByTestId("message-item");
  await expect(messages.getByTestId("artefact-card")).toHaveCount(1, {
    timeout: 30_000,
  });
  const [prices] = await board.sql<{ id: string }[]>`
    select id from public.artefacts where workspace_id = ${board.id}`;

  await give(page, "drop", [
    { name: "offer.csv", type: "text/csv", text: "Table,300" },
  ]);
  await page.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this chat" }).click();
  await page.getByTestId("attach-artefact-chip").click();
  await board.bob.api("artefacts/revoke", { artefactId: prices?.id });
  await sendOf(page).click();
  const unsent = unsentOf(page);
  await expect(unsent).toHaveAttribute("data-status", "failed", {
    timeout: 30_000,
  });
  await expect(unsent).toContainText(
    "A file of this message is not here any more. Nech can send the message only without that file.",
  );
  await assertZeroAxeViolations(page, "a closed file of the chat");

  await page.getByRole("link", { name: "Library" }).click();
  await page.waitForURL(/\/memory/);
  await page.goBack();
  await expect(unsent.getByRole("button")).toHaveText([
    "Retry",
    "Delete",
    "Send without the file from this chat",
  ]);
  await unsent.getByRole("button", { name: /^Send without/ }).click();
  await expect(messages.filter({ hasText: "offer.csv" })).toHaveCount(1, {
    timeout: 30_000,
  });
  await expect(unsent).toHaveCount(0);
  const files = await board.sql<{ filename: string; isBack: boolean }[]>`
    select version.filename, artefact.revoked_at is not null as "isBack"
    from public.artefacts artefact
    join public.artefact_versions version on version.artefact_id = artefact.id
    where artefact.workspace_id = ${board.id} order by version.filename`;
  expect([...files]).toEqual([
    { filename: "offer.csv", isBack: false },
    { filename: "prices.csv", isBack: true },
  ]);
});

test("[control:chat-files-e2e-revoked-retry] one Retry names the upload an admin took back and keeps the file from the chat", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await give(page, "drop", [
    { name: "prices.csv", type: "text/csv", text: "Chair,120" },
  ]);
  await sendOf(page).click();
  const messages = page.getByTestId("message-item");
  await expect(messages.getByTestId("artefact-card")).toHaveCount(1, {
    timeout: 30_000,
  });
  await composerOf(page).fill("The new offer");
  await give(page, "drop", [
    { name: "offer.csv", type: "text/csv", text: "Table,300" },
  ]);
  await page.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this chat" }).click();
  await page.getByTestId("attach-artefact-chip").click();
  let offline = true;
  await page.route("**/api/workspaces/*/messages", (route) =>
    offline && route.request().method() === "POST"
      ? route.abort()
      : route.continue(),
  );
  await sendOf(page).click();
  const unsent = unsentOf(page);
  await expect(unsent).toContainText("Not confirmed.", { timeout: 30_000 });
  offline = false;
  const [offer] = await board.sql<{ artefactId: string }[]>`
    select artefact_id as "artefactId" from public.artefact_versions
    where workspace_id = ${board.id} and filename = 'offer.csv'`;
  await board.alice.api("artefacts/admin-revoke", {
    artefactId: offer?.artefactId,
    reason: "The offer changed",
  });
  await unsent.getByRole("button", { name: "Retry" }).click();
  await expect(unsent).toContainText(
    "Somebody took this file back, so nobody can open it",
  );
  await expect(unsent.getByRole("button")).toHaveText([
    "Retry",
    "Delete",
    "Send without offer.csv",
  ]);
  await assertZeroAxeViolations(page, "an upload taken back before Retry");
  await unsent.getByRole("button", { name: "Send without offer.csv" }).click();
  const sent = messages.filter({ hasText: "The new offer" });
  await expect(sent.getByTestId("artefact-card")).toHaveText(/prices.csv/);
  await expect(unsent).toHaveCount(0);
  await expect(page.getByText(/offer.csv can still be in/)).toHaveCount(0);
});

test("[control:message-files-e2e-guest] a guest can still send a text after a selected file went away", async ({
  board,
  browser,
  page,
}) => {
  await board.alice.login(page);
  const headers = {
    origin: webOrigin,
    [EXPECTED_PERSON_ID_HEADER]: board.alice.user,
  };
  const invited = await page.request.post(
    `${webOrigin}${board.base}invitations`,
    {
      headers,
      data: {
        conversationId: board.general,
        requireApproval: false,
        accessMode: "web_view",
        historyMode: "authorised",
        scopes: [
          "messages:read",
          "messages:send",
          "artefacts:read",
          "artefacts:write",
        ],
        expiresInSeconds: 3600,
        credentialTtlSeconds: 3600,
      },
    },
  );
  const invitation = parseCreatedInvitation(await invited.json());
  if (invitation === undefined) throw new Error("Expected a link");
  const context = await browser.newContext({
    extraHTTPHeaders: { "x-real-ip": randomUUID() },
  });
  const guest = await context.newPage();
  await guest.goto(invitation.url);
  await guest.getByLabel("Your name").fill("Printer Guest");
  await guest.getByRole("button", { name: "Join the chat" }).click();
  await guest.waitForURL((url) => url.pathname === "/guest");
  await guest
    .locator('#guest-artefact-file-input input[type="file"]')
    .setInputFiles({
      name: "proof.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("The first page"),
    });
  await guest.getByTestId("guest-upload-artefact-button").click();
  const box = guest.getByRole("checkbox", { name: "proof.txt" });
  await box.click();
  const send = guest.getByTestId("guest-send-message-button");
  await expect(send).toBeEnabled();
  const readProof = async () => {
    const [proof] = await board.sql<{ id: string; status: string }[]>`
      select artefact_id as id, scan_status as status
      from public.artefact_versions where workspace_id = ${board.id}`;
    return proof;
  };
  await expect
    .poll(async () => (await readProof())?.status, { timeout: 40_000 })
    .toBe("clean");
  let isCut = true;
  await guest.route("**/api/guest/messages", (route) =>
    isCut && route.request().method() === "POST"
      ? route.abort("connectionreset")
      : route.fallback(),
  );
  const messages = guest.getByTestId("guest-messages-panel");
  await send.click();
  await expect(messages).toContainText("No answer from the server.");
  const revoked = await page.request.post(
    `${webOrigin}${board.base}artefacts/${(await readProof())?.id}`,
    { headers, data: { action: "revoke" } },
  );
  expect(revoked.status()).toBe(200);
  await expect(box).toHaveCount(0);
  await expect(messages).toContainText("No answer from the server.");
  isCut = false;
  await send.click();
  await expect(messages).toContainText(
    "A file of this message is not here any more.",
  );
  await expect(messages).not.toContainText("goes out without it");
  await expect(send).toBeDisabled();
  await guest.locator("#guest-message-input").fill("My answer is yes");
  await expect(messages).toContainText(
    "A file that you chose is not in the list any more. Your message goes out without it.",
  );
  await send.click();
  await expect(guest.getByTestId("guest-message-list")).toContainText(
    "My answer is yes",
  );
  await closeContext(context);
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
  await closeContext(context);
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
  await page.getByRole("tab", { name: "Memory" }).click();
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
  await closeContext(context);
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

test("[control:chat-files-e2e-jpeg] a photo in a format that Nech cannot show arrives as a picture", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this device" }).click();
  await (
    await chooser
  ).setFiles({
    name: "IMG_4182.avif",
    mimeType: "image/avif",
    buffer: Buffer.from(AVIF, "base64"),
  });
  await expect(tilesOf(page)).toContainText("goes out as JPEG");
  await composerOf(page).fill("The photo of my phone");
  await sendOf(page).click();
  const message = page
    .getByTestId("message-item")
    .filter({ hasText: "The photo of my phone" });
  await expect(message.getByRole("img", { name: /IMG_4182\.jpg/ })).toBeVisible(
    {
      timeout: 30_000,
    },
  );
  const [version] = await board.sql<{ type: string; width: number }[]>`
    select detected_mime_type as type, picture_width as width
    from public.artefact_versions where workspace_id = ${board.id}`;
  expect(version).toEqual({ type: "image/jpeg", width: 2 });
});

test("[control:chat-files-e2e-stopped] Send without a file leaves a stopped message alone, and its file is not in the list of the chat", async ({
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
  await page.route("**/api/workspaces/*/messages", (route) =>
    route.request().method() === "POST" &&
    route.request().postData()?.includes("Wrong chat") === true
      ? route.fulfill({
          status: 409,
          json: { error: { code: "CONFLICT", message: "Not now" } },
        })
      : route.continue(),
  );
  await give(page, "drop", [
    { name: "salaries.csv", type: "text/csv", text: "Bob,1" },
  ]);
  await composerOf(page).fill("Wrong chat");
  await sendOf(page).click();
  const wrong = unsentOf(page).filter({ hasText: "Wrong chat" });
  await expect(wrong).toHaveAttribute("data-status", "failed", {
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Attach files" }).click();
  await expect(
    page.getByRole("menuitem", { name: "From this chat" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await wrong.getByRole("button", { name: "Delete" }).click();
  await expect(wrong).toHaveCount(0);
  await expect
    .poll(async () => {
      const [file] = await board.sql<{ isBack: boolean }[]>`
        select revoked_at is not null as "isBack" from public.artefacts where workspace_id = ${board.id}`;
      return file?.isBack;
    })
    .toBe(true);
});

test("[control:chat-files-e2e-sign-out] Sign out asks when work is unsent, and it takes the files back", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await page.route("**/api/workspaces/*/messages", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await page.route("**/api/workspaces/*/artefacts/*", (route) =>
    route.request().method() === "GET" ? route.abort() : route.continue(),
  );
  await give(page, "drop", [
    { name: "salaries.csv", type: "text/csv", text: "Bob,1" },
  ]);
  await composerOf(page).fill("Not yet");
  await sendOf(page).click();
  await expect(tilesOf(page).first()).toHaveAttribute("data-state", "checking");
  const signOut = async () => {
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
  };
  await signOut();
  const question = page.getByTestId("sign-out-question");
  await expect(question).toContainText(
    "1 message did not go out yet. When you sign out, Nech deletes it and tries to take its files back.",
  );
  await assertZeroAxeViolations(page, "the question before a sign-out");
  await question.getByRole("button", { name: "Stay here" }).click();
  await expect(unsentOf(page)).toContainText("Not yet");
  await signOut();
  await question.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL(/\/login/);
  const [file] = await board.sql<{ isBack: boolean }[]>`
    select revoked_at is not null as "isBack" from public.artefacts where workspace_id = ${board.id}`;
  expect(file).toEqual({ isBack: true });
});

const focusOf = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement;
    if (element === null || element === document.body) return "nothing";
    return (
      element.getAttribute("aria-label") || element.id || element.textContent
    );
  });

test("[control:chat-files-e2e-keyboard] the focus is never lost: after Remove, after Stop, and when a message leaves", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await give(page, "drop", [
    { name: "a.csv", type: "text/csv", text: "a" },
    { name: "b.csv", type: "text/csv", text: "b" },
  ]);
  await page.getByRole("button", { name: "Remove a.csv" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => focusOf(page)).toBe("Remove b.csv");
  await page.waitForTimeout(READY_AFTER_MS + 100);
  await page.keyboard.press("Enter");
  await expect.poll(() => focusOf(page)).toBe("channel-message-input");
  await page.keyboard.press("Shift");

  let gate = Promise.withResolvers<void>();
  await page.route("**/api/workspaces/*/artefacts", async (route) => {
    if (route.request().method() === "POST") await gate.promise;
    await route.continue();
  });
  const sendOne = async (text: string) => {
    await give(page, "drop", [{ name: "c.csv", type: "text/csv", text }]);
    await composerOf(page).fill(text);
    await sendOf(page).click();
    await page.getByRole("button", { name: "Stop" }).focus();
  };
  await sendOne("First");
  await page.keyboard.press("Enter");
  await expect.poll(() => focusOf(page)).toContain("Retry");
  gate.resolve();
  await page.getByRole("button", { name: "Delete" }).last().click();
  gate = Promise.withResolvers<void>();
  await sendOne("Second");
  gate.resolve();
  await expect(unsentOf(page)).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => focusOf(page)).toBe("channel-message-input");
});

test("[control:chat-files-e2e-said] a screen reader hears the refused file, and the hint belongs to the field", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await composerOf(page).press("Enter");
  await expect(composerOf(page)).toHaveAttribute("aria-invalid", "true");
  await expect(composerOf(page)).toHaveAccessibleDescription(
    /^Write a text or add a file first\./,
  );
  const heard = page.locator('[aria-live="polite"]');
  await give(page, "drop", [
    { name: "one.csv", type: "text/csv", text: "1" },
    { name: "big.mov", type: "video/quicktime", bytes: 26_214_401 },
  ]);
  await expect(
    heard.filter({
      hasText: "big.mov is not added. 26.3 MB. The limit is 25 MB.",
    }),
  ).toHaveCount(1);
  await expect(heard.filter({ hasText: "accepted" })).toHaveCount(0);
  await expect(composerOf(page)).toHaveAccessibleDescription(
    "1 person and 1 AI in #general get 1 file",
  );
  await expect(composerOf(page)).not.toHaveAttribute("aria-invalid");
});

for (const [width, height] of [
  [667, 331],
  [320, 640],
] as const)
  test(`[control:chat-files-e2e-small] at ${width} x ${height} px, Send stays in view with ten files, a hint and a long text`, async ({
    board,
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width, height },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    await board.bob.login(page);
    await give(
      page,
      "drop",
      Array.from({ length: 10 }, (_, index) => ({
        name: `empty-${index}.png`,
        type: "image/png",
        bytes: 0,
      })),
    );
    await expect(tilesOf(page)).toHaveCount(10);
    await sendOf(page).tap();
    await expect(
      page.getByText("Write a text or add a file first."),
    ).toBeVisible();
    await expect(sendOf(page)).toBeInViewport({ ratio: 1 });
    await give(
      page,
      "drop",
      Array.from({ length: 11 }, (_, index) => ({
        name: `stand-${index}.png`,
        type: "image/png",
      })),
    );
    await composerOf(page).fill("one\ntwo\nthree\nfour\nfive\nsix");
    await expect(sendOf(page)).toBeInViewport({ ratio: 1 });
    await expect(page.getByText(/in #general get 10 files/)).toBeInViewport({
      ratio: 1,
    });
    await closeContext(context);
  });

test("[control:chat-files-e2e-tablet] in the narrow panel of a thread, a person can remove a file and read its state", async ({
  board,
  browser,
}) => {
  await board.alice.message("Who has the invoice?");
  const context = await browser.newContext({
    viewport: { width: 820, height: 1180 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await board.bob.login(page);
  await page
    .getByTestId("message-item")
    .getByRole("button", { name: "Reply in thread" })
    .click();
  const drawer = page.getByTestId("thread-drawer");
  const chooser = page.waitForEvent("filechooser");
  await drawer.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this device" }).click();
  await (
    await chooser
  ).setFiles(
    ["invoice-of-december-final.csv", "b.csv"].map((name) => ({
      name,
      mimeType: "text/csv",
      buffer: Buffer.from("a"),
    })),
  );
  const remove = drawer.getByRole("button", { name: /^Remove invoice/ });
  const panel = await drawer.boundingBox();
  const button = await remove.boundingBox();
  expect((button?.x ?? 0) + (button?.width ?? 0)).toBeLessThanOrEqual(
    (panel?.x ?? 0) + (panel?.width ?? 0),
  );
  await remove.click();
  await expect(drawer.getByTestId("file-tile")).toHaveCount(1);
  await closeContext(context);
});

test("[control:chat-files-e2e-renamed] Open of the note finds the unsent message also after a rename of the channel", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/workspaces/*/messages", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await gate.promise;
    await route.abort();
  });
  await composerOf(page).fill("Before the rename");
  await sendOf(page).click();
  await page.getByRole("link", { name: "Library" }).click();
  await page.waitForURL(/\/memory/);
  await board.sql`update public.channels set slug = 'all-hands' where conversation_id = ${board.general}`;
  await board.alice.message("A new name for this channel");
  await expect(page.getByRole("link", { name: "all-hands" })).toBeVisible();
  gate.resolve();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.waitForURL(/\/channels\/all-hands/);
  await expect(unsentOf(page)).toContainText("Before the rename");
});

test("[control:chat-files-e2e-photo] a photo above the limit goes out smaller and upright, and no photo keeps the place where it was made", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  const large = await photoOf(page, 3600, 2400);
  const small = await photoOf(page, 60, 40);
  expect(large.length).toBeGreaterThan(4_000_000);
  expect([large, small].map((photo) => photo.includes(PLACE_MARK))).toEqual([
    true,
    true,
  ]);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this device" }).click();
  await (
    await chooser
  ).setFiles([
    { name: "large.jpg", mimeType: "image/jpeg", buffer: large },
    { name: "small.jpg", mimeType: "image/jpeg", buffer: small },
  ]);
  await expect(tilesOf(page).nth(0)).toContainText("goes out smaller, as JPEG");
  await expect(tilesOf(page).nth(1)).not.toContainText("JPEG");
  await composerOf(page).fill("Two photos of my phone");
  await sendOf(page).click();
  const message = page
    .getByTestId("message-item")
    .filter({ hasText: "Two photos of my phone" });
  await expect(message.getByTestId("artefact-card")).toHaveCount(2, {
    timeout: 30_000,
  });
  const stored = await board.sql<
    { id: string; name: string; width: number; height: number; bytes: number }[]
  >`
    select artefact_id as id, filename as name, picture_width as width,
      picture_height as height, size_bytes::int as bytes
    from public.artefact_versions where workspace_id = ${board.id} order by filename`;
  expect(
    stored.map(({ name, width, height }) => [name, width, height]),
  ).toEqual([
    ["large.jpg", 2000, 3000],
    ["small.jpg", 40, 60],
  ]);
  expect(stored[0]?.bytes).toBeLessThanOrEqual(4_000_000);
  for (const { id } of stored) {
    const file = await page.request.get(
      `${webOrigin}${board.base}artefacts/${id}/download`,
    );
    expect(file.status()).toBe(200);
    const bytes = await file.body();
    expect(bytes.length).toBeGreaterThan(100);
    expect(bytes.includes(PLACE_MARK)).toBe(false);
  }
});

async function loseTheAnswer(page: Page): Promise<() => Promise<void>> {
  const sent = Promise.withResolvers<void>();
  await page.route("**/artefacts", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fetch();
    await route.fulfill({
      status: 503,
      json: { error: { code: "STORAGE_UNAVAILABLE", message: "No line" } },
    });
    sent.resolve();
  });
  await give(page, "drop", [
    { name: "offer.csv", type: "text/csv", text: "Window,900" },
  ]);
  await composerOf(page).fill("The offer");
  await sendOf(page).click();
  return async () => {
    await sent.promise;
    await page.getByRole("button", { name: "Stop" }).click();
  };
}

test("[control:lost-file-e2e-small] Delete takes back a small file that Nech has, when its answer got lost", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  const stop = await loseTheAnswer(page);
  await stop();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(unsentOf(page)).toHaveCount(0);
  await expect
    .poll(
      () => board.sql<{ isBack: boolean }[]>`
        select revoked_at is not null as "isBack" from public.artefacts where workspace_id = ${board.id}`,
    )
    .toEqual([{ isBack: true }]);
  await expect(page.getByText("can still be in")).toHaveCount(0);
});

test("[control:chat-file-notes-lost] losing a chat with three stored files leaves the text and all names in view", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await page.route("**/api/workspaces/*/messages", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 400,
          json: {
            error: { code: "INVALID_INPUT", message: "Change the offer" },
          },
        })
      : route.fallback(),
  );
  const names = ["offer.csv", "prices.csv", `${"a".repeat(120)}.csv`];
  await give(
    page,
    "drop",
    names.map((name) => ({ name, type: "text/csv", text: "Chair,120" })),
  );
  await composerOf(page).fill("The offer");
  await sendOf(page).click();
  await expect(unsentOf(page)).toContainText("Change the offer", {
    timeout: 30_000,
  });
  await board.sql`update public.conversation_members set revoked_at = clock_timestamp()
    where conversation_id = ${board.general} and participant_id = ${board.bob.id}`;
  const notes = page.getByRole("region", { name: "Notifications" });
  const files = notes.getByRole("listitem", {
    name: /can still be in #general/,
  });
  const message = notes.getByRole("listitem", {
    name: "Nech did not send your message to #general",
  });
  for (const name of names)
    await expect(files).toContainText(name, { timeout: 30_000 });
  await expect(notes.getByRole("listitem")).toHaveCount(2);
  await expect(message).toContainText("Your text: The offer");
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(files).toBeInViewport({ ratio: 1 });
      await expect(
        message.getByRole("button", { name: "Copy the text" }),
      ).toBeInViewport({ ratio: 1 });
      expect(
        await notes.evaluate((node) => node.scrollWidth <= node.clientWidth),
      ).toBe(true);
      await assertZeroAxeViolations(
        page,
        `file notes at ${width} in ${colorScheme}`,
      );
    }
  }
});

test("[control:chat-file-notes-delete] Delete announces each new file in the open note until dismissal", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await page.route("**/api/workspaces/*/messages", (route) =>
    route.request().method() === "POST" ? route.abort() : route.fallback(),
  );
  const remove = async (name: string) => {
    await give(page, "drop", [{ name, type: "text/csv", text: "Chair,120" }]);
    await composerOf(page).fill("The offer");
    await composerOf(page).press("Enter");
    await expect(unsentOf(page)).toContainText("Not confirmed.", {
      timeout: 30_000,
    });
    await unsentOf(page).getByRole("button", { name: "Delete" }).click();
    await expect(unsentOf(page)).toHaveCount(0);
  };
  const live = page.locator('[data-ui-sdk-announcer][aria-live="assertive"]');
  const note = page.getByRole("listitem", { name: /can still be in #general/ });
  await remove("offer.csv");
  await expect(note).toHaveAccessibleName("offer.csv can still be in #general");
  await expect(live).toContainText("offer.csv can still be in #general");
  await remove("prices.csv");
  await expect(note).toHaveAccessibleName(
    "offer.csv and prices.csv can still be in #general",
  );
  await expect(live).toContainText(
    "offer.csv and prices.csv can still be in #general",
  );
  await note.getByRole("button", { name: "Dismiss" }).click();
  await expect(note).toHaveCount(0);
  await remove("plan.csv");
  await expect(note).toHaveAccessibleName("plan.csv can still be in #general");
});

for (const destination of ["All workspaces", "Home"])
  test(`[control:lost-workspace-note] a stopped message and its unanswered file after losing the workspace and opening ${destination}`, async ({
    board,
    page,
  }) => {
    await board.bob.login(page);
    const stop = await loseTheAnswer(page);
    await stop();
    await expect(unsentOf(page)).toBeVisible();
    await board.sql`update public.participants set revoked_at = clock_timestamp() where id = ${board.bob.id}`;
    await expect(page.getByTestId("realtime-revoked-alert")).toBeVisible();
    if (destination === "Home") {
      await page.getByRole("link", { name: "Home", exact: true }).click();
    } else {
      await page.getByTestId("workspace-menu-trigger").click();
      await page.getByTestId("workspace-menu-directory").click();
      await expect(
        page.getByRole("heading", { name: "Your Workspaces" }),
      ).toBeVisible();
    }
    const message = page.getByRole("listitem", {
      name: "Nech did not send your message to #general",
    });
    await expect(message).toContainText("Your text: The offer");
    await expect(
      message.getByRole("button", { name: "Copy the text" }),
    ).toBeVisible();
    await expect(
      page.getByRole("listitem", {
        name: "offer.csv can still be in #general",
      }),
    ).toHaveCount(1);
  });

test("[control:lost-file-e2e-gone] a stopped message moves into a note when its chat goes away, and its file has a word", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  const stop = await loseTheAnswer(page);
  await stop();
  await expect(unsentOf(page)).toBeVisible();
  await board.sql`update public.conversation_members set revoked_at = clock_timestamp()
    where conversation_id = ${board.general} and participant_id = ${board.bob.id}`;
  for (const name of [
    "offer.csv can still be in #general",
    "Nech did not send your message to #general",
  ])
    await expect(page.getByRole("listitem", { name })).toHaveCount(1, {
      timeout: 30_000,
    });
  const notice = page.getByRole("listitem", {
    name: "Nech did not send your message to #general",
  });
  await expect(notice).toContainText("Your text: The offer");
  await expect(
    notice.getByRole("button", { name: "Copy the text" }),
  ).toBeVisible();
});

test("[control:chat-files-e2e-sign-out-upload] a file that Nech has, and whose answer is still on its way, goes back at a sign-out", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await page.evaluate(() => {
    const send = window.fetch;
    window.fetch = Object.assign(
      async (...request: Parameters<typeof fetch>) => {
        const response = await send(...request);
        if (response.url.endsWith("/artefacts") && response.status === 201)
          await new Promise((resolve) => {
            window.addEventListener("let-answer-in", resolve, { once: true });
          });
        return response;
      },
      send,
    );
  });
  await give(page, "drop", [
    { name: "salaries.csv", type: "text/csv", text: "Bob,1" },
  ]);
  await composerOf(page).fill("Not yet");
  await sendOf(page).click();
  await expect
    .poll(async () => {
      const rows =
        await board.sql`select id from public.artefacts where workspace_id = ${board.id}`;
      return rows.length;
    })
    .toBe(1);
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page
    .getByTestId("sign-out-question")
    .getByRole("button", { name: "Sign out" })
    .click();
  await page.waitForTimeout(700);
  expect(page.url()).not.toContain("/login");
  await page.evaluate(() => window.dispatchEvent(new Event("let-answer-in")));
  await page.waitForURL(/\/login/);
  const [file] = await board.sql<{ isBack: boolean }[]>`
    select revoked_at is not null as "isBack" from public.artefacts where workspace_id = ${board.id}`;
  expect(file).toEqual({ isBack: true });
});

test("[control:chat-files-e2e-sign-out-dead] a dead connection does not hold the sign-out", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await page.route("**/api/workspaces/*/messages", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await give(page, "drop", [
    { name: "salaries.csv", type: "text/csv", text: "Bob,1" },
  ]);
  await composerOf(page).fill("Not yet");
  await page.route("**/api/workspaces/*/artefacts/*", (route) =>
    route.request().method() === "GET" ? route.abort() : route.continue(),
  );
  await sendOf(page).click();
  await expect(tilesOf(page).first()).toHaveAttribute("data-state", "checking");
  const asked = Promise.withResolvers<void>();
  await page.route("**/api/workspaces/*/artefacts/*", async (route) => {
    if (route.request().method() === "POST") asked.resolve();
    else await route.abort();
  });
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page
    .getByTestId("sign-out-question")
    .getByRole("button", { name: "Sign out" })
    .click();
  await asked.promise;
  await page.waitForURL(/\/login/, { timeout: 12_000 });
});

test("[control:chat-files-e2e-both-sources] ten files of the device and one from this chat are too many, and the field says so before the upload", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await give(page, "drop", [
    { name: "prices.csv", type: "text/csv", text: "Chair,120" },
  ]);
  await composerOf(page).fill("The prices");
  await sendOf(page).click();
  await expect(
    page.getByTestId("message-item").getByTestId("artefact-card"),
  ).toHaveCount(1, { timeout: 30_000 });

  await give(
    page,
    "drop",
    Array.from({ length: 10 }, (_, index) => ({
      name: `offer-${index + 1}.csv`,
      type: "text/csv",
      text: `Chair,${index}`,
    })),
  );
  await expect(tilesOf(page)).toHaveCount(10);
  await page.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this chat" }).click();
  const stored = page.getByTestId("attach-artefact-chip");
  await stored.click();
  const words = page.getByText(
    "One message takes 10 files. Take one away first.",
  );
  await expect(words).toBeVisible();
  await expect(stored).toHaveAttribute("aria-pressed", "false");

  await tilesOf(page)
    .first()
    .getByRole("button", { name: /^Remove/ })
    .click();
  await stored.click();
  await expect(stored).toHaveAttribute("aria-pressed", "true");
  await expect(words).toBeHidden();
  await composerOf(page).fill("Nine offers and the prices");
  await sendOf(page).click();
  await expect(
    page
      .getByTestId("message-item")
      .filter({ hasText: "Nine offers and the prices" })
      .getByTestId("artefact-card"),
  ).toHaveCount(10, { timeout: 45_000 });
});
