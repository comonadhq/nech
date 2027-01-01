import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  choose,
  openWorkspacePage,
  signOut,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import { photoOf, PLACE_MARK } from "./support/photo";

const BYTES = "**/v1/artefacts/upload-address";
const FILM = {
  name: "workshop.mp4",
  mimeType: "application/octet-stream",
  buffer: Buffer.alloc(5_000_000, "the workshop of today "),
};
const OFFER = {
  name: "offer-lisbon.txt",
  mimeType: "text/plain",
  buffer: Buffer.from("Twelve tables for May\n"),
};

const tileOf = (page: Page) => page.getByTestId("file-tile").first();
const percentOf = (page: Page) => page.getByTestId("file-tile-percent");
const uploadOf = (page: Page) =>
  page.getByRole("button", { name: "Upload a file", exact: true });
const stopOf = (page: Page) =>
  page.getByRole("button", { name: "Stop", exact: true });
const titleOf = (page: Page) => page.getByLabel("Title (optional)");
const listOf = (page: Page) => page.getByTestId("artefact-list-item");
const detailOf = (page: Page) => page.getByTestId("artefact-detail");
const formOf = (page: Page) =>
  page.getByRole("form", { name: "Upload a file" });
const fileInputOf = (page: Page) =>
  page.locator('#artefact-file-input input[type="file"]');

async function openLibrary(page: Page, board: Board): Promise<void> {
  await page.goto(`${board.url}artefacts`);
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  if (!(await formOf(page).isVisible()))
    await page
      .getByRole("button", { name: "Upload file", exact: true })
      .click();
  await choose(page, "Chat", "#general");
}

async function listen(page: Page): Promise<() => Promise<readonly string[]>> {
  await page.evaluate(() => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    new MutationObserver((changes) => {
      for (const { target } of changes) {
        const element =
          target instanceof Element ? target : target.parentElement;
        const region = element?.closest("[aria-live]");
        const text = region?.textContent?.trim() ?? "";
        if (text !== "" && heard.at(-1) !== text) heard.push(text);
      }
    }).observe(document.body, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  return () =>
    page.evaluate(() =>
      "heard" in window && Array.isArray(window.heard)
        ? window.heard.map(String)
        : [],
    );
}

async function makeSlow(page: Page, bytesInOneSecond: number): Promise<void> {
  const line = await page.context().newCDPSession(page);
  await line.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: bytesInOneSecond,
  });
}

const filesOf = (board: Board) => board.sql<
  { title: string; size: number; isBack: boolean }[]
>`
  select a.title, v.size_bytes::int as size, a.revoked_at is not null as "isBack"
  from public.artefacts a join public.artefact_versions v on v.artefact_id = a.id
  where a.workspace_id = ${board.id} order by a.created_at`;
const openUploadsOf = async (board: Board) => {
  const rows = await board.sql`select id from private.upload_addresses
    where workspace_id = ${board.id} and closed_at is null and used_version_id is null and expires_at > now()`;
  return rows.length;
};

test("[control:library-e2e-send] a film shows its percent, goes on while the person looks at a different page, and is open at the end", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await openLibrary(page, board);
  await makeSlow(page, 150_000);
  await fileInputOf(page).setInputFiles(FILM);
  await expect(tileOf(page)).toHaveText("workshop.mp45 MB");
  await titleOf(page).fill("Workshop Lisbon, day 2");
  await page.getByLabel("Description (optional)").fill("The film of the group");
  await uploadOf(page).click();
  await expect(tileOf(page)).toContainText(/5 MB, [1-9]\d? %/);
  await expect(titleOf(page)).not.toBeEditable();
  await expect(
    page.getByRole("button", { name: "Uploading..." }),
  ).toBeDisabled();
  await assertZeroAxeViolations(page, "a film on its way into the Library");
  await openWorkspacePage(page, "Library", "Memory");
  await expect(tileOf(page)).toHaveCount(0);
  await openWorkspacePage(page, "Library", "Artefacts");
  await expect(tileOf(page)).toContainText(/5 MB, [1-9]\d? %/);
  await expect(titleOf(page)).toHaveValue("Workshop Lisbon, day 2");
  await makeSlow(page, -1);
  await expect(
    formOf(page).getByText("workshop.mp4 arrived in #general."),
  ).toBeVisible({
    timeout: 45_000,
  });
  await expect(tileOf(page)).toHaveCount(0);
  await expect(titleOf(page)).toHaveValue("");
  await expect(listOf(page)).toHaveCount(1);
  await expect(detailOf(page)).toHaveCount(0);
  await formOf(page).getByRole("button", { name: "Open" }).click();
  await expect(detailOf(page)).toBeVisible();
  await expect(page.getByText("The film of the group")).toBeVisible();
  expect(await filesOf(board)).toEqual([
    {
      title: "Workshop Lisbon, day 2",
      size: FILM.buffer.length,
      isBack: false,
    },
  ]);
});

