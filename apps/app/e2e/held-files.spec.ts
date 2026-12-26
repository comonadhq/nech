import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import {
  addAi,
  answer,
  ask,
  guestAi,
  joinGeneral,
  openDm,
  say,
  type Ai,
} from "./support/ai";
import {
  assertZeroAxeViolations,
  field,
  holdPageData,
  isRecord,
  leaveBeforeSessionEnds,
  PLACE_IS_STEADY_MS,
  press,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import { homeGroup, homeNotice, homeRowLink } from "./support/home";

const PRICE = "What does one chair cost?";
const OFFER = "Can you send me photos of the chairs?";
const FILE_LIST = "**/knowledge/pending-answers/files?*";
const PICTURES = "**/picture?*";

const pane = (page: Page) => page.locator("[data-slot=side-pane]");
const button = (page: Page, name: string) =>
  pane(page).getByRole("button", { name, exact: true });
const readiness = (page: Page) => page.getByTestId("answer-readiness");
const largePicture = (page: Page) => page.getByTestId("large-picture");
const table = (text: string) => Buffer.from(text).toString("base64");

function drawPhoto(page: Page, colour: string): Promise<string> {
  return page.evaluate((fill) => {
    const canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = 600;
    const pen = canvas.getContext("2d");
    if (pen === null) throw new Error("Expected a canvas");
    pen.fillStyle = fill;
    pen.fillRect(0, 0, 900, 600);
    pen.fillStyle = "#ffffff";
    pen.fillRect(250, 150, 400, 300);
    return canvas.toDataURL("image/png").split(",")[1] ?? "";
  }, colour);
}

async function claudeWithFiles(board: Board): Promise<Ai> {
  const claude = await addAi(board, "Claude", board.alice.id);
  await joinGeneral(board, claude);
  await board.sql`update private.credentials
    set scopes = scopes || '{artefacts:read,artefacts:write}'::text[]
    where participant_id = ${claude.id}`;
  return claude;
}

async function store(
  board: Board,
  from: Ai,
  conversationId: string,
  filename: string,
  content: string,
) {
  const published = await from.write("artefacts", {
    conversationId,
    title: filename,
    filename,
    content,
    encoding: "base64",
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

async function openHome(page: Page, board: Board): Promise<void> {
  await page.goto(`${webOrigin}/w/${board.slug}`);
  await expect(page.getByTestId("home-summary")).toBeVisible();
}

async function holdTwoPhotos(page: Page, board: Board) {
  const claude = await claudeWithFiles(board);
  await board.alice.login(page);
  const dana = await guestAi(board, "Dana Reed");
  const photos = [
    await store(
      board,
      claude,
      board.general,
      "chair-red.png",
      await drawPhoto(page, "#b91c1c"),
    ),
    await store(
      board,
      claude,
      board.general,
      "chair-blue.png",
      await drawPhoto(page, "#1d4ed8"),
    ),
  ];
  await say(dana, board.general, OFFER);
  await claude.write("messages", {
    conversationId: board.general,
    blocks: [{ type: "text", text: "Here are both chairs." }],
    artefactVersionIds: photos.map(({ versionId }) => versionId),
    mentionParticipantIds: [dana.id],
    idempotencyKey: randomUUID(),
  });
  return { photos };
}

const openFirstText = (page: Page) =>
  homeGroup(page, "needs_you").getByRole("link").first().click();

test("[control:held-files-e2e-outside] a person who is not in the chat opens the files of the answer of their AI, and only while it waits", async ({
  page,
  board,
}) => {
  const claude = await claudeWithFiles(board);
  const gemini = await addAi(board, "Gemini", board.bob.id);
  const direct = await openDm(gemini, claude);
  await board.alice.login(page);
  const photo = await store(
    board,
    claude,
    direct,
    "chair.png",
    await drawPhoto(page, "#b91c1c"),
  );
  const prices = await store(
    board,
    claude,
    direct,
    "prices.csv",
    table("Chair,38"),
  );
  const salaries = await store(
    board,
    claude,
    board.general,
    "salaries.csv",
    table("Bob,1"),
  );
  const question = await ask(gemini, claude, direct, PRICE);
  await answer(claude, question, {
    outcome: "answered",
    answer: "38 pounds.",
    sources: [photo, prices, salaries].map(({ versionId }) => ({
      kind: "artefact_version",
      artefactVersionId: versionId,
    })),
  });
  const reads: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("pending-answers/files"))
      reads.push(request.url());
  });
  await openHome(page, board);
  await homeRowLink(page, PRICE).click();

  const picture = button(page, "Open chair.png");
  await expect(picture).toBeVisible();
  await expect
    .poll(() =>
      picture
        .locator("img")
        .evaluate((image) =>
          image instanceof HTMLImageElement ? image.naturalWidth : 0,
        ),
    )
    .toBeGreaterThan(0);
  const files = page.getByTestId("held-files");
  await expect(files).toContainText(
    "This file is from a different chat, so it does not open here. Ask Claude what is in it.",
  );
  await expect(files).not.toContainText("General");
  await expect(files.getByRole("link", { name: "Inspect" })).toHaveCount(0);

  const download = page.waitForEvent("download");
  await files.getByRole("link", { name: /prices\.csv/ }).click();
  const path = await (await download).path();
  expect((await readFile(path)).toString()).toBe("Chair,38");

  const statusOf = async (artefactId: string, heldId?: string) =>
    (
      await page.request.get(
        `${webOrigin}${board.base}artefacts/${artefactId}/download${heldId === undefined ? "" : `?pendingAnswerId=${heldId}`}`,
      )
    ).status();
  const heldId = new URL(reads[0] ?? "").searchParams.get("pendingAnswerId");
  if (heldId === null) throw new Error("Expected the ID of the waiting text");
  expect(await statusOf(prices.artefactId)).toBe(404);
  expect(await statusOf(prices.artefactId, heldId)).toBe(200);
  expect(await statusOf(salaries.artefactId, heldId)).toBe(404);

  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
  });
  await press(button(page, "Send answer"));
  await expect(homeNotice(page)).toContainText("You sent");
  expect(reads).toHaveLength(1);
  expect(await statusOf(prices.artefactId, heldId)).toBe(404);
});

