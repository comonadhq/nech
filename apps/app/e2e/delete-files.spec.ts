import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  closeContext,
  field,
  holdLateClickGuard,
  isRecord,
  PLACE_IS_STEADY_MS,
  press,
  signInPasswordToken,
  test,
  webOrigin,
  type Board,
} from "./support/harness";

const API_ORIGIN = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";
const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

interface SharedFile {
  readonly artefactId: string;
  readonly versionId: string;
}

async function share(
  board: Board,
  { email, password }: Board["alice"],
  name: string,
): Promise<SharedFile> {
  const form = new FormData();
  form.append(
    "file",
    new Blob([Buffer.from(PIXEL, "base64")], { type: "image/png" }),
    name,
  );
  form.append("conversationId", board.general);
  form.append("title", name);
  form.append("idempotencyKey", randomUUID());
  const uploaded = await fetch(`${API_ORIGIN}/v1/artefacts/upload`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${await signInPasswordToken(email, password)}`,
      "x-nech-workspace-id": board.id,
    },
    body: form,
  });
  expect(uploaded.status).toBe(201);
  const body: unknown = await uploaded.json();
  if (!isRecord(body)) throw new Error("expected an uploaded file");
  const versionId = field(body.version);
  await expect
    .poll(
      async () => {
        const [row] = await board.sql<{ status: string }[]>`
        select scan_status as status from public.artefact_versions where id = ${versionId}`;
        return row?.status;
      },
      { timeout: 40_000 },
    )
    .toBe("clean");
  return { artefactId: field(body.artefact), versionId };
}

const sendWith = (
  board: Board,
  person: Board["alice"],
  text: string,
  files: readonly SharedFile[],
) =>
  person.write("messages", {
    conversationId: board.general,
    blocks: [{ type: "text", text }],
    artefactVersionIds: files.map(({ versionId }) => versionId),
  });

const messageWith = (page: Page, text: string) =>
  page.getByTestId("message-item").filter({ hasText: text });
const dialogOf = (page: Page) => page.getByTestId("delete-files-dialog");
const linesOf = (page: Page) => dialogOf(page).getByRole("listitem");
const buttonOf = (page: Page, name: string) =>
  dialogOf(page).getByRole("button", { name, exact: true });

async function deleteByApi(
  board: Board,
  { email, password }: Board["alice"],
  message: unknown,
): Promise<void> {
  const deletion = await fetch(
    `${API_ORIGIN}/v1/messages?conversationId=${board.general}&messageId=${field(message)}`,
    {
      method: "DELETE",
      headers: {
        authorization: `Bearer ${await signInPasswordToken(email, password)}`,
        "x-nech-workspace-id": board.id,
      },
    },
  );
  expect(deletion.status).toBe(200);
}

async function askToDelete(page: Page, text: string): Promise<void> {
  const message = messageWith(page, text);
  await message.hover();
  await message.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialogOf(page)).toBeVisible();
}

const openFile = (board: Board, page: Page, { artefactId }: SharedFile) =>
  page.request
    .get(`${webOrigin}${board.base}artefacts/${artefactId}/download`)
    .then((response) => response.status());

function listenForDeletions(page: Page): readonly string[] {
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "DELETE") return;
    calls.push(
      new URL(request.url()).searchParams.get("deleteFiles") ?? "no word",
    );
  });
  return calls;
}

test("[control:message-files-e2e-delete] the own photo goes for everybody, and the file of a different message stays with its reason", async ({
  board,
  browser,
  page,
}) => {
  const photo = await share(board, board.bob, "roof.png");
  const offer = await share(board, board.bob, "offer.png");
  await sendWith(board, board.bob, "The offer for the garden", [offer]);
  await sendWith(board, board.bob, "The roof and the offer", [photo, offer]);
  const context = await browser.newContext();
  try {
    const pageOfAlice = await context.newPage();
    await board.alice.login(pageOfAlice);
    expect(await openFile(board, pageOfAlice, photo)).toBe(200);

    await board.bob.login(page);
    const deletions = listenForDeletions(page);
    await askToDelete(page, "The roof and the offer");
    await expect(linesOf(page)).toHaveText([
      "roof.png goes away too, for everybody.",
      "offer.png stays, because a different message has it too.",
    ]);
    await expect(buttonOf(page, "Delete the file too")).toBeFocused();
    await assertZeroAxeViolations(page, "the question about the files");
    const deleteToo = buttonOf(page, "Delete the file too");
    await expect(deleteToo).toBeEnabled();
    await page.waitForTimeout(PLACE_IS_STEADY_MS);
    await deleteToo.dblclick();
    await expect(dialogOf(page)).toHaveCount(0);
    await expect(page.getByTestId("deleted-tombstone")).toHaveCount(1);
    expect(deletions).toEqual(["true"]);

    await expect(pageOfAlice.getByTestId("deleted-tombstone")).toHaveCount(1);
    expect(await openFile(board, pageOfAlice, photo)).toBe(409);
    expect(await openFile(board, pageOfAlice, offer)).toBe(200);
  } finally {
    await closeContext(context);
  }
});

test("[control:message-files-e2e-delete-keep] on a phone, Keep the file deletes only the message", async ({
  board,
  browser,
}) => {
  const photo = await share(board, board.bob, "roof.png");
  await sendWith(board, board.bob, "The roof", [photo]);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
  });
  try {
    const page = await context.newPage();
    await board.bob.login(page);
    const deletions = listenForDeletions(page);
    const message = messageWith(page, "The roof");
    const start = message.getByRole("button", { name: "Delete", exact: true });
    await start.tap();
    await expect(linesOf(page)).toHaveText([
      "roof.png goes away too, for everybody.",
    ]);
    await assertZeroAxeViolations(page, "the question on a phone");
    await buttonOf(page, "Cancel").tap();
    await expect(dialogOf(page)).toHaveCount(0);
    await expect(start).toBeFocused();

    await start.tap();
    await press(buttonOf(page, "Keep the file"));
    await expect(page.getByTestId("deleted-tombstone")).toHaveCount(1);
    await expect(dialogOf(page)).toHaveCount(0);
    expect(deletions).toEqual(["no word"]);
    expect(await openFile(board, page, photo)).toBe(200);
  } finally {
    await closeContext(context);
  }
});

test("[control:message-files-e2e-delete-moderator] who deletes the message of somebody else reads who can take back its file", async ({
  board,
  browser,
  page,
}) => {
  const photo = await share(board, board.alice, "roof.png");
  await sendWith(board, board.alice, "The roof of Alice", [photo]);
  await board.sql`update public.conversation_members set role = 'owner'
    where conversation_id = ${board.general} and participant_id = ${board.bob.id}`;
  await board.bob.login(page);
  await askToDelete(page, "The roof of Alice");
  await expect(linesOf(page)).toHaveText([
    "roof.png stays, because Alice Owner uploaded it.",
  ]);
  await expect(dialogOf(page)).toContainText(
    "A workspace owner or an admin can take it back in the Library.",
  );
  await expect(dialogOf(page).getByRole("link")).toHaveCount(0);
  await press(buttonOf(page, "Delete the message"));
  await expect(page.getByTestId("deleted-tombstone")).toHaveCount(1);
  expect(await openFile(board, page, photo)).toBe(200);

  const invoice = await share(board, board.bob, "invoice.png");
  await sendWith(board, board.bob, "The invoice of Bob", [invoice]);
  const context = await browser.newContext();
  try {
    const pageOfAlice = await context.newPage();
    await board.alice.login(pageOfAlice);
    await askToDelete(pageOfAlice, "The invoice of Bob");
    await dialogOf(pageOfAlice)
      .getByRole("link", { name: "Take it back in the Library invoice.png" })
      .click();
    await pageOfAlice.waitForURL(
      `${board.url}artefacts?artefactId=${invoice.artefactId}`,
    );
    const details = pageOfAlice.getByRole("region", {
      name: "Selected artefact details",
    });
    await expect(details).toContainText("invoice.png");
    await expect(
      details.getByRole("button", { name: "Admin revoke artefact" }),
    ).toBeVisible();
  } finally {
    await closeContext(context);
  }
});

test("redacting a data card closes the file dialog and removes Delete", async ({
  board,
  page,
}) => {
  const photo = await share(board, board.bob, "desk.png");
  const id = field(
    await board.bob.write("messages", {
      conversationId: board.general,
      blocks: [{ type: "data", title: "Desk quote", data: { total: 120 } }],
      artefactVersionIds: [photo.versionId],
    }),
  );
  await board.bob.login(page);
  await askToDelete(page, "Desk quote");
  await expect(buttonOf(page, "Delete the file too")).toBeEnabled();
  await board.alice.api(`messages/${id}/redact`, {
    messageId: id,
    reason: "confidential",
  });
  const row = page
    .getByTestId("message-item")
    .and(page.locator(`[data-message-id="${id}"]`));
  await expect(row).toContainText("Content redacted");
  await expect(dialogOf(page)).toHaveCount(0);
  await expect(
    row.getByRole("button", { name: "Delete", exact: true }),
  ).toHaveCount(0);
});

test("[control:message-files-e2e-delete-meanwhile] the question stays while the chat moves, and it says when the message is deleted already", async ({
  board,
  page,
}) => {
  const photo = await share(board, board.bob, "roof.png");
  const roof = await sendWith(board, board.bob, "The roof", [photo]);
  await board.bob.login(page);
  const deletions = listenForDeletions(page);
  await page.route(
    "**/messages/deletion?*",
    (route) =>
      route.fulfill({
        status: 404,
        json: { error: { code: "NOT_FOUND", message: "machine words" } },
      }),
    { times: 1 },
  );
  await askToDelete(page, "The roof");
  await expect(dialogOf(page)).toContainText(
    "Nech could not look up the files.",
  );
  await expect(
    buttonOf(page, "Delete the message and keep the file"),
  ).toBeEnabled();
  await buttonOf(page, "Try again").click();
  await expect(linesOf(page)).toHaveText([
    "roof.png goes away too, for everybody.",
  ]);
  await expect(buttonOf(page, "Delete the file too")).toBeFocused();

  const before = await dialogOf(page).boundingBox();
  await board.alice.message("The garden is ready");
  await expect(messageWith(page, "The garden is ready")).toHaveCount(1);
  expect(await dialogOf(page).boundingBox()).toEqual(before);
  await expect(buttonOf(page, "Delete the file too")).toBeFocused();

  await deleteByApi(board, board.alice, roof);
  await expect(dialogOf(page)).toContainText("This message is deleted already");
  await buttonOf(page, "Close").click();
  await expect(dialogOf(page)).toHaveCount(0);
  await expect(page.getByTestId("deleted-tombstone")).toHaveCount(1);
  expect(deletions).toEqual([]);
});

test("[control:message-files-e2e-delete-changed] ten long names leave the buttons in view on a phone, and a file that gets a new use stays with its reason", async ({
  board,
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const names = Array.from(
    { length: 10 },
    (_, n) => `the-roof-of-the-large-house-in-the-morning-${n + 1}.png`,
  );
  const photos = await Promise.all(
    names.map((name) => share(board, board.bob, name)),
  );
  await sendWith(board, board.bob, "The roof", photos);
  await board.bob.login(page);
  await askToDelete(page, "The roof");
  await expect(linesOf(page)).toHaveText(
    names.map((name) => `${name} goes away too, for everybody.`),
  );
  for (const name of ["Delete the files too", "Keep the files", "Cancel"])
    await expect(buttonOf(page, name)).toBeInViewport({ ratio: 1 });
  await assertZeroAxeViolations(page, "ten files on a phone");

  await sendWith(board, board.alice, "I need this one", photos.slice(2, 3));
  await press(buttonOf(page, "Delete the files too"));
  await expect(dialogOf(page)).toContainText("The message is deleted");
  await expect(linesOf(page)).toHaveText([
    `${names[2]} stays, because a different message has it too.`,
  ]);
  await buttonOf(page, "Close").click();
  const open = await board.sql<{ filename: string }[]>`
    select v.filename from public.artefact_versions v
    join public.artefacts a on a.workspace_id = v.workspace_id and a.id = v.artefact_id
    where v.workspace_id = ${board.id} and a.revoked_at is null`;
  expect(open.map(({ filename }) => filename)).toEqual([names[2]]);
});

test("[control:message-files-e2e-delete-named] a file that the dialog called staying stays, also when its other use ends while the dialog is open", async ({
  board,
  page,
}) => {
  const photo = await share(board, board.bob, "roof.png");
  const contract = await share(board, board.bob, "contract.png");
  const first = await sendWith(board, board.bob, "The first one", [contract]);
  await sendWith(board, board.bob, "The roof and the contract", [
    photo,
    contract,
  ]);
  await board.bob.login(page);
  await askToDelete(page, "The roof and the contract");
  await expect(linesOf(page)).toHaveText([
    "roof.png goes away too, for everybody.",
    "contract.png stays, because a different message has it too.",
  ]);
  await deleteByApi(board, board.bob, first);
  await press(buttonOf(page, "Delete the file too"));
  await expect(dialogOf(page)).toHaveCount(0);
  await expect(page.getByTestId("deleted-tombstone")).toHaveCount(2);
  expect(await openFile(board, page, photo)).toBe(409);
  expect(await openFile(board, page, contract)).toBe(200);
});

test("[control:message-files-e2e-delete-moved] a press on the old place of a button deletes nothing when the look-up ends", async ({
  board,
  browser,
}) => {
  const pages = await Promise.all(
    Array.from({ length: 4 }, (_, n) =>
      share(
        board,
        board.bob,
        `Scan of the signed rent contract for the office in Leeds, page ${n + 1} of 4, final version.png`,
      ),
    ),
  );
  await sendWith(board, board.bob, "The contract", pages);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const page = await context.newPage();
    await board.bob.login(page);
    const deletions = listenForDeletions(page);
    let answer = () => {};
    const isAnswered = new Promise<void>((done) => {
      answer = done;
    });
    await page.route("**/messages/deletion?*", async (route) => {
      await isAnswered;
      await route.continue();
    });
    await askToDelete(page, "The contract");
    const keep = buttonOf(page, "Keep the files");
    await expect(keep).toBeEnabled();
    const place = await keep.boundingBox();
    if (place === null) throw new Error("The button is not on the page");
    const pressed = page.evaluate(
      ({ x, y, width, height }) =>
        new Promise<string>((done) => {
          const watch = new MutationObserver(() => {
            if (document.querySelector('[role="alertdialog"] li') === null)
              return;
            watch.disconnect();
            const target = document
              .elementFromPoint(x + width / 2, y + height / 2)
              ?.closest("button");
            target?.dispatchEvent(
              new MouseEvent("click", { bubbles: true, detail: 1 }),
            );
            done(target?.textContent ?? "no button");
          });
          watch.observe(document.body, { childList: true, subtree: true });
        }),
      place,
    );
    answer();
    expect(await pressed).toBe("Delete the files too");
    await press(buttonOf(page, "Cancel"));
    await expect(dialogOf(page)).toHaveCount(0);
    await expect(messageWith(page, "The contract")).toHaveCount(1);
    expect(deletions).toEqual([]);
  } finally {
    await closeContext(context);
  }
});

test("[control:message-files-e2e-delete-first-moment] in the first moment, no press deletes, and Cancel works", async ({
  board,
  page,
}) => {
  const photo = await share(board, board.bob, "roof.png");
  await sendWith(board, board.bob, "The roof", [photo]);
  await holdLateClickGuard(page);
  await board.bob.login(page);
  const deletions = listenForDeletions(page);
  await askToDelete(page, "The roof");
  await expect(linesOf(page)).toHaveCount(1);
  const deleteToo = buttonOf(page, "Delete the file too");
  await expect(deleteToo).toBeFocused();
  await expect(deleteToo).toHaveAccessibleDescription(
    "The buttons work in a moment.",
  );
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await deleteToo.click({ force: true });
  await buttonOf(page, "Keep the file").click({ force: true });
  await buttonOf(page, "Cancel").click();
  await expect(dialogOf(page)).toHaveCount(0);
  await expect(messageWith(page, "The roof")).toHaveCount(1);
  expect(deletions).toEqual([]);
});

test("[control:message-files-e2e-delete-no-answer] a lost answer gives the buttons back, and the question does not wait for the refresh", async ({
  board,
  page,
}) => {
  const photo = await share(board, board.bob, "roof.png");
  await sendWith(board, board.bob, "The roof", [photo]);
  await page.addInitScript(() => {
    const limit = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => limit(Math.min(ms, 1_000));
  });
  await board.bob.login(page);
  const deletionCall = "**/api/workspaces/*/messages?*";
  await page.route(deletionCall, async (route) => {
    if (route.request().method() !== "DELETE") await route.fallback();
  });
  await askToDelete(page, "The roof");
  await press(buttonOf(page, "Delete the file too"));
  await expect(dialogOf(page)).toContainText(
    "No answer from the server. Check your connection and try again. A second press is safe.",
  );
  await page.unroute(deletionCall);
  await page.route("**/api/workspaces/*/shell?*", () => {});
  await press(buttonOf(page, "Delete the file too"));
  await expect(dialogOf(page)).toHaveCount(0);
  expect(await openFile(board, page, photo)).toBe(409);
});
