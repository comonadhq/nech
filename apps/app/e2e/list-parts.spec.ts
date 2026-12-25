import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  closeContext,
  isRecord,
  test,
} from "./support/harness";

const run = promisify(execFile);
const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const FORMS = [
  "desktop",
  "phone",
  "withNotice",
  "phoneNotice",
  "phoneNoFoot",
  "manyChips",
  "noChips",
  "wideFoot",
  "phoneWideFoot",
  "phoneAnswers",
  "withPlot",
] as const;
type Form = (typeof FORMS)[number];

let forms: readonly Record<string, unknown>[] = [];
let livePage = "";
let liveAnswersPage = "";

function partsPage(form: Form, isPaneOpen: boolean, scheme = "light"): string {
  const found = forms.find(
    (page) => page.scheme === scheme && page.isPaneOpen === isPaneOpen,
  )?.[form];
  if (typeof found !== "string") throw new Error(`There is no page ${form}`);
  return found;
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("The element is not on the page");
  return box;
}

const boxesOf = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((elements) =>
    elements.map((element) => {
      const { top, height } = element.getBoundingClientRect();
      return { top, height };
    }),
  );
const heightsOf = async (page: Page, selector: string) => [
  ...new Set((await boxesOf(page, selector)).map(({ height }) => height)),
];

const LIST_ROW = '[data-slot="list-row"]';
const GROUP_HEADER = '[data-slot="list-group-header"]';
const SCROLLER = '[data-slot="list-scroller"]';
const DESKTOP = { width: 1440, height: 900 };
const LAPTOP = { width: 1100, height: 900 };
const PHONE = { width: 390, height: 844 };

const readSmallControls = (page: Page) =>
  page
    .locator(
      'button:visible, [role=radio]:visible, [data-slot="answer-source"] a:visible',
    )
    .evaluateAll((controls) =>
      controls
        .filter((control) => {
          const { width, height } = control.getBoundingClientRect();
          return height < 40 || (width < 40 && control.tagName !== "A");
        })
        .map((control) => control.textContent),
    );

test.beforeAll(async () => {
  const { stdout } = await run(
    "bun",
    ["apps/app/tests/support/list-parts-page.tsx"],
    { cwd: REPO_ROOT, maxBuffer: 64 * 1024 * 1024 },
  );
  const answer: unknown = JSON.parse(stdout);
  if (
    !isRecord(answer) ||
    typeof answer.live !== "string" ||
    typeof answer.liveAnswers !== "string" ||
    !Array.isArray(answer.pages) ||
    !answer.pages.every(isRecord)
  )
    throw new Error("The test page has an unknown form");
  forms = answer.pages;
  livePage = answer.live;
  liveAnswersPage = answer.liveAnswers;
});

