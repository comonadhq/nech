import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { phonePhoto } from "../../../packages/domain/tests/support/phone-photo";
import {
  assertZeroAxeViolations,
  field,
  test,
  type Board,
} from "./support/harness";

const detail = (page: Page) => page.getByTestId("artefact-detail");
const viewer = (page: Page) => page.getByTestId("picture-dialog");
const preview = (page: Page) =>
  detail(page).getByRole("button", { name: "Open harbour.png", exact: true });

async function harbour(page: Page) {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1536;
    canvas.height = 1024;
    const pen = canvas.getContext("2d");
    if (!pen) throw new Error("Missing canvas");
    const sky = pen.createLinearGradient(0, 0, 0, 720);
    sky.addColorStop(0, "#567a95");
    sky.addColorStop(1, "#fed7a4");
    pen.fillStyle = sky;
    pen.fillRect(0, 0, 1536, 1024);
    pen.fillStyle = "#fff7cd";
    pen.beginPath();
    pen.arc(960, 474, 126, 0, Math.PI * 2);
    pen.fill();
    pen.fillStyle = "#366979";
    pen.fillRect(0, 690, 1536, 334);
    pen.fillStyle = "#173d50";
    pen.fill(
      new Path2D(
        "M0 440L648 690H0ZM1536 562L1128 690H1536ZM448 705h256l-42 42H494Z",
      ),
    );
    pen.fillStyle = "#fff2d7";
    pen.fill(new Path2D("M580 415V680H460ZM600 470V680H690Z"));
    return canvas.toDataURL().split(",")[1] ?? "";
  });
}

async function publish(
  board: Board,
  filename: string,
  content: string,
  artefactId?: string,
) {
  const published = await board.alice.write("artefacts", {
    conversationId: board.general,
    ...(artefactId === undefined ? { title: filename } : { artefactId }),
    filename,
    content,
    encoding: "base64",
  });
  const id = field(published.artefact);
  const versionId = field(published.version);
  await expect
    .poll(
      async () => {
        const [row] =
          await board.sql`select scan_status from public.artefact_versions where id = ${versionId}`;
        return row?.scan_status;
      },
      { timeout: 30_000 },
    )
    .toBe("clean");
  return { id, versionId, hash: field(published.version, "sha256") };
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });
    for (const width of [390, 1440]) {
      test(`[control:library-picture-open] at ${width} the small picture has its final size before it arrives and Back closes the large one`, async ({
        page,
        board,
      }) => {
        const height = width === 390 ? 844 : 900;
        await page.setViewportSize({ width, height });
        const { id, hash } = await publish(
          board,
          "harbour.png",
          await harbour(page),
        );
        await publish(
          board,
          "quote.txt",
          Buffer.from("Twelve chairs for May").toString("base64"),
        );
        await board.bob.login(page, "artefacts");
        await expect(
          detail(page).getByTestId("artefact-inline-preview"),
        ).toContainText("Twelve chairs for May");
        const requested = Promise.withResolvers<void>();
        const gate = Promise.withResolvers<void>();
        await page.route(
          "**/picture?*size=chat",
          async (route) => {
            requested.resolve();
            await gate.promise;
            await route.continue();
          },
          { times: 1 },
        );
        const small = preview(page);
        const image = small.locator("img");
        const row = page
          .getByTestId("artefact-list-item")
          .filter({ hasText: "harbour.png" });
        await row.click();
        try {
          await requested.promise;
          await expect(image).toHaveJSProperty("naturalWidth", 0);
          const before = await small.boundingBox();
          if (!before)
            throw new Error("The picture has no space before loading");
          expect(before.height).toBeGreaterThan(180);
          expect(before.x).toBeGreaterThanOrEqual(0);
          expect(before.y).toBeGreaterThanOrEqual(0);
          expect(before.x + before.width).toBeLessThanOrEqual(width);
          expect(before.y + before.height).toBeLessThanOrEqual(height);
          gate.resolve();
          await expect(image).toHaveJSProperty("naturalWidth", 1024);
          expect(await small.boundingBox()).toEqual(before);
        } finally {
          gate.resolve();
        }
        await expect(
          page.getByTestId("artefacts-list").locator("img"),
        ).toHaveCount(0);
        if (process.env.LIBRARY_SHOTS)
          await page.screenshot({
            path: `${process.env.LIBRARY_SHOTS}/${colorScheme}-${width}.png`,
          });
        await small.click();
        await expect(
          viewer(page).getByTestId("large-picture"),
        ).toHaveJSProperty("naturalWidth", 1536);
        const saved = page.waitForEvent("download");
        await viewer(page).getByRole("link", { name: "Download" }).click();
        const download = await saved;
        expect(
          createHash("sha256")
            .update(await readFile(await download.path()))
            .digest("hex"),
        ).toBe(hash);
        await page.goBack();
        await expect(viewer(page)).toHaveCount(0);
        await expect(small).toBeFocused();
        await expect(page).toHaveURL(new RegExp("artefactId=" + id));

        await page.reload();
        await image.waitFor();
        await expect(image).toHaveJSProperty("naturalWidth", 1024);
        await assertZeroAxeViolations(
          page,
          `Library picture ${width} ${colorScheme}`,
        );
        await small.click();
        await expect(
          viewer(page).getByTestId("large-picture"),
        ).toHaveJSProperty("naturalWidth", 1536);
        await assertZeroAxeViolations(page, "Large Library picture");
        await page.keyboard.press("Escape");
        await expect(small).toBeFocused();
      });
    }
  });
}

