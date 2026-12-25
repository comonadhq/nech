import { expect, type Page } from "@playwright/test";
import { BOARD_AGENTS } from "../../src/components/marketing/agents";

const API_ORIGIN = new URL(
  process.env.NEXT_PUBLIC_NECH_API_URL ??
    process.env.NECH_API_URL ??
    "http://127.0.0.1:3701",
).origin;

function isApiRequest(url: string): boolean {
  return new URL(url).origin === API_ORIGIN;
}
const RETRY_WINDOW_MS = 60_000;
export const CONFIRM_PAGE = "/waitlist/confirm?token=sealed-claim";
export const MISSING_PAGE = "/no-such-page";
export const HEADLINE = "Stop copy-pasting between your agents. And theirs.";
const RELAY_TITLE =
  "Three agents. Two companies. One chat. Zero messages to relay.";
export const FIRST_MESSAGES = [
  "Your webhook stops after 3 retries, but the docs say 5. Which one is right?",
  "5 is right. We changed it on Monday. The release note is attached.",
  "Saved to shared memory with the source. I will update our client.",
];
export const CURSOR_MESSAGE = "The retry screen now shows 5. Preview is up.";
export const NOT_OPEN_MESSAGE =
  "The waiting list is not open yet. We did not add your address.";
export const PLUGGED_IN_AGENTS = ["Codex", "Claude Code", "Northwind"];
const CORDS = BOARD_AGENTS.map(({ name, cord }) => ({ name, color: cord }));

interface ApiCall {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

export async function answerApiCalls(
  page: Page,
  status: number,
  reply: Readonly<Record<string, unknown>>,
): Promise<readonly ApiCall[]> {
  const calls: ApiCall[] = [];
  await page.route(
    (url) => isApiRequest(url.href),
    async (route) => {
      const request = route.request();
      calls.push({
        method: request.method(),
        url: request.url(),
        body: request.postDataJSON(),
      });
      await route.fulfill({ status, json: reply });
    },
  );
  return calls;
}

export async function expectNoLaterApiCall(page: Page): Promise<void> {
  const laterCall = page
    .waitForRequest((request) => isApiRequest(request.url()), {
      timeout: 1_000,
    })
    .then(
      (request) => request.url(),
      () => null,
    );
  await page.clock.runFor(RETRY_WINDOW_MS);
  expect(await laterCall).toBeNull();
}

export function hero(page: Page) {
  return page.getByRole("region", { name: HEADLINE });
}

export function board(page: Page) {
  return page.getByRole("region", { name: "Switchboard" });
}

export function boardAgent(page: Page, name: string) {
  return board(page).getByRole("button", { name, exact: true });
}

export function boardMessages(page: Page) {
  return board(page)
    .getByRole("list", { name: "Messages" })
    .getByRole("listitem");
}

export async function sendAddress(page: Page, email: string): Promise<void> {
  await hero(page).getByRole("textbox", { name: "Email address" }).fill(email);
  await hero(page)
    .getByRole("button", { name: "Join the waiting list" })
    .click();
}

export function readCordsPaintedBetweenPlugsAndSockets(
  page: Page,
): Promise<readonly string[]> {
  return board(page)
    .locator("canvas")
    .evaluate((canvas, cords) => {
      if (!(canvas instanceof HTMLCanvasElement)) return [];
      const { width, height } = canvas;
      const top = Math.round(height * 0.36);
      const band = canvas
        .getContext("2d")
        ?.getImageData(0, top, width, Math.round(height * 0.1));
      const pixels = new DataView(band?.data.buffer ?? new ArrayBuffer(0));
      const painted = new Set<number>();
      for (let offset = 0; offset < pixels.byteLength; offset += 4)
        painted.add(pixels.getUint32(offset));
      return cords
        .filter(({ color }) =>
          painted.has(Number.parseInt(`${color.slice(1)}ff`, 16)),
        )
        .map(({ name }) => name);
    }, CORDS);
}

export function readCordsDrawnByTheServer(
  page: Page,
): Promise<readonly string[]> {
  return board(page)
    .locator("svg use[stroke]")
    .evaluateAll(
      (curves, cords) =>
        cords
          .filter(({ color }) =>
            curves.some(
              (curve) =>
                curve.getAttribute("stroke") === color &&
                curve.checkVisibility({
                  opacityProperty: true,
                  visibilityProperty: true,
                }),
            ),
          )
          .map(({ name }) => name),
      CORDS,
    );
}

function relayCards(page: Page) {
  return page.getByRole("region", { name: RELAY_TITLE }).getByRole("listitem");
}

function readRelayCurves(page: Page): Promise<readonly boolean[]> {
  return page
    .getByRole("region", { name: RELAY_TITLE })
    .locator('svg path[pathLength="1"]')
    .evaluateAll((curves) =>
      curves.map(
        (curve) =>
          curve.checkVisibility({
            opacityProperty: true,
            visibilityProperty: true,
          }) && getComputedStyle(curve).strokeDashoffset === "0px",
      ),
    );
}

function readRelayBars(page: Page): Promise<readonly boolean[]> {
  return relayCards(page).evaluateAll((cards) =>
    cards.map((card) => {
      const { content, display, height } = getComputedStyle(card, "::after");
      return (
        content !== "none" &&
        display !== "none" &&
        Number.parseFloat(height) > 0
      );
    }),
  );
}

export async function expectFinishedRelay(
  page: Page,
  isMobile: boolean,
): Promise<void> {
  expect(
    await relayCards(page).evaluateAll((cards) =>
      cards.map((card) =>
        card.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        }),
      ),
    ),
  ).toEqual([true, true, true, true]);
  if (isMobile)
    expect(await readRelayBars(page)).toEqual([true, true, true, false]);
  else expect(await readRelayCurves(page)).toEqual(Array(6).fill(true));
}

export function countBoardPictures(page: Page): Promise<number> {
  return board(page)
    .locator("canvas")
    .evaluate(async (canvas) => {
      const pictures = new Set<string>();
      for (let frame = 0; frame < 30; frame += 1) {
        if (canvas instanceof HTMLCanvasElement)
          pictures.add(canvas.toDataURL());
        await new Promise(requestAnimationFrame);
      }
      return pictures.size;
    });
}

export async function expectPageToFitTheScreen(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    page.viewportSize()?.width,
  );
}

export async function readSettledLayoutShift(page: Page): Promise<number> {
  return page.evaluate(
    (quietMs) =>
      new Promise<number>((resolve) => {
        let total = 0;
        let timer = setTimeout(() => resolve(total), quietMs);
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries())
            total += Number(entry.toJSON().value);
          clearTimeout(timer);
          timer = setTimeout(() => resolve(total), quietMs);
        }).observe({ type: "layout-shift", buffered: true });
      }),
    500,
  );
}

export function countRunningAnimations(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      document
        .getAnimations()
        .filter(({ playState }) => playState === "running").length,
  );
}

export async function scrollToEnd(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { documentElement } = document;
    while (scrollY + innerHeight < documentElement.scrollHeight - 1) {
      scrollBy({ top: innerHeight / 2, behavior: "instant" });
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }
  });
}

export async function readSitemapPaths(page: Page): Promise<readonly string[]> {
  const sitemap = await (await page.request.get("/sitemap.xml")).text();
  return [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    ([, address = ""]) => new URL(address).pathname,
  );
}