test.describe("list parts of @nech/ui", () => {
  test("[control:list-parts-desktop-size] a desktop shows 21 rows, and the first group starts at 84 px", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.setContent(partsPage("desktop", false));
    expect((await boxOf(page.locator(GROUP_HEADER).first())).y).toBe(84);
    expect(await heightsOf(page, GROUP_HEADER)).toEqual([28]);
    expect(await heightsOf(page, LIST_ROW)).toEqual([36]);
    expect(
      (await boxesOf(page, LIST_ROW)).filter(
        ({ top, height }) => top + height <= DESKTOP.height,
      ),
    ).toHaveLength(21);
    expect(await heightsOf(page, "button:not([role=radio]):visible")).toEqual([
      28,
    ]);
  });

  test("[control:list-parts-columns] each column name stands above its column, with an open item too", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    for (const [form, isPaneOpen, expected] of [
      ["desktop", false, ["turn", "other", "chat", "action"]],
      ["manyChips", false, ["turn", "other", "chat", "action"]],
      ["noChips", true, ["turn", "action"]],
      ["withPlot", false, ["band", "action"]],
    ] as const) {
      await page.setContent(partsPage(form, isPaneOpen));
      const names = await page
        .locator('[data-slot="column-heads"] [data-list-column]')
        .evaluateAll((elements) =>
          elements
            .filter((element) => element.getClientRects().length > 0)
            .map((element) => ({
              name: element.getAttribute("data-list-column"),
              left: element.getBoundingClientRect().left,
            })),
        );
      expect(names.map(({ name }) => name)).toEqual(expected);
      for (const { name, left } of names) {
        const lefts = await page
          .locator(`li [data-list-column="${name}"]`)
          .evaluateAll((elements) => [
            ...new Set(
              elements.map((element) => element.getBoundingClientRect().left),
            ),
          ]);
        expect({ name, lefts }).toEqual({ name, lefts: [left] });
      }
    }
  });

  test("[control:list-parts-plot] a time band has one place in the head, behind the list and in each row", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.setContent(partsPage("withPlot", false));
    const lefts = await page
      .locator("[data-band]")
      .evaluateAll((parts) => [
        ...new Set(parts.map((part) => part.getBoundingClientRect().left)),
      ]);
    expect(lefts).toHaveLength(1);
    const plot = await boxOf(page.locator('[data-slot="list-plot"]').first());
    expect(plot.y + plot.height).toBe(DESKTOP.height);
    const heights = await page
      .locator('[data-slot="question-answer-row"]')
      .evaluateAll((rows) =>
        rows.map((row) => ({
          row: row.getBoundingClientRect().height,
          band: row.querySelector("[data-band]")?.getBoundingClientRect()
            .height,
        })),
      );
    expect(heights[0]).toEqual({ row: 52, band: 52 });
    expect(heights.filter(({ row, band }) => row !== band)).toEqual([]);
    expect(await heightsOf(page, LIST_ROW)).toEqual([52]);
  });

  test("[control:list-parts-pane-place] an open item moves no row, and it is beside, over or a full page", async ({
    page,
  }) => {
    for (const [width, expected] of [
      [1_440, { x: 1_020, y: 0, width: 420, isPage: false }],
      [1_224, { x: 804, y: 0, width: 420, isPage: false }],
      [1_223, { x: 803, y: 44, width: 420, isPage: false }],
      [904, { x: 484, y: 44, width: 420, isPage: false }],
      [903, { x: 264, y: 0, width: 639, isPage: true }],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.setContent(partsPage("desktop", false));
      const closed = await boxesOf(page, LIST_ROW);
      await page.setContent(partsPage("desktop", true));
      expect(await boxesOf(page, LIST_ROW)).toEqual(closed);
      const pane = await boxOf(page.locator('[data-slot="list-pane"]'));
      const isPage = await page
        .getByRole("button", { name: "Back" })
        .isVisible();
      expect({ x: pane.x, y: pane.y, width: pane.width, isPage }).toEqual(
        expected,
      );
      await expect(page.getByRole("button", { name: "Close" })).toBeVisible({
        visible: !isPage,
      });
      await expect(page.getByRole("list")).toHaveCount(isPage ? 1 : 6);
    }
  });

  test("[control:list-parts-covered] the keyboard reaches no control that the open item covers", async ({
    page,
  }) => {
    for (const width of [1_100, 904]) {
      await page.setViewportSize({ width, height: 900 });
      await page.setContent(partsPage("manyChips", true));
      const covered = await page
        .locator('[data-slot="list-column"] :is(a, button)')
        .evaluateAll((controls) => {
          const pane = document
            .querySelector('[data-slot="list-pane"]')
            ?.getBoundingClientRect();
          return controls
            .filter((control) => {
              if (!(control instanceof HTMLElement)) return true;
              if (control.closest('[data-slot="page-bar"]') !== null)
                return false;
              control.focus();
              return (
                document.activeElement === control &&
                pane !== undefined &&
                control.getBoundingClientRect().left >= pane.left
              );
            })
            .map((control) => control.textContent);
        });
      expect({ width, covered }).toEqual({ width, covered: [] });
    }
  });

  test("[control:list-parts-filter-press] no filter lies over a control", async ({
    page,
  }) => {
    for (const [width, isPaneOpen] of [
      [1_440, false],
      [1_224, false],
      [904, true],
      [1_100, true],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.setContent(partsPage("manyChips", isPaneOpen));
      for (const name of ["Filter", "Remove the filter #office"])
        await page
          .getByRole("button", { name, exact: true })
          .click({ trial: true });
      const search = await boxOf(page.getByRole("searchbox"));
      expect(search.width).toBeGreaterThan(120);
    }
  });

  test("[control:list-parts-inside] no button of an open item or of a bar leaves the window", async ({
    page,
  }) => {
    for (const [width, form, isPaneOpen] of [
      [1_280, "wideFoot", true],
      [1_100, "wideFoot", true],
      [390, "phoneWideFoot", true],
      [390, "phoneAnswers", false],
      [320, "phoneAnswers", false],
    ] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.setContent(partsPage(form, isPaneOpen));
      const outside = await page
        .locator(
          isPaneOpen
            ? '[data-slot="side-pane"] button:visible'
            : '[data-slot="page-bar"] button:visible',
        )
        .evaluateAll((controls) =>
          controls
            .filter(
              (control) =>
                control.getBoundingClientRect().right > window.innerWidth,
            )
            .map((control) => control.textContent),
        );
      expect({ width, form, outside }).toEqual({ width, form, outside: [] });
    }
  });

  test("[control:list-parts-phone-size] each control of a phone has 40 px, and each row has 64 px", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    for (const [form, isPaneOpen, firstGroup] of [
      ["phone", false, 100],
      ["phoneNoFoot", false, 49],
      ["phone", true, null],
    ] as const) {
      await page.setContent(partsPage(form, isPaneOpen));
      expect(await readSmallControls(page)).toEqual([]);
      if (firstGroup === null) continue;
      expect((await boxOf(page.locator(GROUP_HEADER).first())).y).toBe(
        firstGroup,
      );
      await expect(
        page.getByRole("button", { name: "New request" }),
      ).toHaveCount(1);
      expect(
        (await heightsOf(page, LIST_ROW)).filter((height) => height > 0),
      ).toEqual([64]);
    }
  });

  test("[control:list-parts-touch-size] a tablet with a finger has the sizes of touch", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1_180, height: 820 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await page.setContent(partsPage("desktop", false));
    expect(await readSmallControls(page)).toEqual([]);
    expect(await heightsOf(page, LIST_ROW)).toEqual([48]);
    await closeContext(context);
  });

  test("[control:list-parts-no-side-scroll] a long title or a long address moves no list and no open item sideways", async ({
    page,
  }) => {
    for (const [size, form, isPaneOpen] of [
      [DESKTOP, "desktop", true],
      [PHONE, "phone", false],
      [PHONE, "phone", true],
    ] as const) {
      await page.setViewportSize(size);
      await page.setContent(partsPage(form, isPaneOpen));
      const wider = await page
        .locator(`${SCROLLER}, ${LIST_ROW}, [data-slot="side-pane-body"]`)
        .evaluateAll((boxes) =>
          boxes
            .filter((box) => box.scrollWidth > box.clientWidth)
            .map((box) => box.getAttribute("data-slot")),
        );
      expect(wider).toEqual([]);
    }
  });

  test("[control:list-parts-sticky-header] a header stays at the top, above each row and each button", async ({
    page,
  }) => {
    await page.setViewportSize({ ...DESKTOP, height: 420 });
    await page.setContent(partsPage("desktop", false));
    const covered = await page.locator(`${LIST_ROW} a`).evaluateAll((links) => {
      const bottom =
        document
          .querySelector('[data-slot="filter-line"]')
          ?.getBoundingClientRect().bottom ?? 0;
      return links
        .toReversed()
        .filter((link) => {
          if (!(link instanceof HTMLElement)) return true;
          link.focus();
          const row = link.closest("li")?.getBoundingClientRect();
          return row === undefined || row.top < bottom + 28;
        })
        .map((link) => link.getAttribute("data-list-row"));
    });
    expect(covered).toEqual([]);
    const above = await page.locator(SCROLLER).evaluate((scroller) => {
      const names = new Set<string>();
      for (let top = 4; top < 60; top += 4) {
        scroller.scrollTop = top;
        const button = [...scroller.querySelectorAll("button")].find(
          (element) => element.textContent === "Answer",
        );
        const box = button?.getBoundingClientRect();
        if (box === undefined) return ["no button"];
        const hit = document.elementFromPoint(box.left + 8, 98);
        names.add(
          hit?.closest('[data-slot="list-group-header"]') === null
            ? "row"
            : "header",
        );
      }
      return [...names];
    });
    expect(above).toEqual(["header"]);
  });

  test("[control:list-parts-press] a press on a button or a source in a row does not open the row", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.setContent(partsPage("desktop", false));
    const row = await boxOf(page.locator(LIST_ROW).nth(1));
    const opened = await page.evaluate(
      ([x = 0, y = 0]) =>
        document
          .elementFromPoint(x, y)
          ?.closest("a")
          ?.getAttribute("data-list-row"),
      [row.x + row.width / 2, row.y + row.height / 2],
    );
    expect(opened).toBe("drawing");
    await page.getByRole("button", { name: "Answer" }).click({ trial: true });
    await page
      .getByRole("link", { name: "mail of the supplier" })
      .click({ trial: true });
  });

  test("[control:list-parts-plot-press] a press on the time band opens the row", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.setContent(partsPage("withPlot", false));
    const rows = await page
      .locator('li [data-list-column="band"]')
      .evaluateAll((bands) =>
        bands.map((band) => {
          const { left, top, width, height } = band.getBoundingClientRect();
          const hit = document.elementFromPoint(
            left + width / 2,
            top + height / 2,
          );
          return {
            row: band.closest("li")?.querySelector("[data-list-row]")
              ?.textContent,
            opens: hit?.closest("[data-list-row]")?.textContent,
          };
        }),
      );
    expect(rows.length).toBeGreaterThan(1);
    expect(rows).toEqual(rows.map(({ row }) => ({ row, opens: row })));
  });

  test("[control:list-parts-aside] a long name at the end of a title leaves half of the place to the title", async ({
    page,
  }) => {
    for (const [width, isPaneOpen] of [
      [1_440, false],
      [1_440, true],
      [1_100, false],
      [800, false],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.setContent(partsPage("desktop", isPaneOpen));
      const asides = await page
        .locator('[data-slot="row-aside"]')
        .evaluateAll((texts) =>
          texts.map((text) => {
            const row = text.closest("li");
            const link = row?.querySelector("[data-list-row]");
            const next = row?.querySelector('[data-list-column="turn"]');
            const box = text.getBoundingClientRect();
            return {
              text: text.textContent,
              isCut: text.scrollWidth > text.clientWidth,
              isTitleAsWide:
                link !== undefined &&
                link !== null &&
                (link.scrollWidth <= link.clientWidth ||
                  link.clientWidth >= box.width - 10),
              isInItsColumn:
                next !== undefined &&
                next !== null &&
                box.right <= next.getBoundingClientRect().left,
            };
          }),
        );
      const good = { isTitleAsWide: true, isInItsColumn: true };
      expect({ width, isPaneOpen, asides }).toEqual({
        width,
        isPaneOpen,
        asides: [
          { text: "ends in 40 min", isCut: false, ...good },
          { text: "no change for 47 h", isCut: false, ...good },
          {
            text: "Claude, Maximiliane Oberhauser-Lindqvist, Harbour Cabinets and Sons",
            isCut: true,
            ...good,
          },
        ],
      });
    }
  });

  test("[control:list-parts-notice-place] a notice moves nothing, and it covers no button and no end of a text", async ({
    page,
  }) => {
    for (const [size, quietForm, form] of [
      [DESKTOP, "desktop", "withNotice"],
      [PHONE, "phone", "phoneNotice"],
    ] as const) {
      await page.setViewportSize(size);
      await page.setContent(partsPage(quietForm, false));
      const quiet = await boxesOf(page, LIST_ROW);
      await page.setContent(partsPage(form, false));
      expect(await boxesOf(page, LIST_ROW)).toEqual(quiet);
      await page.setContent(partsPage(form, true));
      await expect(page.getByRole("status")).toBeVisible();
      for (const name of ["Show", "Accept result"])
        await page
          .getByRole("button", { name, exact: true })
          .first()
          .click({ trial: true });
    }
    for (const [form, noticeBottom] of [
      ["phoneNotice", 788],
      ["phoneNoFoot", 844],
    ] as const) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.setContent(partsPage(form, true));
      const notice = await boxOf(page.locator('[data-slot="notice-line"]'));
      expect(notice.y + notice.height).toBe(noticeBottom);
      const text = await boxOf(page.locator('[data-slot="side-pane-body"]'));
      expect(text.y + text.height).toBe(notice.y);
    }
    const end = page
      .locator('[data-slot="side-pane-body"] [data-slot="who-asked-whom"]')
      .last();
    for (const [height, scroller] of [
      [480, "side-pane-body"],
      [400, "side-pane"],
    ] as const) {
      await page.setViewportSize({ width: 390, height });
      await page
        .locator(`[data-slot="${scroller}"]`)
        .evaluate((box) => box.scrollTo(0, box.scrollHeight));
      const text = await boxOf(end);
      const notice = await boxOf(page.locator('[data-slot="notice-line"]'));
      expect(text.y + text.height).toBeLessThanOrEqual(notice.y);
    }
  });

  test("[control:list-parts-notice-text] a phone shows a notice of two lines in full, above the end of the list and of an open item", async ({
    page,
  }) => {
    const lastInPane =
      '[data-slot="side-pane-body"] [data-slot="who-asked-whom"]';
    for (const [height, isPaneOpen, scroller, last] of [
      [400, false, SCROLLER, `${SCROLLER} li`],
      [400, true, '[data-slot="side-pane"]', lastInPane],
      [480, true, '[data-slot="side-pane-body"]', lastInPane],
    ] as const) {
      await page.setViewportSize({ width: 390, height });
      await page.setContent(partsPage("phoneNotice", isPaneOpen));
      const isCut = await page
        .getByRole("status")
        .evaluate(
          (status) =>
            status.scrollWidth > status.clientWidth ||
            status.scrollHeight > status.clientHeight,
        );
      await page
        .locator(scroller)
        .evaluate((box) => box.scrollTo(0, box.scrollHeight));
      const end = await boxOf(page.locator(last).last());
      const notice = await boxOf(page.locator('[data-slot="notice-line"]'));
      expect({ height, isPaneOpen, isCut }).toEqual({
        height,
        isPaneOpen,
        isCut: false,
      });
      expect(end.y + end.height).toBeLessThanOrEqual(notice.y);
    }
  });

  test("[control:list-parts-whole-answer] a list cuts the question and the quiet line first, and never the answer or a name", async ({
    page,
  }) => {
    for (const [size, form, isPaneOpen] of [
      [DESKTOP, "desktop", false],
      [DESKTOP, "withPlot", false],
      [DESKTOP, "desktop", true],
      [LAPTOP, "desktop", false],
      [PHONE, "phone", false],
      [PHONE, "phone", true],
    ] as const) {
      await page.setViewportSize(size);
      await page.setContent(partsPage(form, isPaneOpen));
      const cut = await page
        .locator('[data-slot="answer"], [data-slot="who-asked-whom"]')
        .evaluateAll((texts) =>
          texts
            .filter((text) => text.checkVisibility())
            .filter(
              (text) =>
                text.scrollWidth > text.clientWidth ||
                text.scrollHeight > text.clientHeight,
            )
            .map((text) => text.textContent),
        );
      expect(cut).toEqual([]);
    }
    await page.setViewportSize(DESKTOP);
    await page.setContent(partsPage("desktop", false));
    const titles = await page
      .locator(`${LIST_ROW}:has([data-slot="row-quiet-text"]) a`)
      .evaluateAll((links) =>
        links.map((link) => link.scrollWidth > link.clientWidth),
      );
    expect(titles).toEqual(titles.map(() => false));
    expect(titles.length).toBeGreaterThan(1);
    await page.setViewportSize(PHONE);
    const question = page.locator('[data-list-row="tax"]');
    await page.setContent(partsPage("phone", false));
    expect(
      await question.evaluate(
        (element) =>
          element.scrollWidth > element.clientWidth &&
          element.getBoundingClientRect().height < 24,
      ),
    ).toBe(true);
  });

  test("[control:list-parts-forced-colors] the open row and the selected part keep a sign when a person sets the colours", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.emulateMedia({ forcedColors: "active" });
    await page.setContent(partsPage("desktop", true));
    const outlined = await page
      .locator(`${LIST_ROW}, [role=radio], button[aria-pressed]`)
      .evaluateAll((elements) =>
        elements
          .filter(
            (element) => getComputedStyle(element).outlineStyle !== "none",
          )
          .map(
            (element) =>
              element
                .querySelector("[data-list-row]")
                ?.getAttribute("data-list-row") ?? element.textContent,
          ),
      );
    expect(outlined).toEqual(["3 free to take", "List", "insurance"]);
  });

  test("[control:list-parts-live] the controls work in a live page, and a group that closes keeps its header in view", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize(DESKTOP);
    await page.setContent(livePage);
    const fact = page.getByRole("button", { name: "3 free to take" });
    await expect(async () => {
      await fact.click();
      await expect(fact).toHaveAttribute("aria-pressed", "false", {
        timeout: 200,
      });
    }).toPass();
    await page
      .getByRole("button", { name: "Remove the filter #office" })
      .click();
    await expect(page.getByRole("button", { name: /Remove/ })).toHaveCount(2);
    await page.setViewportSize({ width: 800, height: 900 });
    const last = page.getByRole("button", { name: /Remove .* Dana Reed/ });
    await page.getByRole("button", { name: /Remove .* Maya Ortiz/ }).focus();
    const controls = page.locator('[data-slot="filter-controls"]');
    const hiddenPx = await last.evaluate((chip) => {
      const strip = chip.closest('[data-slot="filter-controls"]');
      if (strip === null) return null;
      const end = () =>
        chip.getBoundingClientRect().right -
        strip.getBoundingClientRect().right;
      strip.scrollLeft += end() - 40;
      return Math.round(end());
    });
    expect(hiddenPx).toBe(40);
    await page.keyboard.press("Tab");
    await expect(last).toBeFocused();
    const strip = await boxOf(controls);
    const chip = await boxOf(last);
    expect(chip.x + chip.width).toBeLessThanOrEqual(strip.x + strip.width);
    expect(
      await controls.evaluate((strip) => strip.scrollWidth > strip.clientWidth),
    ).toBe(true);
    await expect(controls).not.toHaveAttribute("tabindex");
    await page.setViewportSize(DESKTOP);
    await page.getByRole("radio", { name: "Board" }).click();
    await expect(page.getByRole("radio", { name: "Board" })).toBeChecked();

    await page.setViewportSize({ ...DESKTOP, height: 300 });
    const done = page.getByRole("button", { name: /^Done 41/ });
    await done.click();
    await expect(done).toHaveAttribute("aria-expanded", "true");
    await page.locator('[data-list-row="done-30"]').focus();
    await done.click();
    await expect(done).toHaveAttribute("aria-expanded", "false");
    await expect(done).toBeInViewport({ ratio: 1 });
    expect((await boxOf(done)).y).toBeGreaterThanOrEqual(84);

    await page.setViewportSize(DESKTOP);
    await page.locator('[data-list-row="insurance"]').click();
    await expect(
      page.getByRole("region", { name: "Insurance for the workshop" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();
    await expect(
      page.getByRole("region", { name: "Insurance for the workshop" }),
    ).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("[control:list-parts-facts-keyboard] the keyboard reaches facts that are only text, and only while they are wider than their place", async ({
    page,
  }) => {
    const title = "Questions about the order of Harbour Cabinets";
    const facts = page.locator('[data-slot="page-facts"]');
    const scrolledPx = () => facts.evaluate((strip) => strip.scrollLeft);
    await page.setViewportSize(PHONE);
    await page.setContent(liveAnswersPage);
    await expect(page.getByRole("group", { name: title })).toHaveAttribute(
      "tabindex",
      "0",
    );
    await assertZeroAxeViolations(page, "facts that are only text");
    await page.getByRole("button", { name: "Back" }).focus();
    await page.keyboard.press("Tab");
    await expect(facts).toBeFocused();
    expect(await scrolledPx()).toBe(0);
    await page.keyboard.press("ArrowRight");
    await expect.poll(scrolledPx).toBeGreaterThan(0);

    await page.setViewportSize(DESKTOP);
    await expect(facts).not.toHaveAttribute("tabindex");
    await expect(page.getByRole("group", { name: title })).toHaveCount(0);
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`[control:list-parts-axe] axe finds no fault in the ${scheme} theme`, async ({
      page,
    }) => {
      for (const [size, form] of [
        [DESKTOP, "desktop"],
        [LAPTOP, "withNotice"],
        [PHONE, "phoneNotice"],
      ] as const) {
        await page.setViewportSize(size);
        for (const isPaneOpen of [false, true]) {
          await page.setContent(partsPage(form, isPaneOpen, scheme));
          await assertZeroAxeViolations(
            page,
            `${form} ${scheme} open item ${isPaneOpen}`,
          );
        }
      }
    });
  }
});