test("[control:library-picture-access] losing the chat removes the small and large picture", async ({
  board,
  page,
}) => {
  const { id } = await publish(board, "harbour.png", await harbour(page));
  await board.bob.login(page, "artefacts?artefactId=" + id);
  await preview(page).click();
  await expect(viewer(page).getByTestId("large-picture")).toHaveJSProperty(
    "naturalWidth",
    1536,
  );
  await board.sql`update public.conversation_members set revoked_at=clock_timestamp()
    where conversation_id=${board.general} and participant_id=${board.bob.id}`;
  await expect(page.getByTestId("large-picture")).toHaveCount(0, {
    timeout: 30000,
  });
  await expect(detail(page).locator("img")).toHaveCount(0);
  await expect(viewer(page)).not.toContainText("harbour.png");
  await expect(
    viewer(page).getByRole("link", { name: "Download" }),
  ).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  await expect(page.locator('img[src*="/picture?"]')).toHaveCount(0);
});

test("[control:library-picture-versions] a revoked version or a HEIC never shows the earlier picture", async ({
  board,
  page,
}) => {
  const photo = await harbour(page);
  const { id } = await publish(board, "harbour.png", photo);
  await board.bob.login(page, "artefacts?artefactId=" + id);
  await expect(preview(page)).toBeVisible();
  const version = await publish(board, "terrace.png", photo, id);
  const second = detail(page).getByRole("button", { name: "Open terrace.png" });
  await expect(second).toHaveAttribute("data-version-id", version.versionId, {
    timeout: 30000,
  });
  await second.click();
  await expect(viewer(page).getByTestId("large-picture")).toHaveJSProperty(
    "naturalWidth",
    1536,
  );
  await board.alice.api("artefacts/revoke", {
    artefactId: id,
    versionNumber: 2,
  });
  await expect(viewer(page)).toContainText(
    "This picture is no longer available.",
    { timeout: 30000 },
  );
  await expect(viewer(page).locator("img")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(detail(page).locator("img")).toHaveCount(0);
  await expect(detail(page).getByTestId("artefact-download-link")).toHaveCount(
    1,
  );
  const name = "terrace-" + "lisbon".repeat(29) + ".heic";
  const heic = await publish(
    board,
    name,
    phonePhoto().bytes.toString("base64"),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(board.url + "artefacts?artefactId=" + heic.id);
  await expect(detail(page)).toContainText("image/heic");
  await expect(detail(page).locator("img")).toHaveCount(0);
  await expect(detail(page)).not.toContainText("unsupported_mime");
  await expect(
    detail(page).getByTestId("artefact-download-link"),
  ).toBeVisible();
  expect(
    await detail(page).evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
});

test("[control:library-picture-check] a picture waits for a clean scan, even on refresh", async ({
  board,
  page,
}) => {
  const { id } = await publish(board, "harbour.png", await harbour(page));
  let checking = true;
  await page.route("**/artefacts/" + id + "?*", async (route) => {
    if (!checking) return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    json.versions[0].scanStatus = "scanning";
    json.versions[0].scanVerdict = null;
    json.previewUnavailableReason = "not_ready";
    await route.fulfill({ response, json });
  });
  const requests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/picture"))
      requests.push(request.url());
  });
  await board.bob.login(page, "artefacts?artefactId=" + id);
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  await expect(detail(page)).toContainText("Shows here after the virus check");
  await expect(detail(page).locator("img, a[download]")).toHaveCount(0);
  expect(requests).toEqual([]);
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await refresh.focus();
  checking = false;
  await refresh.press("Enter");
  await expect(preview(page).locator("img")).toHaveJSProperty(
    "naturalWidth",
    1024,
  );
});

test("[control:library-picture-late] a reply from before the loss of access cannot bring the photo back", async ({
  board,
  page,
}) => {
  const { id } = await publish(board, "harbour.png", await harbour(page));
  const received = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route("**/artefacts/" + id + "?*", async (route) => {
    const response = await route.fetch();
    if (response.ok()) {
      received.resolve();
      await release.promise;
    }
    await route.fulfill({ response });
  });
  let pictures = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/picture")) pictures++;
  });
  await board.bob.login(page, "artefacts?artefactId=" + id);
  const pane = page.getByRole("region", { name: "Selected artefact details" });
  await received.promise;
  try {
    await expect(page.getByTestId("realtime-status")).toHaveText("Live");
    await expect(page.getByTestId("artefact-list-item")).toHaveCount(1);
    await board.sql`update public.conversation_members set revoked_at=clock_timestamp()
      where conversation_id=${board.general} and participant_id=${board.bob.id}`;
    await expect(page.getByTestId("artefact-list-item")).toHaveCount(0, {
      timeout: 30000,
    });
    await expect(pane.getByRole("alert")).toBeVisible();
  } finally {
    release.resolve();
  }
  await page.unrouteAll({ behavior: "wait" });
  await expect(pane.getByRole("alert")).toBeVisible();
  await expect(detail(page)).toHaveCount(0);
  expect(pictures).toBe(0);
});
