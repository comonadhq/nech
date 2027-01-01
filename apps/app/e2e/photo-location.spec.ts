import { createHash } from "node:crypto";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  compressed,
  tiff,
} from "../../../packages/contracts/tests/fixtures/photo-location";
import { joinChat, makeBrowserLink, openBrowserOfGuest } from "./support/guest";
import {
  assertZeroAxeViolations,
  closeContext,
  field,
  test,
} from "./support/harness";

const FOUND =
  "Nech found a location in this photo and can’t remove it. Save it as a JPEG and send that copy.";
const UNREADABLE =
  "Nech couldn’t check this photo for location data. Save it as a JPEG and send that copy.";
const PRIVATE = {
  name: "delivery.jpg",
  mimeType: "image/jpeg",
  buffer: Buffer.from(tiff(true)),
};
const PACKED = {
  name: "proof.jxl",
  mimeType: "image/jxl",
  buffer: Buffer.from(compressed),
};
const SCAN = {
  name: "order.tif",
  mimeType: "image/tiff",
  buffer: Buffer.alloc(4_100_000),
};
SCAN.buffer.set(tiff(false));
SCAN.buffer[SCAN.buffer.length - 1] = 79;

function uploads(page: Page) {
  const calls: string[] = [];
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (["POST", "PUT"].includes(req.method()) && path.includes("/artefacts"))
      calls.push(path);
  });
  return calls;
}
async function checkPicker(form: Locator, label: string, limit: string) {
  const control = form.getByRole("button", { name: new RegExp(label) });
  await expect(control).toHaveAccessibleName(label);
  await expect(control).toHaveAccessibleDescription(limit);
}

async function add(page: Page, area: Page | Locator, file: typeof PRIVATE) {
  const chooser = page.waitForEvent("filechooser");
  await area.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this device" }).click();
  await (await chooser).setFiles(file);
}
for (const reply of [false, true])
  test(`[control:photo-before-chat] a ${reply ? "reply" : "chat"} keeps the text and stops a renamed scan before upload`, async ({
    board,
    page,
  }) => {
    if (reply) await board.alice.message("Where is the delivery note?");
    await board.bob.login(page);
    const area = reply ? page.getByTestId("thread-drawer") : page;
    if (reply) {
      const root = page
        .getByTestId("message-item")
        .filter({ hasText: "Where is the delivery note?" });
      await root.hover();
      await root.getByRole("button", { name: "Reply in thread" }).click();
    }
    const calls = uploads(page);
    const draft = area.getByRole("textbox", {
      name: reply ? "Reply in thread" : "Message #general",
    });
    await draft.fill("The receipt is here");
    await add(page, area, PRIVATE);
    const tile = area.getByTestId("file-tile");
    await expect(tile).toContainText(FOUND);
    await expect(
      page.locator('[aria-live="polite"]').filter({ hasText: FOUND }),
    ).toHaveCount(1);
    const send = area.getByRole("button", {
      name: reply ? "Send reply" : "Send message",
    });
    await expect(send).toBeDisabled();
    await draft.press("Enter");
    await expect(draft).toHaveValue("The receipt is here");
    await expect(tile).toContainText(PRIVATE.name);
    expect(calls).toEqual([]);
    await tile.getByRole("button", { name: "Remove delivery.jpg" }).click();
    await expect(send).toBeEnabled();
    await add(page, area, PACKED);
    await expect(tile).toContainText(UNREADABLE);
    await expect(send).toBeDisabled();
    expect(calls).toEqual([]);
  });

test("[control:photo-before-library] the Library keeps the title, allows a replacement and stores the original above 4 MB", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await page.goto(`${board.url}artefacts?conversationId=${board.general}`);
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  const calls = uploads(page);
  const input = page.locator('#artefact-file-input input[type="file"]');
  const title = page.getByLabel("Title (optional)");
  await title.fill("December delivery");
  const button = page.getByRole("button", {
    name: "Upload a file",
    exact: true,
  });
  await input.setInputFiles(PRIVATE);
  await expect(page.getByTestId("file-tile")).toContainText(FOUND);
  await checkPicker(
    page.getByRole("form", { name: "Upload a file" }),
    "Choose file",
    "Up to 25 MB",
  );
  await expect(button).toBeDisabled();
  await title.press("Enter");
  await expect(title).toHaveValue("December delivery");
  expect(calls).toEqual([]);
  await page.getByRole("button", { name: "Remove delivery.jpg" }).click();
  await input.setInputFiles(SCAN);
  await expect(button).toBeEnabled();
  await button.click();
  await expect
    .poll(async () => [
      ...(await board.sql`select filename,sha256 from public.artefact_versions where workspace_id=${board.id}`),
    ])
    .toEqual([
      {
        filename: SCAN.name,
        sha256: createHash("sha256").update(SCAN.buffer).digest("hex"),
      },
    ]);
});

test("[control:photo-before-guest] the guest sees why the photo stays on the device and still has the 4 MB limit", async ({
  board,
  browser,
}) => {
  const link = await makeBrowserLink(board, {
    scopes: [
      "messages:read",
      "messages:send",
      "artefacts:read",
      "artefacts:write",
    ],
  });
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await joinChat(tab, link);
    const calls = uploads(tab);
    await tab.getByRole("button", { name: "Files", exact: true }).click();
    const input = tab.locator('#guest-artefact-file-input input[type="file"]');
    const form = tab.getByTestId("guest-artefacts-panel");
    await input.setInputFiles(PRIVATE);
    await expect(form).toContainText(FOUND);
    await checkPicker(form, "Choose file", "Up to 4 MB");
    await expect(
      tab.getByTestId("guest-upload-artefact-button"),
    ).toBeDisabled();
    await tab.getByRole("button", { name: "Remove delivery.jpg" }).click();
    await input.setInputFiles(SCAN);
    await expect(form).toContainText("This page takes files of up to 4 MB.");
    expect(calls).toEqual([]);
  } finally {
    await closeContext(context);
  }
});

