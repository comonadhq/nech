import { expect, type Locator, type Page } from "@playwright/test";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";
import {
  assertZeroAxeViolations,
  closeContext,
  field,
  signOut,
  test,
  webOrigin,
  type Board,
} from "./support/harness";

const BYTES = "**/v1/artefacts/upload-address";
const FILM = {
  name: "workshop.mp4",
  mimeType: "application/octet-stream",
  buffer: Buffer.alloc(5_000_000, "the workshop of today "),
};

const composerOf = (page: Page) =>
  page.getByRole("textbox", { name: "Message #general" });
const tileOf = (page: Page) => page.getByTestId("file-tile").first();
const percentOf = (page: Page) => page.getByTestId("file-tile-percent");
const messageOf = (page: Page, text: string) =>
  page.getByTestId("message-item").filter({ hasText: text });

async function sendFilm(page: Page, text: string): Promise<Locator> {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this device" }).click();
  await (await chooser).setFiles(FILM);
  await expect(tileOf(page)).toHaveText("workshop.mp45 MB");
  await composerOf(page).fill(text);
  await page.getByRole("button", { name: "Send message" }).click();
  return messageOf(page, text);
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

async function holdFirstLine(page: Page): Promise<() => Promise<void>> {
  const arrived = Promise.withResolvers<void>();
  const cut = Promise.withResolvers<void>();
  let lines = 0;
  await page.route(BYTES, async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    lines += 1;
    if (lines > 1) return route.fallback();
    arrived.resolve();
    await cut.promise;
    return route.abort("connectionreset");
  });
  return async () => {
    await arrived.promise;
    cut.resolve();
  };
}

const filesOf = (board: Board) => board.sql<
  { size: number; isBack: boolean }[]
>`
  select v.size_bytes::int as size, a.revoked_at is not null as "isBack"
  from public.artefacts a join public.artefact_versions v on v.artefact_id = a.id
  where a.workspace_id = ${board.id}`;
const openUploadsOf = async (board: Board) => {
  const rows = await board.sql`select id from private.upload_addresses
    where workspace_id = ${board.id} and closed_at is null and used_version_id is null and expires_at > now()`;
  return rows.length;
};

test("[control:large-page-e2e-send] a file above 4 MB shows its percent and arrives, and its secret stays in the memory of the page", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  const secrets: string[] = [];
  const seen: string[] = [];
  page.on("console", (message) => seen.push(message.text()));
  page.on("request", (request) => seen.push(request.url()));
  page.on("response", async (response) => {
    if (response.url().endsWith("/artefacts/uploads"))
      secrets.push(field(await response.json(), "secret"));
  });
  await makeSlow(page, 1_500_000);
  const message = await sendFilm(page, "The film of today");
  await expect(tileOf(page)).toHaveAttribute("data-state", "uploading");
  await expect(tileOf(page)).toContainText(/5 MB, [1-9]\d? %/);
  await expect(percentOf(page)).toHaveAttribute("style", /width: ?[1-9]\d?%/);
  await assertZeroAxeViolations(page, "a large file on its way");
  await expect(
    page.getByText("Keep the app open until the message is out."),
  ).toHaveCount(0);
  await expect(message.getByTestId("artefact-card")).toHaveCount(1, {
    timeout: 45_000,
  });
  expect(await filesOf(board)).toEqual([
    { size: FILM.buffer.length, isBack: false },
  ]);

  const [secret = ""] = secrets;
  expect(secret).toMatch(/^nech_upl_/);
  const kept = await page.evaluate(async () => {
    const databases = await indexedDB.databases();
    return JSON.stringify([
      location.href,
      document.cookie,
      { ...localStorage },
      { ...sessionStorage },
      databases.map(({ name }) => name),
      history.state,
      performance.getEntries().map(({ name }) => name),
      document.documentElement.outerHTML,
    ]);
  });
  expect(kept).not.toContain(secret);
  expect(seen.filter((line) => line.includes(secret))).toEqual([]);
});