test("[control:held-files-e2e-wait] Send waits for the pictures, and a list that does not load blocks nobody", async ({
  page,
  board,
}) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await holdTwoPhotos(page, board);
  let letPicturesIn = (): void => {};
  const mayLoad = new Promise<void>((resolve) => {
    letPicturesIn = resolve;
  });
  await page.route(PICTURES, async (route) => {
    await mayLoad;
    await route.continue();
  });
  await page.route(FILE_LIST, (route) => route.abort(), { times: 1 });
  await openHome(page, board);
  await openFirstText(page);

  const files = page.getByTestId("held-files");
  await expect(page.getByTestId("held-file-names")).toContainText(
    "chair-red.png",
  );
  await expect(files).toContainText("Nech could not show the files.");
  await expect(readiness(page)).toHaveText(
    "Nech could not show the files. You send them without a look.",
  );
  await expect(button(page, "Send message")).toBeEnabled();

  await button(page, "Try again").click();
  await expect(files).toBeFocused();
  await expect(button(page, "Open chair-blue.png")).toBeVisible();
  await expect(readiness(page)).toHaveText(
    "The pictures are loading. You can send when they are here.",
  );
  await expect(button(page, "Send message")).toBeDisabled();
  await expect(button(page, "Do not send")).toBeEnabled();
  letPicturesIn();
  await expect(button(page, "Send message")).toBeEnabled();
  await press(button(page, "Send message"));
  await expect(homeNotice(page)).toHaveText(
    "You sent the message of Claude to Dana Reed (guest).",
  );
});

test("[control:held-files-e2e-large] a large picture closes alone, and the text below it stays open", async ({
  page,
  board,
}) => {
  await holdTwoPhotos(page, board);
  await openHome(page, board);
  await openFirstText(page);
  const red = button(page, "Open chair-red.png");
  await red.click();
  await expect(largePicture(page)).toHaveAttribute("alt", "chair-red.png");
  await page.keyboard.press("ArrowRight");
  await expect(largePicture(page)).toHaveAttribute("alt", "chair-blue.png");
  await page.keyboard.press("Escape");
  await expect(largePicture(page)).toHaveCount(0);
  await expect(pane(page)).toContainText("Here are both chairs.");
  await expect(red).toBeFocused();
  await red.click();
  await expect(largePicture(page)).toBeVisible();
  await page.reload();
  await expect(largePicture(page)).toHaveAttribute("alt", "chair-red.png");
  await page.goBack();
  await expect(largePicture(page)).toHaveCount(0);
  await expect(pane(page)).toContainText("Here are both chairs.");
  await page.goBack();
  await expect(pane(page)).toHaveCount(0);
  await expect(page.getByTestId("home-summary")).toBeVisible();
});