test("[control:library-e2e-stop] Stop leaves the texts and no file, and the next press sends it one time", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await openLibrary(page, board);
  await makeSlow(page, 200_000);
  await fileInputOf(page).setInputFiles(FILM);
  await titleOf(page).fill("Workshop Lisbon, day 2");
  await uploadOf(page).click();
  await expect(percentOf(page)).toBeVisible();
  const ended = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/v1/artefacts/upload-address"),
  );
  await stopOf(page).click();
  await ended;
  await expect(tileOf(page)).toHaveText("workshop.mp45 MB");
  await expect(titleOf(page)).toHaveValue("Workshop Lisbon, day 2");
  await expect.poll(() => openUploadsOf(board)).toBe(0);
  expect(await filesOf(board)).toEqual([]);
  await makeSlow(page, -1);
  await uploadOf(page).click();
  await expect(
    formOf(page).getByText("workshop.mp4 arrived in #general."),
  ).toBeVisible({
    timeout: 45_000,
  });
  expect(await filesOf(board)).toHaveLength(1);
});

test("[control:library-e2e-stop-late] a film that arrived before Stop is named, and nothing takes it back", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await openLibrary(page, board);
  const isThere = Promise.withResolvers<void>();
  await page.route(BYTES, async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    await route.fetch();
    isThere.resolve();
  });
  await fileInputOf(page).setInputFiles(FILM);
  await uploadOf(page).click();
  await isThere.promise;
  await stopOf(page).click();
  await expect(
    formOf(page).getByText(
      "Stop came too late. workshop.mp4 arrived in #general.",
    ),
  ).toBeVisible({ timeout: 20_000 });
  await expect(listOf(page)).toHaveCount(1);
  expect(await filesOf(board)).toMatchObject([{ isBack: false }]);
});

test("[control:library-e2e-unknown] after a lost answer the form is closed, and Try again finds the first file and makes no second one", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await openLibrary(page, board);
  await page.route("**/api/workspaces/*/artefacts", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fetch();
    return route.abort("connectionreset");
  });
  await fileInputOf(page).setInputFiles(OFFER);
  await uploadOf(page).click();
  await expect(tileOf(page)).toHaveText(
    "offer-lisbon.txtNech does not know if this file arrived. It is safe to try again",
  );
  await expect(titleOf(page)).not.toBeEditable();
  await assertZeroAxeViolations(page, "a file with no known end");
  await page.unroute("**/api/workspaces/*/artefacts");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    formOf(page).getByText("offer-lisbon.txt arrived in #general."),
  ).toBeVisible();
  expect(await filesOf(board)).toMatchObject([{ title: "offer-lisbon.txt" }]);
});

test("[control:library-e2e-gone-chat] Try again also answers when the chat left the list after a lost answer", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await openLibrary(page, board);
  await page.route("**/api/workspaces/*/artefacts", (route) =>
    route.request().method() === "POST"
      ? route.abort("connectionreset")
      : route.fallback(),
  );
  await fileInputOf(page).setInputFiles(OFFER);
  await uploadOf(page).click();
  const again = page.getByRole("button", { name: "Try again" });
  await expect(again).toBeEnabled();
  await page.unroute("**/api/workspaces/*/artefacts");
  await board.sql`update public.conversations set archived_at = now() where id = ${board.general}`;
  await openWorkspacePage(page, "Library", "Memory");
  await openWorkspacePage(page, "Library", "Artefacts");
  const chat = page.getByRole("combobox", { name: "Chat", exact: true });
  await expect(chat).toHaveText("#general");
  await again.click();
  await expect(tileOf(page)).toHaveText(
    "offer-lisbon.txtThis channel is archived, so nobody can send a file there",
  );
  await expect(chat).toHaveText("Select a chat");
  await expect(uploadOf(page)).toHaveAccessibleDescription(
    "Choose a chat first.",
  );
  expect(await filesOf(board)).toEqual([]);
});

