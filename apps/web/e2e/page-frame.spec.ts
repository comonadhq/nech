import { createServer } from "node:http";
import { expect, test, type Locator } from "@playwright/test";

const leftOf = async (part: Locator) =>
  Math.round((await part.first().boundingBox())?.x ?? NaN);

test("the text of an agent row starts as far left as the text of a prompt row", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/docs/agents");
  expect(await leftOf(page.locator(".docs-row-detail"))).toBe(
    await leftOf(page.locator(".page-rows dd")),
  );
});

test("[control:public-focus-in-view] the date line of the changelog leaves the whole focus ring in view when a reader goes back", async ({
  page,
  browserName,
}) => {
  const previousLink = browserName === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab";
  await page.setViewportSize({ width: 720, height: 450 });
  await page.goto("/changelog");
  await page.locator("footer a").first().focus();
  const cut: string[] = [];
  let seen = 0;
  for (let press = 0; press < 80; press += 1) {
    await page.keyboard.press(previousLink);
    const place = await page.evaluate(() => {
      const link = document.activeElement;
      const date = link?.closest(".release-day")?.querySelector("h2");
      if (!link || !date) return null;
      const { outlineOffset, outlineWidth } = getComputedStyle(link);
      const ring = parseFloat(outlineOffset) + parseFloat(outlineWidth);
      return {
        name: link.textContent ?? "",
        ringTop: link.getBoundingClientRect().top - ring,
        dateBottom: date.getBoundingClientRect().bottom,
      };
    });
    if (place === null) continue;
    seen += 1;
    if (place.ringTop < place.dateBottom) cut.push(place.name);
  }
  expect(seen).toBeGreaterThan(20);
  expect(cut).toEqual([]);
});

test("the second row of the date line and its focus rings stay clear of the copy button", async ({
  page,
}) => {
  for (const width of [768, 820, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/updates/remote-mcp-oauth-dcr-cimd");
    const links = page.locator(".page-facts a");
    await expect(links).toHaveText(["Alex Vakhitov", "MCP and auth"]);
    for (const link of await links.all()) {
      await link.focus();
      const space = await link.evaluate((focused) => {
        const button = document.querySelector("[data-copy]");
        const row = focused.closest("li");
        if (!button || !row) return null;
        const { outlineOffset, outlineWidth } = getComputedStyle(focused);
        const { bottom } = button.getBoundingClientRect();
        return {
          row: Math.round(row.getBoundingClientRect().top - bottom),
          ring:
            focused.getBoundingClientRect().top -
            parseFloat(outlineOffset) -
            parseFloat(outlineWidth) -
            bottom,
        };
      });
      expect(space?.row, `the row at ${width}`).toBe(12);
      expect(space?.ring, `the ring at ${width}`).toBeGreaterThanOrEqual(0);
    }
  }
});

test("a line of text has 83 characters at most on each page of the sitemap", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const sitemap = await (await page.request.get("/sitemap.xml")).text();
  const paths = [...sitemap.matchAll(/<loc>https:\/\/nech\.ai(.*?)<\/loc>/g)]
    .map(([, path = ""]) => path)
    .filter((path) => path !== "" && path !== "/");
  expect(paths.length).toBeGreaterThan(70);
  const long: string[] = [];
  for (const path of paths) {
    await page.goto(path);
    const lines = await page.evaluate(async () => {
      await document.fonts.ready;
      const range = document.createRange();
      const found: string[] = [];
      for (const block of document.querySelectorAll(
        ".page-frame :is(p, li, dd)",
      )) {
        const isText =
          block.getClientRects().length > 0 &&
          !block.closest("nav, pre, .docs-code") &&
          !block.querySelector("p, ul, ol, li");
        if (!isText) continue;
        const letters = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        let line = "";
        let last = -Infinity;
        for (let node = letters.nextNode(); node; node = letters.nextNode())
          for (const [index, letter] of [
            ...(node.textContent ?? ""),
          ].entries()) {
            range.setStart(node, index);
            range.setEnd(node, index + 1);
            const left = range.getClientRects()[0]?.left;
            if (left === undefined) continue;
            if (left < last - 20) {
              found.push(line);
              line = "";
            }
            last = left;
            line += letter;
          }
        found.push(line);
      }
      return found.map((line) => line.trim());
    });
    long.push(
      ...lines
        .filter((line) => line.length > 83)
        .map((line) => `${path}: ${line}`),
    );
  }
  expect(long).toEqual([]);
});