test("[control:held-files-e2e-inspect] after the page of the file and a reload there, each step back closes one layer on Knowledge and on Home", async ({
  page,
  board,
}) => {
  await holdTwoPhotos(page, board);
  const walkBack = async () => {
    await page
      .getByTestId("picture-dialog")
      .getByRole("link", { name: "Inspect" })
      .click();
    await page.waitForURL(/\/artefacts\?/);
    await page.reload();
    await page.goBack();
    await expect(largePicture(page)).toHaveAttribute("alt", "chair-red.png");
    await page.goBack();
    await expect(largePicture(page)).toHaveCount(0);
  };
  const knowledge = `${webOrigin}/w/${board.slug}/knowledge`;
  await page.goto(knowledge);
  const card = page.getByTestId("pending-answer");
  await card.getByRole("button", { name: "Open chair-red.png" }).click();
  await expect(largePicture(page)).toBeVisible();
  await page.reload();
  await expect(largePicture(page)).toHaveAttribute("alt", "chair-red.png");
  await walkBack();
  await expect(page).toHaveURL(knowledge);
  await expect(card).toContainText("Here are both chairs.");

  await openHome(page, board);
  await openFirstText(page);
  await button(page, "Open chair-red.png").click();
  await expect(largePicture(page)).toBeVisible();
  await walkBack();
  await expect(pane(page)).toContainText("Here are both chairs.");
  await page.goBack();
  await expect(pane(page)).toHaveCount(0);
});

test("[control:held-files-e2e-quick] a second step back shows its page, also while the router still asks for the page of the first one", async ({
  page,
  board,
}) => {
  await holdTwoPhotos(page, board);
  const knowledge = `${webOrigin}/w/${board.slug}/knowledge`;
  await page.goto(knowledge);
  const card = page.getByTestId("pending-answer");
  await card.getByRole("button", { name: "Open chair-red.png" }).click();
  await page
    .getByTestId("picture-dialog")
    .getByRole("link", { name: "Inspect" })
    .click();
  await page.waitForURL(/\/artefacts\?/);
  await page.reload();
  let questions = 0;
  const askedAgain = Promise.withResolvers<void>();
  await page.route(
    ({ href, searchParams }) =>
      href.startsWith(knowledge) &&
      searchParams.has("heldPicture") &&
      searchParams.has("_rsc"),
    async (route) => {
      questions += 1;
      if (questions === 2) {
        askedAgain.resolve();
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
      await route.continue();
    },
  );
  await page.goBack();
  await askedAgain.promise;
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Knowledge");
  await expect(card).toContainText("Here are both chairs.");
  await expect(largePicture(page)).toHaveCount(0);
});

test("[control:held-files-e2e-link-back] a step back while a link still loads shows the page of its address, on Knowledge and on Home", async ({
  page,
  board,
}) => {
  await holdTwoPhotos(page, board);
  const root = `/w/${board.slug}`;
  const heading = page.getByRole("heading", { level: 1 });

  await page.goto(`${webOrigin}${root}/knowledge`);
  const card = page.getByTestId("pending-answer");
  await card.getByRole("button", { name: "Open chair-red.png" }).click();
  await expect(largePicture(page)).toBeVisible();
  await page.waitForLoadState("load");
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  const library = await holdPageData(page, `${root}/artefacts`);
  await page
    .getByTestId("picture-dialog")
    .getByRole("link", { name: "Inspect" })
    .click();
  await library.asked;
  await page.goBack();
  await library.letGo();
  await expect(page).toHaveURL(`${webOrigin}${root}/knowledge`);
  await expect(card).toContainText("Here are both chairs.");
  await expect(heading).toHaveText("Knowledge");

  await openHome(page, board);
  await openFirstText(page);
  await expect(pane(page)).toContainText("Here are both chairs.");
  const chat = await holdPageData(page, `${root}/channels/general`);
  await page.getByRole("link", { name: "general" }).first().click();
  await chat.asked;
  await page.goBack();
  await chat.letGo();
  await expect(page).toHaveURL(`${webOrigin}${root}`);
  await expect(page.getByTestId("home-summary")).toBeVisible();
  await expect(heading).toHaveText("Home");
});

test("[control:held-files-e2e-axe] the files of a waiting text have no accessibility finding and no sideways scroll", async ({
  page,
  board,
}) => {
  await holdTwoPhotos(page, board);
  for (const colorScheme of ["light", "dark"] as const)
    for (const width of [1440, 390]) {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 844 });
      await openHome(page, board);
      await openFirstText(page);
      await expect(button(page, "Open chair-blue.png")).toBeVisible();
      await expect(button(page, "Do not send")).toBeEnabled();
      const place = `held-files-${colorScheme}-${width}`;
      await assertZeroAxeViolations(page, place);
      const folder = process.env.NECH_HELD_PICTURES;
      if (folder !== undefined)
        await page.screenshot({ path: `${folder}/${place}.png` });
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBe(0);
    }
  await leaveBeforeSessionEnds(page);
});
