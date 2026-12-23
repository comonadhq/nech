import { expect, test, type Page } from "@playwright/test";
import {
  board,
  boardAgent,
  boardMessages,
  CURSOR_MESSAGE,
  FIRST_MESSAGES,
} from "./support/landing";

interface Place {
  readonly x: number;
  readonly y: number;
}

type AgentId = "codex" | "cursor" | "gemini-cli";

function plug(page: Page, agent: AgentId) {
  return board(page).locator(`[data-grab="${agent}"]`);
}

function lamps(page: Page) {
  return board(page).locator("[data-lamp]");
}

async function readLitSockets(page: Page): Promise<readonly number[]> {
  const lights = await lamps(page).evaluateAll((all) =>
    all.map((lamp) => lamp.getAttribute("data-lamp")),
  );
  return lights.flatMap((light, socket) => (light === "on" ? [socket] : []));
}

async function centreOf(target: ReturnType<typeof plug>): Promise<Place> {
  const box = await target.boundingBox();
  if (box === null) throw new Error("the target is not on the page");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function socketCentre(page: Page, socket: number): Promise<Place> {
  return centreOf(lamps(page).nth(socket).locator(".."));
}

async function openRestingBoard(page: Page): Promise<void> {
  await page.goto("/", { waitUntil: "networkidle" });
  await board(page).scrollIntoViewIfNeeded();
  await expect.poll(() => readLitSockets(page)).toEqual([2, 3, 4]);
  await expect
    .poll(async () => {
      const plugged = await centreOf(plug(page, "codex"));
      const socket = await socketCentre(page, 2);
      return Math.hypot(plugged.x - socket.x, plugged.y - socket.y);
    })
    .toBeLessThan(20);
  let last = "";
  await expect
    .poll(async () => {
      const places = JSON.stringify(
        await Promise.all([
          centreOf(plug(page, "codex")),
          centreOf(plug(page, "cursor")),
          centreOf(plug(page, "gemini-cli")),
        ]),
      );
      const isStill = places === last;
      last = places;
      return isStill;
    })
    .toBe(true);
}

async function dragWithFinger(
  page: Page,
  from: Place,
  to: Place,
): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: Place) =>
    session.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at === undefined ? [] : [at],
    });
  await touch("touchStart", from);
  for (let step = 1; step <= 12; step += 1)
    await touch("touchMove", {
      x: from.x + ((to.x - from.x) * step) / 12,
      y: from.y + ((to.y - from.y) * step) / 12,
    });
  await touch("touchEnd");
  await session.detach();
}

async function dragWithMouse(
  page: Page,
  from: Place,
  to: Place,
): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

test.describe("[control:marketing-cord-drag-e2e]", () => {
  test("a visitor drags a plug into a free socket, and its agent joins the channel", async ({
    page,
    isMobile,
  }) => {
    await openRestingBoard(page);
    const drag = isMobile ? dragWithFinger : dragWithMouse;
    const cursor = boardAgent(page, "Cursor");
    await expect(cursor).toHaveAttribute("aria-pressed", "false");
    await drag(
      page,
      await centreOf(plug(page, "cursor")),
      await socketCentre(page, 5),
    );
    await expect(cursor).toHaveAttribute("aria-pressed", "true");
    expect(
      await page.evaluate(
        () => document.activeElement?.closest('[aria-hidden="true"]') ?? null,
      ),
    ).toBeNull();
    await expect.poll(() => readLitSockets(page)).toEqual([2, 3, 4, 5]);
    await expect(boardMessages(page)).toContainText([
      ...FIRST_MESSAGES,
      CURSOR_MESSAGE,
    ]);
  });

  test("a drop on a socket in use never puts two plugs in one socket", async ({
    page,
    isMobile,
  }) => {
    await openRestingBoard(page);
    const drag = isMobile ? dragWithFinger : dragWithMouse;
    await drag(
      page,
      await centreOf(plug(page, "gemini-cli")),
      await socketCentre(page, 3),
    );
    const pressed = await board(page).locator('[aria-pressed="true"]').count();
    await expect
      .poll(async () => (await readLitSockets(page)).length)
      .toBe(pressed);
    expect(await readLitSockets(page)).toEqual(
      expect.arrayContaining([2, 3, 4]),
    );
  });

  test("a drop away from the sockets takes the agent off the line", async ({
    page,
    isMobile,
  }) => {
    await openRestingBoard(page);
    const drag = isMobile ? dragWithFinger : dragWithMouse;
    const from = await centreOf(plug(page, "codex"));
    const rail = await socketCentre(page, 0);
    const tile = await centreOf(boardAgent(page, "Codex"));
    await drag(page, from, { x: from.x, y: (tile.y + rail.y) / 2 });
    await expect(boardAgent(page, "Codex")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect.poll(() => readLitSockets(page)).toEqual([3, 4]);
  });

  test("each plug has a grab area of 44 pixels or more that assistive technology skips", async ({
    page,
  }) => {
    await openRestingBoard(page);
    const areas = board(page).locator("[data-grab]");
    await expect(areas).toHaveCount(6);
    const sizes = await areas.evaluateAll((all) =>
      all.map(
        (area) =>
          area instanceof HTMLElement &&
          Math.min(area.offsetWidth, area.offsetHeight) >= 44,
      ),
    );
    expect(sizes).toEqual(Array(6).fill(true));
    expect(
      await areas.evaluateAll((all) =>
        all.every(
          (area) =>
            area.closest('[aria-hidden="true"]') !== null &&
            area.matches('button[tabindex="-1"]'),
        ),
      ),
    ).toBe(true);
  });

  test("a finger that starts on the board still scrolls the page", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "a mouse does not scroll with a drag");
    await openRestingBoard(page);
    const before = await page.evaluate(() => scrollY);
    const socket = await socketCentre(page, 0);
    await dragWithFinger(
      page,
      { x: socket.x, y: socket.y },
      { x: socket.x, y: socket.y - 200 },
    );
    await expect
      .poll(() => page.evaluate(() => scrollY))
      .toBeGreaterThan(before + 100);
    expect(await readLitSockets(page)).toEqual([2, 3, 4]);
  });
});
