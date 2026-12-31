import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { PUBLIC_PATHS } from "../src/content/registry";
import { readSitemapPaths } from "./support/landing";
import {
  HOME_SCRIPT_LIMIT_BYTES,
  SCRIPT_LIMIT_BYTES,
} from "./support/script-limits";

const WINDOW_WIDTHS = [390, 820, 1440, 1920] as const;
const LINE_LIMIT_CHARACTERS = 83;
const HTML_LIMIT_BYTES = 2_000_000;
const BLOCKED_SITE = "https://plausible.io/";
const STREAMED_PART_WITH_NO_PLACE = '[hidden][id^="S:"]';

function watchErrors(page: Page): readonly string[] {
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  page.on("console", (entry) => {
    if (
      entry.type() === "error" &&
      !entry.location().url.startsWith(BLOCKED_SITE)
    )
      errors.push(entry.text());
  });
  return errors;
}

const readShape = (page: Page) =>
  page.evaluate(() => {
    const ids = [...document.querySelectorAll("[id]")].map(({ id }) => id);
    const headings = document.querySelectorAll(
      ".page-frame :is(h2, h3, h4, h5, h6)",
    );
    return {
      titles: document.querySelectorAll("h1").length,
      mains: document.querySelectorAll("main").length,
      frames: document.querySelectorAll(".page-frame").length,
      repeatedIds: ids.filter((id, index) => ids.indexOf(id) !== index),
      headingsWithNoAddress: [...headings]
        .filter(
          (heading) => heading.id === "" && !heading.closest("article[id]"),
        )
        .map(({ textContent }) => textContent),
    };
  });

const readLongestLine = (page: Page) =>
  page.evaluate(async () => {
    await document.fonts.ready;
    const range = document.createRange();
    let longest = "";
    const endLine = (line: string) => {
      const text = line.trim();
      if (text.length > longest.length) longest = text;
    };
    for (const block of document.querySelectorAll(
      ".page-frame :is(p, li, dd)",
    )) {
      const isText =
        block.getClientRects().length > 0 &&
        !block.closest("nav, pre, .docs-code") &&
        !block.querySelector("p, ul, ol, li");
      if (!isText) continue;
      const letters = document.createTreeWalker(
        block,
        NodeFilter.SHOW_TEXT,
        ({ parentElement }) =>
          parentElement?.closest("pre, .docs-code")
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_ACCEPT,
      );
      let line = "";
      let last = -Infinity;
      for (let node = letters.nextNode(); node; node = letters.nextNode())
        for (const [index, letter] of [...(node.textContent ?? "")].entries()) {
          range.setStart(node, index);
          range.setEnd(node, index + 1);
          const left = range.getClientRects()[0]?.left;
          if (left === undefined) continue;
          if (left < last - 20) {
            endLine(line);
            line = "";
          }
          last = left;
          line += letter;
        }
      endLine(line);
    }
    return longest;
  });

async function readFindings(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .options({ resultTypes: ["violations"] })
    .withTags(["wcag2a", "wcag2aa"])
    .setLegacyMode()
    .analyze();
  return violations;
}

const readScriptBytes = (page: Page) =>
  page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((entry) => entry instanceof PerformanceResourceTiming)
      .filter(({ name }) => new URL(name).pathname.endsWith(".js"))
      .reduce((total, { encodedBodySize }) => total + encodedBodySize, 0),
  );

for (const path of PUBLIC_PATHS) {
  const isHome = path === "/";

  test(`[control:public-page-walk] ${path} fits each window and passes WCAG 2 A and AA, with no error`, async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    expect((await response?.body())?.byteLength).toBeLessThan(HTML_LIMIT_BYTES);
    await expect(page.locator(STREAMED_PART_WITH_NO_PLACE)).toHaveCount(0);
    expect(await readShape(page)).toEqual({
      titles: 1,
      mains: 1,
      frames: isHome ? 0 : 1,
      repeatedIds: [],
      headingsWithNoAddress: [],
    });
    for (const width of WINDOW_WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        `the width of the page at ${width}`,
      ).toBe(width);
      const line = await readLongestLine(page);
      expect(line === "", "the page has no text to measure").toBe(isHome);
      expect(line.length, `at ${width}: ${line}`).toBeLessThanOrEqual(
        path === "/changelog" ? 75 : LINE_LIMIT_CHARACTERS,
      );
      expect(await readFindings(page), `the accessibility at ${width}`).toEqual(
        [],
      );
    }
    const scriptBytes = await readScriptBytes(page);
    expect(scriptBytes, "the weight of the scripts").toBeGreaterThan(0);
    expect(scriptBytes).toBeLessThanOrEqual(
      isHome ? HOME_SCRIPT_LIMIT_BYTES : SCRIPT_LIMIT_BYTES,
    );
    expect(errors).toEqual([]);
  });
}

test("[control:public-two-links] each page of the sitemap is 2 links or fewer from the home page", async ({
  page,
}) => {
  const linksOf = async (path: string) => {
    const html = await (await page.request.get(path)).text();
    return [...html.matchAll(/<a\b[^>]*? href="([^"]*)"/g)]
      .map(([, address = ""]) => new URL(address, "https://nech.ai"))
      .filter(({ origin }) => origin === "https://nech.ai")
      .map(({ pathname }) => pathname);
  };
  const oneLink = new Set(await linksOf("/"));
  const reached = new Set(oneLink);
  for (const path of oneLink)
    for (const target of await linksOf(path)) reached.add(target);
  const listed = await readSitemapPaths(page);
  expect(listed).toContain("/docs/api/messages");
  expect(listed.filter((path) => !reached.has(path))).toEqual([]);
});
