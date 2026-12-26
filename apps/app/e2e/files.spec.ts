import { randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { expect, type Page } from "@playwright/test";
import postgres from "postgres";
import { stackSetting } from "../../../tooling/stack-settings";
import {
  assertZeroAxeViolations,
  closeContext,
  createSupabaseUser,
  deleteSupabaseUser,
  isRecord,
  signInPasswordToken,
  test,
} from "./support/harness";
import { countDrawn, drawnOn } from "./support/drawn";

const WEB_ORIGIN = process.env.NECH_WEB_ORIGIN ?? "http://localhost:3700";
const API_ORIGIN = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";
const ADMIN_DB_URL = stackSetting("NECH_TEST_ADMIN_DB_URL");
const SHARED_PICTURES =
  '[data-testid="message-item"] [data-testid="artefact-card"]';

function drawPicture(
  width: number,
  height: number,
  colour: readonly [number, number, number],
): Buffer {
  const chunk = (type: string, body: Buffer) => {
    const content = Buffer.concat([Buffer.from(type, "latin1"), body]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(content) >>> 0);
    return Buffer.concat([size, content, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1);
    for (let x = 0; x < width; x += 1) {
      const light = (x * 7 + y * 13) % 61;
      rows.set(
        colour.map((part) => Math.min(255, part + light)),
        row + 1 + x * 3,
      );
    }
  }
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test.describe("Pictures inside a message", () => {
  const admin = postgres(ADMIN_DB_URL, { max: 2, prepare: false });
  const suffix = randomUUID().slice(0, 8);
  const wsId = randomUUID();
  const wsSlug = `files-${suffix}`;
  const channelId = randomUUID();
  const people = {
    alice: {
      id: randomUUID(),
      email: `files-alice-${suffix}@nech.test`,
      password: `Alice!${suffix}`,
      userId: "",
    },
    bob: {
      id: randomUUID(),
      email: `files-bob-${suffix}@nech.test`,
      password: `Bob!${suffix}`,
      userId: "",
    },
  };
  let aliceToken = "";

  test.beforeAll(async () => {
    for (const person of Object.values(people)) {
      person.userId = await createSupabaseUser(person.email, person.password);
    }
    const { alice, bob } = people;
    await admin`insert into public.workspaces (id, slug, name) values (${wsId}, ${wsSlug}, 'Northwind Studio')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${alice.id}, ${wsId}, 'human', 'owner', ${alice.userId}, 'Alice Morgan'),
      (${bob.id}, ${wsId}, 'human', 'member', ${bob.userId}, 'Bob Chen')`;
    await admin`insert into public.conversations (id, workspace_id, kind) values (${channelId}, ${wsId}, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values (${channelId}, ${wsId}, 'office', 'Office')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}, ${channelId}, ${alice.id}, 'owner'),
      (${wsId}, ${channelId}, ${bob.id}, 'member')`;
    aliceToken = await signInPasswordToken(alice.email, alice.password);
  });

  test.afterAll(async () => {
    for (const person of Object.values(people)) {
      await deleteSupabaseUser(person.userId);
    }
    await admin.end({ timeout: 5 });
  });

  const headers = () => ({
    authorization: `Bearer ${aliceToken}`,
    "x-nech-workspace-id": wsId,
  });

  async function share(name: string, picture: Buffer): Promise<string> {
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(picture)], { type: "image/png" }),
      name,
    );
    form.append("conversationId", channelId);
    form.append("title", name);
    form.append("idempotencyKey", randomUUID());
    const uploaded = await fetch(`${API_ORIGIN}/v1/artefacts/upload`, {
      method: "POST",
      headers: headers(),
      body: form,
    });
    expect(uploaded.status).toBe(201);
    const body: unknown = await uploaded.json();
    if (
      !isRecord(body) ||
      !isRecord(body.version) ||
      typeof body.version.id !== "string"
    ) {
      throw new Error("expected an uploaded version");
    }
    const versionId = body.version.id;
    await expect
      .poll(async () => {
        const [row] =
          await admin`select scan_status from public.artefact_versions where id = ${versionId}`;
        return row?.scan_status;
      })
      .toBe("clean");
    return versionId;
  }

  async function send(
    text: string,
    artefactVersionIds: readonly string[],
  ): Promise<string> {
    const sent = await fetch(`${API_ORIGIN}/v1/messages`, {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({
        conversationId: channelId,
        idempotencyKey: randomUUID(),
        blocks: [{ type: "text", text }],
        artefactVersionIds,
      }),
    });
    expect(sent.status).toBe(201);
    const body: unknown = await sent.json();
    if (!isRecord(body) || typeof body.id !== "string") {
      throw new Error("expected a sent message");
    }
    return body.id;
  }

  async function signIn(
    page: Page,
    person: { email: string; password: string },
  ) {
    await page.goto(`${WEB_ORIGIN}/login`);
    await page.getByLabel("Email").fill(person.email);
    await page.getByLabel("Password").fill(person.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL(new RegExp(`/w/${wsSlug}`), { timeout: 20_000 });
    await page.goto(`${WEB_ORIGIN}/w/${wsSlug}/channels/office`);
  }

  test("[control:files-chat-picture] a picture holds its place, opens large, and ends with the access", async ({
    browser,
  }) => {
    const wide = drawPicture(2400, 1600, [40, 70, 60]);
    const tall = drawPicture(900, 1200, [150, 110, 70]);
    const versions = [
      await share("window-evening.png", wide),
      await share("invoice.png", tall),
    ];
    await send("I made two. Which one do you want?", versions);

    const desktop = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await desktop.newPage();
    let letPicturesIn = () => {};
    const gate = new Promise<void>((resolve) => {
      letPicturesIn = resolve;
    });
    const received = new Map<string, number>();
    page.on("response", async (response) => {
      if (!response.url().includes("/picture?")) return;
      const bytes = await response.body().catch(() => Buffer.alloc(0));
      received.set(new URL(response.url()).search, bytes.length);
    });
    await page.route("**/picture?*", async (route) => {
      await gate;
      await route.continue();
    });
    await countDrawn(page, SHARED_PICTURES);
    await signIn(page, people.alice);

    const message = page
      .getByTestId("message-item")
      .filter({ hasText: "I made two." });
    const pictures = message.getByTestId("artefact-card");
    await expect(pictures).toHaveCount(2);
    const boxesBefore = [
      await pictures.nth(0).boundingBox(),
      await pictures.nth(1).boundingBox(),
      await message.boundingBox(),
    ];
    expect(boxesBefore[0]?.height).toBeGreaterThan(100);
    letPicturesIn();
    const images = message.locator("img");
    await expect
      .poll(() =>
        images.evaluateAll((all) =>
          all.map((image) =>
            image instanceof HTMLImageElement ? image.naturalWidth : 0,
          ),
        ),
      )
      .toEqual([1024, 768]);
    expect([
      await pictures.nth(0).boundingBox(),
      await pictures.nth(1).boundingBox(),
      await message.boundingBox(),
    ]).toEqual(boxesBefore);
    expect(received.size).toBeGreaterThan(0);
    for (const [query, bytes] of received) {
      expect(query).toContain("size=chat");
      expect(bytes).toBeLessThan(300_000);
    }
    await assertZeroAxeViolations(page, "a chat with two pictures");

    await pictures.nth(0).click();
    const large = page.getByRole("dialog");
    await expect(large).toContainText("window-evening.png");
    expect(await drawnOn(page)).toEqual({ drawn: 2, gone: 0 });
    await expect(large).toContainText("Alice Morgan");
    await expect(large).toContainText("1 of 2");
    await assertZeroAxeViolations(page, "the large view of a picture");
    await page.keyboard.press("ArrowRight");
    await expect(large).toContainText("invoice.png");
    await page.keyboard.press("Escape");
    await expect(large).toBeHidden();
    await expect(pictures.nth(0)).toBeFocused();

    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 3,
    });
    const small = await phone.newPage();
    await countDrawn(small, SHARED_PICTURES);
    await signIn(small, people.bob);
    const onPhone = small
      .getByTestId("message-item")
      .getByTestId("artefact-card");
    await expect(onPhone).toHaveCount(2);
    const [left, right] = [
      await onPhone.nth(0).boundingBox(),
      await onPhone.nth(1).boundingBox(),
    ];
    expect(right?.y).toBe(left?.y);
    expect(right?.x).toBeGreaterThan((left?.x ?? 390) + (left?.width ?? 0));
    expect(left?.width).toBeGreaterThan(120);
    expect(
      await small.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await onPhone.nth(1).tap();
    await expect(small.getByRole("dialog")).toContainText("invoice.png");
    await assertZeroAxeViolations(small, "the large view on a phone");
    expect(await drawnOn(small)).toEqual({ drawn: 2, gone: 0 });

    const address = await onPhone.nth(0).locator("img").getAttribute("src");
    expect(address).toContain("/picture?");
    const open = await small.request.get(`${WEB_ORIGIN}${address}`);
    expect(open.status()).toBe(200);
    expect(open.headers()["content-type"]).toBe("image/webp");
    expect(open.headers()["cache-control"]).toBe("private, no-cache");
    const etag = open.headers().etag ?? "";
    const again = await small.request.get(`${WEB_ORIGIN}${address}`, {
      headers: { "if-none-match": etag },
    });
    expect(again.status()).toBe(304);
    await admin`update public.conversation_members set revoked_at = now(), removal_reason = 'voluntary_leave' where conversation_id = ${channelId} and participant_id = ${people.bob.id}`;
    const ended = await small.request.get(`${WEB_ORIGIN}${address}`, {
      headers: { "if-none-match": etag },
    });
    expect(ended.status()).toBe(404);

    await closeContext(phone);
    await closeContext(desktop);
  });

  test("[control:files-picture-back] the back button of a phone closes the large picture, then the thread, and only then leaves the chat", async ({
    browser,
  }) => {
    await send("The sign for the fair", [
      await share("fair.png", drawPicture(1200, 900, [90, 80, 40])),
    ]);
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await phone.newPage();
    await signIn(page, people.alice);
    const field = page.getByRole("textbox", { name: "Message #office" });
    await field.fill("A text that is not sent");
    const inChat = page
      .getByTestId("message-item")
      .filter({ hasText: "The sign for the fair" });
    const large = page.getByTestId("picture-dialog");
    const thread = page.getByTestId("thread-drawer");
    const address = page.url();

    await inChat.getByTestId("artefact-card").tap();
    await expect(large).toContainText("fair.png");
    await page.goBack();
    await expect(large).toBeHidden();
    expect(page.url()).toBe(address);
    await expect(field).toHaveValue("A text that is not sent");

    await inChat.getByRole("button", { name: "Reply in thread" }).tap();
    await expect(thread).toBeVisible();
    await thread.getByTestId("artefact-card").tap();
    await expect(large).toContainText("fair.png");
    await page.goBack();
    await expect(large).toBeHidden();
    await expect(thread).toBeVisible();
    await page.goBack();
    await expect(thread).toBeHidden();
    await expect(field).toHaveValue("A text that is not sent");
    expect(page.url()).toBe(address);

    await inChat.getByTestId("artefact-card").tap();
    await large.getByRole("button", { name: "Close" }).tap();
    await expect(large).toBeHidden();
    await inChat.getByRole("button", { name: "Reply in thread" }).tap();
    await thread.getByRole("button", { name: "Close thread" }).tap();
    await expect(thread).toBeHidden();
    await expect(page).toHaveURL(address);
    await page.goBack();
    await expect(field).toBeHidden();
    await closeContext(phone);
  });

  test("[control:files-picture-return] after a reply, a reload and the page of the file, one press on back closes one layer", async ({
    browser,
  }) => {
    await send("The table for the fair", [
      await share("table-fair.png", drawPicture(900, 700, [40, 90, 80])),
    ]);
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await phone.newPage();
    await signIn(page, people.alice);
    const field = page.getByRole("textbox", { name: "Message #office" });
    const inChat = page
      .getByTestId("message-item")
      .filter({ hasText: "The table for the fair" });
    const large = page.getByTestId("picture-dialog");
    const thread = page.getByTestId("thread-drawer");

    await inChat.getByRole("button", { name: "Reply in thread" }).tap();
    await thread
      .getByRole("textbox", { name: "Reply in thread" })
      .fill("I take this one");
    await thread.getByRole("button", { name: "Send reply" }).tap();
    await expect(
      thread
        .getByTestId("thread-message-body")
        .filter({ hasText: "I take this one" }),
    ).toBeVisible();
    await thread.getByTestId("artefact-card").tap();
    await expect(large).toBeVisible();
    await page.goBack();
    await expect(large).toBeHidden();
    await expect(thread).toBeVisible();
    await thread.getByRole("button", { name: "Close thread" }).tap();
    await expect(thread).toBeHidden();

    await inChat.getByTestId("artefact-card").tap();
    await expect(large).toBeVisible();
    const picture = new URL(page.url()).searchParams.get("picture") ?? "";
    expect((await page.reload())?.status()).toBe(200);
    await expect(large).toContainText("table-fair.png");
    await large.getByRole("button", { name: "Close" }).tap();
    await expect(large).toBeHidden();

    await inChat.getByTestId("artefact-card").tap();
    await large.getByRole("link", { name: "Inspect" }).tap();
    await page.waitForURL(/artefacts/);
    await page.goBack();
    await expect(large).toContainText("table-fair.png");
    await page.goBack();
    await expect(large).toBeHidden();
    await expect(field).toBeVisible();
    await page.goBack();
    await expect(field).toBeHidden();

    await page.goto(
      `${WEB_ORIGIN}/w/${wsSlug}/channels/office?threadPicture=${picture}`,
    );
    await inChat.getByRole("button", { name: /1 reply/ }).tap();
    await expect(thread).toContainText("I take this one");
    await expect(page).toHaveURL(/[?&]thread=/);
    await expect(page).not.toHaveURL(/threadPicture/);
    await expect(large).toBeHidden();
    await closeContext(phone);
  });

  test("[control:files-picture-reload] after a reload with a picture above a thread and two steps back, the chat still opens threads, pictures and tabs", async ({
    browser,
  }) => {
    await send("The lamp for the fair", [
      await share("lamp-fair.png", drawPicture(800, 600, [120, 110, 40])),
    ]);
    const context = await browser.newContext();
    const page = await context.newPage();
    await signIn(page, people.alice);
    const reply = page
      .getByTestId("message-item")
      .filter({ hasText: "The lamp for the fair" })
      .getByRole("button", { name: "Reply in thread" });
    const large = page.getByTestId("picture-dialog");
    const thread = page.getByTestId("thread-drawer");

    await reply.click();
    await thread.getByTestId("artefact-card").click();
    await expect(large).toBeVisible();
    await page.reload();
    await expect(large).toContainText("lamp-fair.png");
    await page.goBack();
    await expect(large).toBeHidden();
    await expect(thread).toBeVisible();
    await page.goBack();
    await expect(thread).toBeHidden();

    await reply.click();
    await thread.getByTestId("artefact-card").click();
    await expect(large).toContainText("lamp-fair.png");
    await large.getByRole("button", { name: "Close" }).click();
    await thread.getByRole("button", { name: "Close thread" }).click();
    await expect(thread).toBeHidden();
    await page.getByRole("tab", { name: "Members" }).click();
    await expect(page).toHaveURL(/view=members/);
    await expect(page.getByRole("tab", { name: "Members" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await closeContext(context);
  });

  test("[control:files-picture-old-browser] in a browser without a list of its steps, a closed picture leaves no step", async ({
    browser,
  }) => {
    await send("The banner for the fair", [
      await share("banner-fair.png", drawPicture(700, 500, [60, 40, 110])),
    ]);
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(window, "navigation", { value: undefined });
    });
    await signIn(page, people.alice);
    const steps = await page.evaluate(() => history.length);
    const large = page.getByTestId("picture-dialog");
    for (let turn = 0; turn < 3; turn += 1) {
      await page
        .getByTestId("message-item")
        .filter({ hasText: "The banner for the fair" })
        .getByTestId("artefact-card")
        .click();
      await expect(large).toContainText("banner-fair.png");
      await large.getByRole("button", { name: "Close" }).click();
      await expect(large).toBeHidden();
      await expect(page).toHaveURL(/\/channels\/office$/);
    }
    expect(await page.evaluate(() => history.length)).toBe(steps + 1);
    await closeContext(context);
  });

  test("[control:files-picture-failure] a picture that does not load keeps its place, and one that goes away says so", async ({
    browser,
  }) => {
    const messageId = await send("The sign from the street", [
      await share("sign.png", drawPicture(1800, 1200, [60, 60, 110])),
    ]);
    await send("The table from above", [
      await share("table.png", drawPicture(1200, 900, [110, 60, 60])),
    ]);
    const phone = await browser.newContext({
      viewport: { width: 320, height: 640 },
    });
    const page = await phone.newPage();
    let isOnline = false;
    await page.route("**/picture?*", (route) =>
      isOnline ? route.continue() : route.abort(),
    );
    await signIn(page, people.alice);
    const message = page
      .getByTestId("message-item")
      .filter({ hasText: "The sign from the street" });
    const place = message.getByTestId("artefact-card");
    await expect(place).toContainText("This picture did not load");
    const sizes = async () => {
      const [ofPicture, ofMessage] = [
        await place.boundingBox(),
        await message.boundingBox(),
      ];
      return [
        ofPicture?.width,
        ofPicture?.height,
        ofMessage?.width,
        ofMessage?.height,
      ];
    };
    const sizesOfFailure = await sizes();
    await assertZeroAxeViolations(page, "a picture that did not load");
    const second = page
      .getByTestId("message-item")
      .filter({ hasText: "The table from above" })
      .getByTestId("artefact-card");
    await second.getByRole("button", { name: "Try again" }).press("Enter");
    await expect(
      second.getByRole("link", { name: /table\.png.*press to download/ }),
    ).toBeFocused();

    isOnline = true;
    await place.getByRole("button", { name: "Try again" }).click();
    await expect(place.locator("img")).toHaveJSProperty("naturalWidth", 1024);
    expect(await sizes()).toEqual(sizesOfFailure);
    await expect(place).toBeFocused();
    await page.setViewportSize({ width: 390, height: 844 });
    expect((await place.boundingBox())?.width).toBeGreaterThan(280);

    await place.press("Enter");
    const large = page.getByTestId("picture-dialog");
    await expect(large).toContainText("sign.png");
    const deleted = await fetch(
      `${API_ORIGIN}/v1/messages?conversationId=${channelId}&messageId=${messageId}`,
      { method: "DELETE", headers: headers() },
    );
    expect(deleted.status).toBe(200);
    await expect(large).toContainText("no longer in this chat");
    await assertZeroAxeViolations(page, "a picture that went away");
    await page.keyboard.press("Escape");
    await expect(large).toBeHidden();
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe(
      "BODY",
    );
    await closeContext(phone);
  });
});
