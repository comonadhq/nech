import { createServer } from "node:http";
import { expect, test, type Locator, type Page } from "@playwright/test";

const leftOf = async (part: Locator) =>
  Math.round((await part.first().boundingBox())?.x ?? NaN);

type Style = readonly [
  path: string,
  part: string,
  property: string,
  value: string,
];

const LINE_AROUND_A_GREY_BOX = [
  ["/docs/agents/claude", ".page-facts > li + li", "border-top-width", "1px"],
  [
    "/updates/remote-mcp-oauth-dcr-cimd",
    ".docs-note",
    "border-top-width",
    "1px",
  ],
  ["/docs/api/messages", ".docs-method", "border-top-width", "1px"],
  ["/changelog", ".release-label", "border-top-width", "1px"],
] as const satisfies readonly Style[];

const READABLE_DAY_NUMBER = [
  ["/changelog", ".docs-socket", "border-top-width", "2px"],
  ["/changelog", ".docs-socket", "background-image", "none"],
  ["/changelog", ".docs-socket", "background-color", "rgb(255, 255, 255)"],
  ["/changelog", ".docs-socket", "color", "rgb(0, 0, 0)"],
] as const satisfies readonly Style[];

async function expectStyles(page: Page, styles: readonly Style[]) {
  const found: Style[] = [];
  for (const [path, part, property] of styles) {
    if (new URL(page.url()).pathname !== path) await page.goto(path);
    const value = await page
      .locator(part)
      .first()
      .evaluate(
        (element, name) => getComputedStyle(element).getPropertyValue(name),
        property,
      );
    found.push([path, part, property, value]);
  }
  expect(found).toEqual(styles);
}

test("[control:public-frame-place] at 1440px the title of each page family starts at 342px, and a paragraph is 608px wide at most", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const places: Record<string, number> = {};
  const paths = [
    "/about",
    "/support",
    "/terms",
    "/changelog",
    "/updates",
    "/updates/remote-mcp-oauth-dcr-cimd",
    "/compare/slack",
    "/docs/handoffs",
    "/docs/agents/claude",
    "/docs/api/memories",
  ];
  let widest = 0;
  for (const path of paths) {
    await page.goto(path);
    places[path] = await leftOf(page.locator("h1"));
    const widths = await page
      .locator(".page-body p")
      .evaluateAll((texts) =>
        texts.map((text) => text.getBoundingClientRect().width),
      );
    widest = Math.max(widest, ...widths);
  }
  expect(places).toEqual(Object.fromEntries(paths.map((path) => [path, 342])));
  expect(widest).toBe(608);
});

test("the date of a docs page has its own row, and each other fact has its own grey box", async ({
  page,
}) => {
  await page.goto("/docs/agents/claude");
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const [date, ...facts] = await page
      .locator(".page-facts > li")
      .evaluateAll((items) =>
        items.map((item) => {
          const { top, bottom } = item.getBoundingClientRect();
          return {
            top,
            bottom,
            ground: getComputedStyle(item).backgroundColor,
          };
        }),
      );
    expect(date?.ground).toBe("rgba(0, 0, 0, 0)");
    expect(facts.map(({ ground }) => ground)).toEqual(
      Array.from({ length: 4 }, () => "rgb(237, 240, 239)"),
    );
    expect(facts.every(({ top }) => top >= (date?.bottom ?? NaN))).toBe(true);
  }
});

test("the label of a change stands as near to its points as to its text", async ({
  page,
}) => {
  await page.goto("/changelog");
  const spaces = await page.locator(".release-entry").evaluateAll((entries) =>
    entries.map((entry) => {
      const text = entry.querySelector(".release-text");
      const label = entry.querySelector(".release-source");
      const last = text?.lastElementChild;
      return {
        after: last?.tagName,
        space:
          (label?.getBoundingClientRect().top ?? NaN) -
          (last?.getBoundingClientRect().bottom ?? NaN),
      };
    }),
  );
  expect(new Set(spaces.map(({ after }) => after))).toEqual(
    new Set(["P", "UL"]),
  );
  expect(new Set(spaces.map(({ space }) => Math.round(space))).size).toBe(1);
});

test("[control:public-forced-colours] in forced colours each box keeps its shape, and a day number stays readable", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  await expectStyles(page, [
    ["/terms", ".site-shell > header .bg-ink", "border-top-width", "1px"],
    ["/no-such-page", ".site-page .bg-accent", "border-top-width", "1px"],
    ["/docs/agents/claude", ".docs-code", "outline-style", "solid"],
    ...LINE_AROUND_A_GREY_BOX,
    ...READABLE_DAY_NUMBER,
  ]);
});

test("[control:public-print-look] on paper each box, each row and each day number stays readable", async ({
  page,
}) => {
  await page.emulateMedia({ media: "print" });
  await expectStyles(page, [
    ["/terms", ".page-body h2", "break-after", "avoid"],
    ["/terms", ".site-footer", "break-inside", "avoid"],
    ["/compare/slack", ".docs-table tr", "break-inside", "avoid"],
    ["/support", ".page-rows > div", "break-inside", "avoid"],
    ["/docs/agents/claude", ".docs-tile", "print-color-adjust", "exact"],
    ...LINE_AROUND_A_GREY_BOX,
    ...READABLE_DAY_NUMBER,
  ]);
});

test("[control:public-print-legal] on paper each legal page keeps all its words and shows no control", async ({
  page,
}) => {
  for (const path of ["/terms", "/privacy"]) {
    await page.emulateMedia({ media: "screen" });
    await page.goto(path);
    const words = async () =>
      (await page.locator(".page-body").innerText()).split(/\s+/);
    const onScreen = await words();
    expect(onScreen.length).toBeGreaterThan(900);
    await page.emulateMedia({ media: "print" });
    expect(await words()).toEqual(onScreen);
    await expect(
      page.locator("button, input, form").filter({ visible: true }),
    ).toHaveCount(0);
  }
});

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
    const place = await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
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

test("the rows of the date line and their focus rings stay clear of the copy button", async ({
  page,
}) => {
  for (const width of [768, 820, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/updates/remote-mcp-oauth-dcr-cimd");
    await expect(page.locator(".page-facts a")).toHaveCount(2);
    for (const [name, rowSpace] of [
      ["Alex Vakhitov", 12],
      ["MCP and auth", 48],
    ] as const) {
      const link = page
        .locator(".page-facts")
        .getByRole("link", { name, exact: true });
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
      expect(space?.row, `the row of ${name} at ${width}`).toBe(rowSpace);
      expect(
        space?.ring,
        `the ring of ${name} at ${width}`,
      ).toBeGreaterThanOrEqual(0);
    }
  }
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