test("[control:photo-before-link] a refusal leaves the one-time link available for a different scan", async ({
  board,
  page,
}) => {
  const link = field(
    await board.alice.api("artefacts/upload-address", {
      conversationId: board.general,
      filename: "order.tif",
    }),
    "link",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(link);
  const calls = uploads(page);
  const input = page
    .getByTestId("upload-address-form")
    .locator('input[type="file"]');
  const send = page.getByRole("button", { name: "Send the file", exact: true });
  await input.setInputFiles(PACKED);
  await expect(page.getByText(UNREADABLE, { exact: true })).toBeVisible();
  await expect(send).toBeDisabled();
  await checkPicker(
    page.getByTestId("upload-address-form"),
    "Choose a file",
    "Up to 25 MB",
  );
  await assertZeroAxeViolations(page, "unreadable photo at a one-time link");
  expect(calls).toEqual([]);
  await page.getByRole("button", { name: "Remove proof.jxl" }).click();
  await page.route("**/v1/artefacts/upload-address", (route) => route.abort(), {
    times: 1,
  });
  const clean = Buffer.alloc(PRIVATE.buffer.length);
  clean.set(tiff(false));
  await input.setInputFiles({ ...PRIVATE, buffer: clean });
  await send.click();
  await expect(page.getByText(/The connection broke/)).toBeVisible();
  await expect(send).toBeEnabled();
  await input.setInputFiles(PRIVATE);
  await expect(page.getByText(FOUND, { exact: true })).toBeVisible();
  await expect(send).toBeDisabled();
  expect(calls).toHaveLength(1);
  await page.getByRole("button", { name: "Remove delivery.jpg" }).click();
  await input.setInputFiles(SCAN);
  await send.click();
  await expect(page.getByText("Nech has your file")).toBeVisible();
  expect(calls).toHaveLength(2);
});

test("[control:photo-before-replace] a pending check blocks the whole message and its late result cannot replace the next check", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  const calls = uploads(page);
  const send = page.getByRole("button", { name: "Send message", exact: true });
  const draft = page.getByRole("textbox", { name: "Message #general" });
  await draft.fill("Both receipts");
  await add(page, page, {
    name: "list.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("order"),
  });
  await expect(send).toBeEnabled();
  const release = await page.evaluateHandle(() => {
    const original = Blob.prototype.arrayBuffer;
    const pending = Promise.withResolvers<void>();
    Blob.prototype.arrayBuffer = async function () {
      Blob.prototype.arrayBuffer = original;
      await pending.promise;
      return original.call(this);
    };
    return pending.resolve;
  });
  await add(page, page, PRIVATE);
  const tile = page.getByTestId("file-tile").filter({ hasText: PRIVATE.name });
  await expect(tile).toContainText("Checking the file");
  await expect(send).toBeDisabled();
  await draft.press("Enter");
  await expect(draft).toHaveValue("Both receipts");
  await tile.getByRole("button", { name: "Remove delivery.jpg" }).click();
  const clean = Buffer.alloc(PRIVATE.buffer.length);
  clean.set(tiff(false));
  await add(page, page, { ...PRIVATE, buffer: clean });
  await expect(tile).toHaveAttribute("data-state", "chosen");
  await release.evaluate((resume) => resume());
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(tile).toHaveAttribute("data-state", "chosen");
  await expect(send).toBeEnabled();
  expect(calls).toEqual([]);
  await send.click();
  await expect
    .poll(async () => [
      ...(await board.sql`select filename,sha256 from public.artefact_versions where workspace_id=${board.id} order by filename`),
    ])
    .toEqual([
      {
        filename: PRIVATE.name,
        sha256: createHash("sha256").update(clean).digest("hex"),
      },
      {
        filename: "list.txt",
        sha256: createHash("sha256").update("order").digest("hex"),
      },
    ]);
});

test("[control:photo-before-original] chat sends the original GIF even if the browser offers to convert it", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  const file = {
    name: "order.heic",
    mimeType: "image/heic",
    buffer: Buffer.from(
      "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
      "base64",
    ),
  };
  await add(page, page, file);
  const tile = page.getByTestId("file-tile");
  await expect(tile).toHaveAttribute("data-state", "chosen");
  await expect(tile).not.toContainText("JPEG");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect
    .poll(async () => [
      ...(await board.sql`select filename,sha256 from public.artefact_versions where workspace_id=${board.id}`),
    ])
    .toEqual([
      {
        filename: file.name,
        sha256: createHash("sha256").update(file.buffer).digest("hex"),
      },
    ]);
});

test("[control:photo-before-phone] on a narrow screen the reason and Remove are reachable after choosing a camera photo", async ({
  board,
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 360, height: 700 },
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
  });
  try {
    const page = await context.newPage();
    await board.bob.login(page);
    const calls = uploads(page);
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Take a photo" }).tap();
    await (await chooser).setFiles(PRIVATE);
    const tile = page.getByTestId("file-tile");
    await expect(tile).toContainText(FOUND);
    const remove = tile.getByRole("button", { name: "Remove delivery.jpg" });
    await expect(remove).toBeInViewport();
    await expect(
      page.getByRole("button", { name: "Send message", exact: true }),
    ).toBeDisabled();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(360);
    await assertZeroAxeViolations(page, "a refused camera photo in a chat");
    await remove.tap();
    await expect(tile).toHaveCount(0);
    expect(calls).toEqual([]);
  } finally {
    await closeContext(context);
  }
});