test("[control:library-e2e-return] a film that arrived while the person looked at a different page is named and in the list, and unsent texts are still there", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await openLibrary(page, board);
  await expect(listOf(page)).toHaveCount(0);
  await makeSlow(page, 1_500_000);
  await fileInputOf(page).setInputFiles(FILM);
  await uploadOf(page).click();
  await expect(percentOf(page)).toBeVisible();
  await openWorkspacePage(page, "Library", "Memory");
  await expect.poll(() => filesOf(board), { timeout: 30_000 }).toHaveLength(1);
  await page.waitForTimeout(1_000);
  await openWorkspacePage(page, "Library", "Artefacts");
  await expect(
    formOf(page).getByText("workshop.mp4 arrived in #general."),
  ).toBeVisible();
  await expect(listOf(page)).toHaveCount(1);
  await choose(page, "Chat", "#general");
  await fileInputOf(page).setInputFiles(OFFER);
  await titleOf(page).fill("Offer for Lisbon");
  await openWorkspacePage(page, "Library", "Memory");
  await openWorkspacePage(page, "Library", "Artefacts");
  await expect(titleOf(page)).toHaveValue("Offer for Lisbon");
  await expect(tileOf(page)).toContainText("offer-lisbon.txt");
  await expect(
    page.getByRole("combobox", { name: "Chat", exact: true }),
  ).toHaveText("#general");
});

test("[control:library-e2e-open-phone] on a phone, Open brings the details into view and gives them the focus, also a second time", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  for (const [index, name] of ["one", "two", "three", "four"].entries())
    await board.bob.write("artefacts", {
      conversationId: board.general,
      title: `Offer ${name}`,
      filename: `offer-${index}.txt`,
      content: "Twelve tables",
      encoding: "utf8",
    });
  await page.setViewportSize({ width: 390, height: 844 });
  await openLibrary(page, board);
  await expect(listOf(page)).toHaveCount(4);
  await fileInputOf(page).setInputFiles(OFFER);
  await uploadOf(page).click();
  const details = page.getByRole("region", {
    name: "Selected artefact details",
  });
  const open = formOf(page).getByRole("button", { name: "Open" });
  await expect(open).toBeVisible();
  await expect(details).not.toBeInViewport();
  for (const turn of [1, 2]) {
    await open.click();
    await expect(details, `press ${turn}`).toBeFocused();
    await expect(
      details.getByRole("heading", { name: "offer-lisbon.txt" }),
      `press ${turn}`,
    ).toBeVisible();
    const top = (await details.boundingBox())?.y ?? NaN;
    expect(top, `press ${turn}`).toBeGreaterThanOrEqual(48);
    expect(top, `press ${turn}`).toBeLessThan(422);
    await expect(open).not.toBeInViewport();
  }
});

test("[control:library-e2e-elsewhere] an upload that fails while the person is on a different page says so there, and Open leads to the file", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await openLibrary(page, board);
  const isHeld = Promise.withResolvers<void>();
  await page.route("**/api/workspaces/*/artefacts", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await isHeld.promise;
    return route.abort("connectionreset");
  });
  const note = page.getByText("Look at your upload to #general");
  await fileInputOf(page).setInputFiles(OFFER);
  await uploadOf(page).click();
  await openWorkspacePage(page, "Library", "Memory");
  isHeld.resolve();
  await expect(note).toBeVisible();
  await expect(
    page
      .getByText(
        "offer-lisbon.txt: Nech does not know if this file arrived. It is safe to try again.",
      )
      .first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByRole("button", { name: "Try again" })).toBeEnabled();
  await expect(note).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(tileOf(page)).toHaveAttribute("data-state", "refused");
  await expect(note).toHaveCount(0);
});

