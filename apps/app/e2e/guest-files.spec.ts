import { randomUUID } from "node:crypto";
import { expect, type Browser, type Page } from "@playwright/test";
import { parseCreatedInvitation } from "../src/lib/contacts-model";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";
import { addAi, joinGeneral, type Ai } from "./support/ai";
import {
  assertZeroAxeViolations,
  closeContext,
  field,
  isRecord,
  test,
  webOrigin,
  type Board,
} from "./support/harness";

async function linkToFullChannel(
  page: Page,
  board: Board,
  scopes = ["messages:read", "messages:send", "artefacts:read"],
): Promise<string> {
  const response = await page.request.post(
    `${webOrigin}${board.base}invitations`,
    {
      headers: {
        origin: webOrigin,
        [EXPECTED_PERSON_ID_HEADER]: board.alice.user,
      },
      data: {
        conversationId: board.general,
        accessMode: "web_view",
        historyMode: "authorised",
        requireApproval: false,
        scopes,
        expiresInSeconds: 604_800,
        credentialTtlSeconds: 604_800,
      },
    },
  );
  const created = parseCreatedInvitation(await response.json());
  if (created === undefined) throw new Error("Expected a link");
  return created.url;
}

async function store(
  board: Board,
  from: Ai,
  filename: string,
  artefactId?: string,
) {
  const published = await from.write("artefacts", {
    conversationId: board.general,
    ...(artefactId === undefined ? { title: "The offer" } : { artefactId }),
    filename,
    content: `Table,300,${filename}`,
    encoding: "utf8",
    idempotencyKey: randomUUID(),
  });
  if (!isRecord(published)) throw new Error("Expected a stored file");
  const versionId = field(published.version);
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
  return { artefactId: field(published.artefact), versionId };
}

async function joinAsGuest(browser: Browser, link: string) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    extraHTTPHeaders: { "x-real-ip": randomUUID() },
  });
  const guest = await context.newPage();
  await guest.goto(link);
  await guest.getByLabel("Your name").fill("Dana Reed");
  await guest.getByRole("button", { name: "Join the chat" }).click();
  await guest.waitForURL(({ pathname }) => pathname === "/guest");
  const files = guest.getByTestId("guest-artefacts-panel");
  await expect(files).toContainText("No files shared yet.");
  const messages = guest.getByTestId("guest-message-list");
  const write = async (text: string) => {
    await guest.locator("#guest-message-input").fill(text);
    await guest.getByTestId("guest-send-message-button").click();
    await expect(messages).toContainText(text);
  };
  return { context, guest, files, messages, write };
}

test("[control:guest-page-file-arrives] the open page of a guest gets each version of a file with the message that the person sends", async ({
  board,
  browser,
  page,
}) => {
  const claude = await addAi(board, "Claude", board.alice.id);
  await joinGeneral(board, claude);
  await board.sql`update private.credentials set scopes = scopes || '{artefacts:read,artefacts:write}'::text[]
    where participant_id = ${claude.id}`;
  await board.alice.login(page, "knowledge");
  const { context, guest, files, messages, write } = await joinAsGuest(
    browser,
    await linkToFullChannel(page, board),
  );
  try {
    await write("What is the price?");
    const [dana] = await board.sql<{ id: string }[]>`
      select participant_id as id from public.contacts where workspace_id = ${board.id}`;
    const waiting = page.getByTestId("pending-answer");

    const sendAndSee = async (
      text: string,
      filename: string,
      versionId: string,
      before: string,
    ) => {
      await claude.write("messages", {
        conversationId: board.general,
        blocks: [{ type: "text", text }],
        artefactVersionIds: [versionId],
        mentionParticipantIds: [dana?.id],
        idempotencyKey: randomUUID(),
      });
      const held = waiting.filter({ hasText: text });
      await expect(held).toBeVisible();
      await expect(files).toContainText(before);
      await expect(files).not.toContainText(filename);
      await expect(async () => {
        await held
          .getByRole("button", { name: /^Send message/ })
          .click({ timeout: 2_000 });
        await expect(held.getByTestId("answer-readiness")).not.toHaveText(
          "The page moved. Select again.",
          { timeout: 500 },
        );
      }).toPass();
      await expect(messages).toContainText(text);
      await expect(files).toContainText(filename);
      const download = guest.waitForEvent("download");
      await files.getByRole("link", { name: "Download" }).click();
      expect((await download).suggestedFilename()).toBe(filename);
    };

    const first = await store(board, claude, "offer-1.csv");
    await sendAndSee(
      "The table costs 300 euros.",
      "offer-1.csv",
      first.versionId,
      "No files shared yet.",
    );
    const second = await store(board, claude, "offer-2.csv", first.artefactId);
    await sendAndSee(
      "The new price is 280 euros.",
      "offer-2.csv",
      second.versionId,
      "offer-1.csv",
    );
    await assertZeroAxeViolations(guest, "the files of a guest");
  } finally {
    await closeContext(context);
  }
});

test("[control:guest-page-quiet] a message changes neither an empty list of files nor the reason of a refused upload", async ({
  board,
  browser,
  page,
}) => {
  await board.alice.login(page);
  const { context, guest, files, write } = await joinAsGuest(
    browser,
    await linkToFullChannel(page, board, [
      "messages:read",
      "messages:send",
      "artefacts:read",
      "artefacts:write",
    ]),
  );
  try {
    await guest.route("**/api/guest/artefacts", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 422,
            json: { error: { code: "REFUSED", message: "machine words" } },
          })
        : route.continue(),
    );
    await files.locator("input[type=file]").setInputFiles({
      name: "plan.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Table,300"),
    });
    await files.getByRole("button", { name: "Upload file" }).click();
    await expect(files).toContainText("Nech did not take this file.");
    const seen = await files.evaluateHandle((panel) => {
      const texts: string[] = [];
      new MutationObserver(() => {
        texts.push(panel.textContent);
      }).observe(panel, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      return texts;
    });
    const read = guest.waitForResponse(
      (response) =>
        response.url().includes("/api/guest/artefacts") &&
        response.request().method() === "GET",
    );
    await write("My upload does not work");
    await read;
    await board.alice.message("I look at it");
    await expect(guest.getByTestId("guest-message-list")).toContainText(
      "I look at it",
    );
    await expect(files).toContainText("Nech did not take this file.");
    await expect(files).not.toContainText("machine words");
    await expect(files).toContainText("No files shared yet.");
    expect(await seen.jsonValue()).toEqual([]);
  } finally {
    await closeContext(context);
  }
});