test.describe("the frame while a reader scrolls", () => {
  test("the contents list keeps the current entry in view, down and up again", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 720 });
    await page.goto("/docs/api", { waitUntil: "networkidle" });
    const current = page.locator('.page-contents [aria-current="location"]');
    for (const [id, title] of [
      ["memories", "Memories"],
      ["connections", "Connections"],
      ["me", "Me"],
    ] as const) {
      await page
        .locator(`#${id}`)
        .evaluate((heading) => heading.scrollIntoView());
      await expect(current).toHaveText(title);
      await expect(current).toBeInViewport({ ratio: 1 });
    }
  });
});

test("on a phone the cord between two sockets keeps a cord of 12px", async ({
  page,
}) => {
  const sizeAt = async (width: number) => {
    await page.setViewportSize({ width, height: 844 });
    const socket = page.locator(".note-cord-near-end");
    return Math.round(((await socket.boundingBox())?.height ?? 0) / 6.5);
  };
  await page.goto("/docs");
  expect(await sizeAt(390)).toBe(12);
  expect(await sizeAt(1440)).toBe(17);
});

test("on a phone each code block has its copy button at the right of its title, before and after its first use", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/docs/agents/communication", { waitUntil: "networkidle" });
  const block = page.locator(".docs-code").filter({
    hasText: "Send a signed ChatGPT event with Python 3.9 or later",
  });
  const copy = block.getByText("Copy", { exact: true });
  const title = block.getByText("Send a signed ChatGPT event");
  const place = async () => {
    const [button, words, whole] = await Promise.all([
      copy.boundingBox(),
      title.boundingBox(),
      block.boundingBox(),
    ]);
    if (!button || !words || !whole) throw new Error("A part has no box");
    return {
      fromTop: Math.round(button.y - whole.y),
      isBesideTitle: button.x >= words.x + words.width,
    };
  };
  const before = await place();
  expect(before).toEqual({ fromTop: 8, isBesideTitle: true });
  await block.hover();
  await expect(block.getByRole("button", { name: /^Copy/ })).toBeVisible();
  expect(await place()).toEqual(before);
});

const WAITS_FOR_SCRIPT = '<div hidden id="S:';

test("the text of a page keeps its place when the end of the HTML arrives late", async ({
  page,
  baseURL,
}) => {
  let sendEnd = () => {};
  const slowSite = createServer(async ({ url = "/" }, answer) => {
    const whole = await fetch(new URL(url, baseURL));
    const type = whole.headers.get("content-type") ?? "";
    const body = Buffer.from(await whole.arrayBuffer());
    answer.writeHead(whole.status, { "content-type": type });
    if (!type.startsWith("text/html")) {
      answer.end(body);
      return;
    }
    const end = body.indexOf(WAITS_FOR_SCRIPT);
    answer.write(body.subarray(0, end));
    sendEnd = () => answer.end(body.subarray(end));
  });
  await new Promise<void>((ready) => slowSite.listen(0, "127.0.0.1", ready));
  try {
    const place = slowSite.address();
    if (place === null || typeof place === "string")
      throw new Error("The slow site has no port");
    const topOfText = async () =>
      (await page.locator(".page-body").boundingBox())?.y;
    await page.route(/\.woff2?$/, (route) => route.abort());
    for (const width of [390, 820]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of ["/docs/mcp", "/terms"]) {
        await page.goto(`http://127.0.0.1:${place.port}${path}`, {
          waitUntil: "commit",
        });
        const row = page.locator(".page-contents-closed");
        await expect(row).toHaveText("On this page");
        const before = await topOfText();
        sendEnd();
        await expect(row.getByRole("button")).toBeVisible();
        expect(await topOfText(), `${path} at ${width}`).toBe(before);
      }
    }
  } finally {
    slowSite.closeAllConnections();
    slowSite.close();
  }
});