test("[control:library-e2e-closed] the button says what is missing, no chat is chosen before the person chooses one, and a chat that they come from is", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${board.url}artefacts`);
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  await page.getByRole("button", { name: "Upload file", exact: true }).click();
  const chat = page.getByRole("combobox", { name: "Chat", exact: true });
  const says = (words: string) =>
    expect(uploadOf(page)).toHaveAccessibleDescription(words);
  await expect(chat).toHaveText("Select a chat");
  await expect(uploadOf(page)).toBeDisabled();
  await says("Choose a chat and a file first.");
  const heard = await listen(page);
  const name = `${"harbour".repeat(33)}.bmp`;
  const bitmap = {
    name,
    mimeType: "image/bmp",
    buffer: Buffer.alloc(4_100_000, "BM"),
  };
  await fileInputOf(page).setInputFiles(bitmap);
  await expect
    .poll(async () => (await heard())[0])
    .toContain(`${name}: 4.1 MB`);
  await says("Choose a chat first.");
  await choose(page, "Chat", "#general");
  await says("Choose a different file first.");
  await tileOf(page)
    .getByRole("button", { name: /^Remove/ })
    .click();
  await says("Choose a file first.");
  await expect(formOf(page)).toBeFocused();
  await fileInputOf(page).setInputFiles(bitmap);
  await expect(tileOf(page)).toHaveAttribute("data-state", "refused");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.goto(`${board.url}artefacts?conversationId=${board.general}`);
  await page.getByRole("button", { name: "Upload file", exact: true }).click();
  await expect(chat).toHaveText("#general");
  await says("Choose a file first.");
});

test("[control:library-e2e-keyboard] with the keyboard, Enter starts the film, a second Enter after Stop starts nothing, and a screen reader hears each end", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await openLibrary(page, board);
  const heard = await listen(page);
  await makeSlow(page, 200_000);
  await fileInputOf(page).setInputFiles(FILM);
  await titleOf(page).fill("Workshop Lisbon");
  const [isReady, isOnItsWay, isStopped] = [
    "workshop.mp4 is ready to upload.",
    "workshop.mp4 is on its way.",
    "The upload of workshop.mp4 stopped.",
  ];
  await expect.poll(heard).toEqual([isReady]);
  await page.keyboard.press("Enter");
  await expect(percentOf(page)).toBeVisible();
  await expect(titleOf(page)).toBeFocused();
  await expect.poll(heard).toEqual([isReady, isOnItsWay]);
  await stopOf(page).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(formOf(page)).toBeFocused();
  await expect(tileOf(page)).toHaveText("workshop.mp45 MB");
  await page.keyboard.press("Enter");
  await expect(stopOf(page)).toHaveCount(0);
  await expect.poll(heard).toEqual([isReady, isOnItsWay, isStopped]);
});

test("[control:library-e2e-row] a film for the Library waits behind a film of a chat, and Stop works while it waits", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await makeSlow(page, 200_000);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this device" }).click();
  await (await chooser).setFiles(FILM);
  await page
    .getByRole("textbox", { name: "Message #general" })
    .fill("The film of today");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(percentOf(page)).toBeVisible();
  await openWorkspacePage(page, "Library", "Artefacts");
  await choose(page, "Chat", "#general");
  await fileInputOf(page).setInputFiles({ ...FILM, name: "second.mp4" });
  await uploadOf(page).click();
  await expect(tileOf(page)).toHaveText("second.mp45 MB, waits");
  expect(await openUploadsOf(board)).toBe(1);
  await stopOf(page).click();
  await expect(tileOf(page)).toHaveText("second.mp45 MB");
  await expect(uploadOf(page)).toBeEnabled();
  expect(await openUploadsOf(board)).toBe(1);
  expect(await filesOf(board)).toEqual([]);
});

test("[control:library-e2e-sign-out] a sign-out names the film on its way and ends it", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await openLibrary(page, board);
  await makeSlow(page, 200_000);
  await fileInputOf(page).setInputFiles(FILM);
  await uploadOf(page).click();
  await expect(percentOf(page)).toBeVisible();
  await signOut(page);
  const question = page.getByTestId("sign-out-question");
  await expect(question).toContainText(
    "Library in Board “workshop.mp4” is still on its way. Nech will try to stop the upload.",
  );
  await question.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL(/\/login/, { timeout: 10_000 });
  expect(await openUploadsOf(board)).toBe(0);
  expect(await filesOf(board)).toEqual([]);
});

test("[control:library-e2e-broken] a broken line shows its reason, and the same button sends the film again", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await openLibrary(page, board);
  await page.route(BYTES, (route) =>
    route.request().method() === "PUT"
      ? route.abort("connectionreset")
      : route.fallback(),
  );
  await fileInputOf(page).setInputFiles(FILM);
  await uploadOf(page).click();
  await expect(tileOf(page)).toHaveText(
    "workshop.mp4The connection broke. Try again",
    { timeout: 30_000 },
  );
  await page.unroute(BYTES);
  await uploadOf(page).click();
  await expect(
    formOf(page).getByText("workshop.mp4 arrived in #general."),
  ).toBeVisible({
    timeout: 45_000,
  });
  expect(await filesOf(board)).toHaveLength(1);
});

test("[control:library-e2e-original] a large photo stays the original without its place, and a chat shows a small picture of it", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  const photo = await photoOf(page, 3600, 2400);
  expect(photo.length).toBeGreaterThan(4_000_000);
  expect(photo.includes(PLACE_MARK)).toBe(true);
  await openLibrary(page, board);
  await fileInputOf(page).setInputFiles({
    name: "harbour.jpg",
    mimeType: "image/jpeg",
    buffer: photo,
  });
  await expect(tileOf(page)).toContainText("harbour.jpg");
  await expect(tileOf(page)).not.toContainText("JPEG");
  await uploadOf(page).click();
  await expect(
    formOf(page).getByText("harbour.jpg arrived in #general."),
  ).toBeVisible({
    timeout: 45_000,
  });
  const [stored] = await board.sql<
    { id: string; width: number; height: number; bytes: number }[]
  >`
    select artefact_id as id, picture_width as width, picture_height as height, size_bytes::int as bytes
    from public.artefact_versions where workspace_id = ${board.id}`;
  expect(stored).toMatchObject({ width: 2400, height: 3600 });
  expect(stored?.bytes).toBeGreaterThan(photo.length - 1_000);
  const download = () =>
    page.request.get(
      `${webOrigin}${board.base}artefacts/${stored?.id}/download`,
    );
  await expect
    .poll(async () => (await download()).status(), { timeout: 20_000 })
    .toBe(200);
  const original = await (await download()).body();
  expect(original.length).toBe(stored?.bytes ?? 0);
  expect(original.includes(PLACE_MARK)).toBe(false);

  const start = Promise.withResolvers<void>();
  await page.route("**/picture?*size=chat", async (route) => {
    await start.promise;
    await route.continue();
  });
  const detail = detailOf(page);
  const preview = detail.getByRole("button", { name: "Open harbour.jpg" });
  const thumb = preview.locator("img");
  await page.goto(`${board.url}artefacts?artefactId=${stored?.id}`, {
    waitUntil: "domcontentloaded",
  });
  try {
    await expect(preview).toBeVisible();
    await preview.scrollIntoViewIfNeeded();
    const before = await preview.boundingBox();
    expect(before?.height).toBeGreaterThan(200);
    await expect(thumb).toHaveJSProperty("naturalWidth", 0);
    start.resolve();
    await expect(thumb).toHaveJSProperty("naturalWidth", 683);
    await expect(thumb).toHaveJSProperty("naturalHeight", 1024);
    expect(await preview.boundingBox()).toEqual(before);
  } finally {
    start.resolve();
  }
  await preview.click();
  const dialog = page.getByRole("dialog", { name: "harbour.jpg" });
  await expect(dialog.getByTestId("large-picture")).toHaveJSProperty(
    "naturalHeight",
    2048,
  );
  await expect(dialog.getByText("Inspect")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(preview).toBeFocused();

  await page.goto(`${board.url}channels/general`);
  await page.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this chat" }).click();
  await page.getByTestId("attach-artefact-chip").click();
  await page
    .getByRole("textbox", { name: "Message #general" })
    .fill("The harbour in the evening");
  await page.getByRole("button", { name: "Send message" }).click();
  const picture = page
    .getByTestId("message-item")
    .filter({ hasText: "The harbour in the evening" })
    .locator("img");
  await expect
    .poll(
      () =>
        picture.evaluateAll((all) =>
          all.map((image) =>
            image instanceof HTMLImageElement
              ? [image.naturalWidth, image.naturalHeight]
              : [],
          ),
        ),
      { timeout: 20_000 },
    )
    .toEqual([[683, 1024]]);
});
