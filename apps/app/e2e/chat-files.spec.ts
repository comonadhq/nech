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
  await expect(sendOf(page)).toBeDisabled();
  await composerOf(page).fill("The window of today, and the prices");
  await sendOf(page).click();
  await expect(tilesOf(page).first()).toBeVisible();
  await expect(composerOf(page)).toHaveValue("");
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