test("[control:large-page-e2e-broken] a broken line starts again by itself, and one file is there", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  let sends = 0;
  await page.route(BYTES, (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    sends += 1;
    return sends < 3 ? route.abort("connectionreset") : route.fallback();
  });
  const message = await sendFilm(page, "The line is bad");
  await expect(message.getByTestId("artefact-card")).toHaveCount(1, {
    timeout: 45_000,
  });
  expect(sends).toBe(3);
  expect(await filesOf(board)).toHaveLength(1);
});

test("[control:large-page-e2e-ended] after three broken tries the person reads it, and Retry sends the file", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await page.route(BYTES, (route) =>
    route.request().method() === "PUT"
      ? route.abort("connectionreset")
      : route.fallback(),
  );
  const message = await sendFilm(page, "No line at all");
  await expect(tileOf(page)).toHaveText(
    "workshop.mp4The connection broke. Try again",
    { timeout: 30_000 },
  );
  expect(await openUploadsOf(board)).toBe(0);
  await page.unroute(BYTES);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(message.getByTestId("artefact-card")).toHaveCount(1, {
    timeout: 45_000,
  });
  expect(await filesOf(board)).toHaveLength(1);
});

test("[control:lost-file-e2e-chat] a person who loses the chat after the last byte of a file reads that the file can still be there", async ({
  board,
  page,
}) => {
  await page.exposeFunction("loseTheAnswer", async () => {
    await board.sql`update public.conversation_members set revoked_at = clock_timestamp()
      where conversation_id = ${board.general} and participant_id = ${board.bob.id}`;
  });
  await page.addInitScript(() => {
    window.XMLHttpRequest = class extends XMLHttpRequest {
      constructor() {
        super();
        this.addEventListener("load", async (event) => {
          event.stopImmediatePropagation();
          await Reflect.apply(Reflect.get(window, "loseTheAnswer"), window, []);
          this.dispatchEvent(new ProgressEvent("error"));
        });
      }
    };
  });
  await board.bob.login(page);
  await sendFilm(page, "The film of the trip");
  const note = page.getByRole("listitem", {
    name: "workshop.mp4 can still be in #general",
  });
  await expect(note).toHaveCount(1, { timeout: 30_000 });
  await expect(note).toContainText(
    "Nech could not take it back. While you are in the chat, you can revoke it in the Library. A workspace admin in the chat can do it too.",
  );
  expect(await filesOf(board)).toEqual([
    { size: FILM.buffer.length, isBack: false },
  ]);
});

test("[control:large-page-e2e-stop] Stop ends the bytes and the upload, and Delete leaves no file", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await makeSlow(page, 200_000);
  await sendFilm(page, "Not this one");
  await expect(percentOf(page)).toBeVisible();
  const ended = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/v1/artefacts/upload-address"),
  );
  await page.getByRole("button", { name: "Stop" }).click();
  await ended;
  await expect(tileOf(page)).toHaveText("workshop.mp45 MB, waits");
  await expect.poll(() => openUploadsOf(board)).toBe(0);
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByTestId("unsent-message")).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(await filesOf(board)).toEqual([]);
});

test("[control:large-page-e2e-sign-out] a sign-out ends a large file at once, and nothing of it is there", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await makeSlow(page, 200_000);
  await sendFilm(page, "I leave now");
  await expect(percentOf(page)).toBeVisible();
  await signOut(page);
  await page
    .getByTestId("sign-out-question")
    .getByRole("button", { name: "Sign out" })
    .click();
  await page.waitForURL(/\/login/, { timeout: 10_000 });
  expect(await openUploadsOf(board)).toBe(0);
  expect(await filesOf(board)).toEqual([]);
});

test("[control:large-page-e2e-person] a different person in the same browser ends the large file of the first one", async ({
  board,
  page,
}) => {
  await board.alice.login(page);
  await makeSlow(page, 100_000);
  await sendFilm(page, "The film of Alice");
  await expect(percentOf(page)).toBeVisible();
  const other = await page.context().newPage();
  await other.goto(`${board.url}channels/general`);
  await signOut(other);
  await other.waitForURL((url) => url.pathname === "/login");
  await board.bob.login(other);
  const ended = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/v1/artefacts/upload-address"),
  );
  const loadsAgain = page.waitForEvent("load");
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await Promise.all([ended, loadsAgain]);
  await expect(
    page.getByRole("button", { name: "Account menu" }),
  ).toContainText("Bob Member");
  await expect(page.getByTestId("unsent-message")).toHaveCount(0);
  expect(await filesOf(board)).toEqual([]);
});

test("[control:large-page-e2e-offline] a lost connection stops the wait of the person and the light of the screen, and the file goes on by itself", async ({
  board,
  page,
}) => {
  await page.addInitScript(() => {
    const locks = { held: 0 };
    Object.assign(window, { locks });
    Object.defineProperty(navigator, "wakeLock", {
      value: {
        request: async () => {
          locks.held += 1;
          return {
            release: async () => {
              locks.held -= 1;
            },
          };
        },
      },
    });
  });
  const locksOf = () =>
    page.evaluate(() => ("locks" in window ? window.locks : null));
  await board.bob.login(page);
  const cutLine = await holdFirstLine(page);
  const message = await sendFilm(page, "Through the tunnel");
  await expect(percentOf(page)).toHaveCount(1);
  await expect.poll(locksOf).toEqual({ held: 1 });
  await page.context().setOffline(true);
  await cutLine();
  await expect(tileOf(page)).toHaveText(
    "workshop.mp4Waits for your connection",
    { timeout: 20_000 },
  );
  await expect.poll(locksOf).toEqual({ held: 0 });
  await page.context().setOffline(false);
  await expect(message.getByTestId("artefact-card")).toHaveCount(1, {
    timeout: 45_000,
  });
  await expect.poll(locksOf).toEqual({ held: 0 });
  expect(await filesOf(board)).toHaveLength(1);
});

test("[control:large-page-e2e-hidden] a line that breaks in a hidden page starts again when the person comes back", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  const cutLine = await holdFirstLine(page);
  const show = (state: "hidden" | "visible") =>
    page.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
  const message = await sendFilm(page, "I look at the map");
  await expect(percentOf(page)).toHaveCount(1);
  await show("hidden");
  await cutLine();
  await page.waitForTimeout(2_000);
  await expect(message).toHaveCount(0);
  await show("visible");
  await expect(message.getByTestId("artefact-card")).toHaveCount(1, {
    timeout: 45_000,
  });
  expect(await filesOf(board)).toHaveLength(1);
});

test("[control:large-page-e2e-phone] a phone reads that the app must stay open, only for a large file on its way", async ({
  board,
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  try {
    await board.bob.login(page);
    await makeSlow(page, 400_000);
    const words = page.getByText(
      "Keep the app open until the message is out.",
      { exact: true },
    );
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Attach files" }).click();
    await page.getByRole("menuitem", { name: "From this device" }).click();
    await (await chooser).setFiles(FILM);
    await expect(words).toHaveCount(0);
    await composerOf(page).fill("From the train");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(percentOf(page)).toBeVisible();
    await expect(words).toBeVisible();
    await expect(
      page.getByRole("progressbar", { name: "workshop.mp4" }),
    ).toHaveAttribute("aria-valuenow", /^[1-9]\d?$/);
    await expect(
      page.getByText("workshop.mp4 is on its way. Keep the app open"),
    ).toHaveCount(1);
    await assertZeroAxeViolations(page, "a large file on a phone");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(390);
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(words).toHaveCount(0);
  } finally {
    await closeContext(context);
  }
});

test("[control:large-page-e2e-doors] the two routes of the app take a call only from the app and with a complete body", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  const path = `${webOrigin}/api/workspaces/${board.slug}/artefacts/uploads`;
  const post = (url: string, data: unknown, headers: object = {}) =>
    page.request.post(url, {
      data,
      headers: {
        origin: webOrigin,
        [EXPECTED_PERSON_ID_HEADER]: board.bob.user,
        ...headers,
      },
    });
  for (const url of [path, `${path}/close`]) {
    const statuses = [
      await post(url, {}, { origin: "https://other.example" }),
      await post(url, {}, { [EXPECTED_PERSON_ID_HEADER]: board.alice.user }),
      await post(url, { conversationId: "x" }),
      await post(url, { conversationId: board.general }),
    ].map((response) => response.status());
    expect(statuses).toEqual([403, 409, 400, 400]);
  }
});
