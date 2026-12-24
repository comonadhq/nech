import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DocsLayout from "../src/app/docs/layout";
import { CORD_STRANDS } from "../src/components/docs/cord-strands";
import { DocsCode } from "../src/components/docs/docs-code";
import { ReferenceRow } from "../src/components/docs/reference-row";
import { currentSection } from "../src/components/page-frame/current-section";
import { ChangeDay } from "../src/components/page-frame/date-rail";
import { NoteCord } from "../src/components/page-frame/note-cord";
import { PageCord } from "../src/components/page-frame/page-cord";
import {
  PageFrame,
  type PageFrameProps,
} from "../src/components/page-frame/page-frame";
import { scrollToShow } from "../src/components/page-frame/scroll-to-show";
import type { DaySection } from "../src/lib/public-page/read";
import { serverHtml } from "./server-html";
import { selectorList, siteRules } from "./site-styles";

const HOME = { name: "Home", href: "/" };

const TERMS: PageFrameProps = {
  crumbs: [HOME, { name: "Terms of service", href: "/terms" }],
  title: "Terms of service",
  titleStep: "display",
  lead: "These terms cover the hosted service.",
  facts: ["Last updated: 23 December 2026"],
  actions: createElement("button", null, "Copy as Markdown"),
  contents: [
    { id: "who-we-are", title: "Who we are", number: "1" },
    { id: "contact", title: "Contact", number: "2" },
  ],
  closing: false,
  children: createElement("p", null, "The full text of the terms."),
};

const CLOSING_NOTE: PageFrameProps = {
  ...TERMS,
  next: {
    href: "/updates/next",
    title: "The next note",
    detail: "What it says.",
  },
  closing: true,
};

const DOCS_PAGE: PageFrameProps = {
  ...TERMS,
  crumbs: [
    HOME,
    { name: "Docs", href: "/docs" },
    { name: "Security", href: "/docs/security" },
  ],
  title: "Security",
};

const CHANGE_DAY: DaySection = {
  kind: "day",
  id: "4-december-2026",
  title: "4 December 2026",
  heading: [{ kind: "text", text: "4 December 2026" }],
  date: "2026-12-04",
  changes: [
    {
      id: "dark-theme",
      title: [{ kind: "text", text: "Choose a light or a dark theme" }],
      label: "New",
      text: [{ kind: "text", text: "The app follows your device." }],
      points: [[{ kind: "text", text: "Open the account menu to change it." }]],
      pullRequest: 78,
    },
  ],
};

function markup(props: PageFrameProps): string {
  return renderToStaticMarkup(createElement(PageFrame, props));
}

async function openWaitlistHtml(page: ReactElement): Promise<string> {
  const before = process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN;
  process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN = "true";
  try {
    return await serverHtml(page);
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN;
    else process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN = before;
  }
}

function readableText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ")
    .trim();
}

function count(html: string, part: RegExp): number {
  return html.match(part)?.length ?? 0;
}

function printed(html: string): string {
  const winsOverUtilities = (context: readonly string[]) =>
    !context.some((rule) => rule.startsWith("@layer"));
  const hidden = siteRules
    .filter(
      ({ context, declarations }) =>
        context.includes("@media print") &&
        winsOverUtilities(context) &&
        declarations.get("display") === "none",
    )
    .flatMap(selectorList);
  return hidden.reduce(
    (page, selector) =>
      new HTMLRewriter()
        .on(selector, { element: (element) => void element.remove() })
        .transform(page),
    html,
  );
}

describe("page frame", () => {
  test("the page names its place, title, lead, date and control once, in this order, before the text", () => {
    const [main = ""] =
      /<main.*<\/main>/s.exec(markup({ ...TERMS, contents: [] })) ?? [];
    expect(readableText(main)).toBe(
      "Home Terms of service Terms of service These terms cover the hosted service. Last updated: 23 December 2026 Copy as Markdown The full text of the terms.",
    );
    expect(count(main, /<h1/g)).toBe(1);
    expect(main).toContain('<a href="https://nech.ai/">Home</a>');
    expect(main).toContain('<span aria-current="page">Terms of service</span>');
    expect(main).not.toContain('href="/terms"');
  });

  test("a page with no breadcrumb, date, control or section shows no empty part for them", () => {
    const { lead: _lead, actions: _actions, ...rest } = TERMS;
    const html = markup({ ...rest, crumbs: [], facts: [], contents: [] });
    const [main = ""] = /<main.*<\/main>/s.exec(html) ?? [];
    expect(main).not.toContain("<nav");
    expect(main).not.toContain("<ul");
    expect(readableText(main)).toBe(
      "Terms of service The full text of the terms.",
    );
  });

  test("the server marks the first entry of the contents list and gives each entry its section", () => {
    const [list = ""] =
      /<nav aria-label="On this page" class="page-contents">.*?<\/nav>/s.exec(
        markup(TERMS),
      ) ?? [];
    const links = [...list.matchAll(/<a href="([^"]+)"([^>]*)>(.*?)<\/a>/g)];
    expect(
      links.map(([, href, rest, label]) => [
        href,
        rest?.includes('aria-current="location"'),
        readableText(label ?? ""),
      ]),
    ).toEqual([
      ["#who-we-are", true, "1. Who we are"],
      ["#contact", false, "2. Contact"],
    ]);
  });

  test("the next page and the waiting list form stand at the end only when the page asks for them", async () => {
    const plain = await openWaitlistHtml(createElement(PageFrame, TERMS));
    expect(plain).not.toContain("Every agent. One line.");
    expect(plain).not.toContain("<form");
    expect(plain).not.toContain("page-next");

    const html = await openWaitlistHtml(createElement(PageFrame, CLOSING_NOTE));
    const [main = ""] = /<main.*<\/main>/s.exec(html) ?? [];
    const order = [
      "The full text of the terms.",
      '<a href="/updates/next">The next note</a>',
      "What it says.",
      "Every agent. One line.",
      'type="email"',
    ].map((part) => main.indexOf(part));
    expect(order).not.toContain(-1);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
  });

  test.each([
    ["a public page", createElement(PageFrame, CLOSING_NOTE), 0],
    [
      "a docs page",
      createElement(
        DocsLayout,
        null,
        createElement(PageFrame, { ...DOCS_PAGE, closing: true }),
      ),
      1,
    ],
    [
      "a docs page with no frame",
      createElement(DocsLayout, null, "Page body"),
      1,
    ],
  ] satisfies readonly (readonly [string, ReactElement, number])[])(
    "%s has one header, one footer and one skip link that goes past the docs navigation",
    (_name, page, docsNavigations) => {
      const html = renderToStaticMarkup(page);
      expect(count(html, /<main/g)).toBe(1);
      expect(count(html, /<footer/g)).toBe(1);
      expect(count(html, /aria-label="Main navigation"/g)).toBe(1);
      expect(count(html, /data-testid="docs-subnav"/g)).toBe(docsNavigations);
      expect(count(html, / id="text"/g)).toBe(1);
      expect(html.indexOf('href="#text"')).toBeLessThan(
        html.indexOf("<header"),
      );
      expect(html.indexOf(' id="text"')).toBeGreaterThan(
        html.indexOf('data-testid="docs-subnav"'),
      );
    },
  );
});

describe("current entry of the contents list", () => {
  const at = (...tops: readonly number[]) =>
    tops.map((top, index) => ({ id: `s${index + 1}`, top }));

  test.each([
    ["the page is at its start", at(300, 900, 1500), "start", "", "s1"],
    ["a short page shows all sections", at(300, 400, 500), "start", "", "s1"],
    [
      "the second section is at the top",
      at(-500, 100, 700),
      "middle",
      "",
      "s2",
    ],
    ["the page is at its end", at(-900, 200, 500), "end", "", "s3"],
    [
      "the reader chose a section that the end of the page keeps low",
      at(-900, 200, 500),
      "end",
      "#s2",
      "s2",
    ],
    [
      "the reader scrolled past the section that they chose",
      at(-900, -200, 500),
      "end",
      "#s2",
      "s3",
    ],
  ] as const)("%s", (_name, sections, place, hash, expected) => {
    expect(currentSection(sections, { place, hash })).toBe(expected);
  });

  test.each([
    ["stays while the entry is in view", 200, { top: 300, bottom: 330 }, 200],
    [
      "goes down to an entry below the view",
      0,
      { top: 1261, bottom: 1291 },
      439,
    ],
    ["goes up to an entry above the view", 439, { top: 23, bottom: 53 }, 414],
    [
      "stops at the start for the first entries",
      20,
      { top: 10, bottom: 40 },
      0,
    ],
  ])("the list %s", (_name, scrollTop, entry, expected) => {
    expect(scrollToShow(scrollTop, entry, { top: 0, bottom: 900 })).toBe(
      expected,
    );
  });

  test("a page with no section has no current entry", () => {
    expect(currentSection([], { place: "end", hash: "" })).toBeUndefined();
  });
});

describe("date rail", () => {
  const html = renderToStaticMarkup(
    createElement(ChangeDay, { day: CHANGE_DAY }),
  );

  test("each date keeps the address that older links use and puts its day number in a socket", () => {
    expect(html).toContain('<h2 id="4-december-2026"');
    expect(html).toContain(
      '<time dateTime="2026-12-04"><span class="docs-socket">4</span> December 2026</time>',
    );
  });

  test("a change reads as title, text, points, label and pull request, and its title links to itself", () => {
    const [change = ""] = /<article.*?<\/article>/s.exec(html) ?? [];
    expect(readableText(change)).toBe(
      "Choose a light or a dark theme The app follows your device. Open the account menu to change it. New Pull request #78",
    );
    expect(change).toContain('<article id="dark-theme"');
    expect(change).toContain(
      '<h3><a href="#dark-theme">Choose a light or a dark theme</a></h3>',
    );
    expect(change).toContain(
      'href="https://github.com/comonadhq/nech/pull/78"',
    );
  });
});

describe("reading aids", () => {
  test("print keeps the text, the date and the company, and drops each control, sticky part and closing band", async () => {
    const screen = await openWaitlistHtml(
      createElement(
        DocsLayout,
        null,
        createElement(PageFrame, {
          ...CLOSING_NOTE,
          crumbs: DOCS_PAGE.crumbs,
          children: createElement(DocsCode, {
            label: "Connect",
            code: "nech connect",
          }),
        }),
      ),
    );
    expect(count(screen, /<(button|input|form)\b/g)).toBeGreaterThan(3);
    const paper = printed(screen);
    const text = readableText(paper);
    for (const kept of [
      "Terms of service",
      "Last updated: 23 December 2026",
      "Connect nech connect",
      "company number 15713725",
    ])
      expect(text).toContain(kept);
    expect(paper).not.toMatch(/<(button|input|form)\b/);
    for (const dropped of [
      "Copy as Markdown",
      "On this page",
      "Every agent. One line.",
      "Skip to",
      "Agent guides",
      "Sign in",
    ])
      expect(text).not.toContain(dropped);

    const stickyParts = siteRules.filter(
      ({ declarations }) => declarations.get("position") === "sticky",
    );
    expect(stickyParts.map(({ selector }) => selector).toSorted()).toEqual([
      ".docs-code-window > .docs-code > :first-child",
      ".docs-nav",
      ".mk-relay[data-pinned] .mk-relay-stage",
      ".page-contents",
      ".page-contents::after",
      ".release-date",
    ]);
    expect(
      siteRules
        .filter(
          ({ context, declarations }) =>
            context.includes("@media print") &&
            declarations.get("position") === "static",
        )
        .flatMap(selectorList),
    ).toEqual([
      ".release-date",
      ".docs-code-window > .docs-code > :first-child",
    ]);
  });

  test.each([
    [".page-body :is(h2, h3)", "break-after"],
    [".docs-table tr", "break-inside"],
    [".page-rows > div", "break-inside"],
    [".site-footer", "break-inside"],
  ])("on paper, %s stays together", (part, property) => {
    const rule = siteRules.find(
      (known) =>
        known.context.includes("@media print") &&
        [known.selector, ...selectorList(known)].includes(part),
    );
    expect(rule?.declarations.get(property)).toBe("avoid");
  });

  test.each([
    [".site-shell > header .bg-ink", "border"],
    [".site-page .bg-accent", "border"],
    [".docs-note", "border"],
    [".docs-method", "border"],
    [".release-label", "border"],
    [".page-frame-docs .page-facts > li + li", "border"],
    [".docs-code", "outline"],
  ])(
    "%s keeps its shape when the browser removes its background",
    (part, line) => {
      const rule = siteRules.find(
        (known) =>
          known.context.includes("@media (forced-colors: active)") &&
          selectorList(known).includes(part),
      );
      expect(rule?.declarations.get(line)).toBe("1px solid CanvasText");
    },
  );

  test("on paper an agent tile keeps its colour, and each grey box has a line around it", () => {
    const onPaper = (property: string, value: string) =>
      siteRules
        .filter(
          ({ context, declarations }) =>
            context.includes("@media print") &&
            declarations.get(property) === value,
        )
        .flatMap(selectorList);
    expect(onPaper("print-color-adjust", "exact")).toEqual([".docs-tile"]);
    expect(onPaper("border", "1px solid CanvasText")).toEqual([
      ".docs-note",
      ".docs-method",
      ".release-label",
      ".page-frame-docs .page-facts > li + li",
    ]);
  });

  test("a day number stays readable when the browser removes the brass picture behind it", () => {
    for (const medium of ["@media (forced-colors: active)", "@media print"]) {
      const socket = siteRules.find(
        ({ context, selector }) =>
          context.includes(medium) && selector === ".docs-socket",
      )?.declarations;
      expect([
        medium,
        socket?.get("background"),
        socket?.get("color"),
        socket?.get("border"),
      ]).toEqual([medium, "Canvas", "CanvasText", "2px solid CanvasText"]);
    }
  });
});

function styleOf(selector: string, property: string, from?: string): string {
  const rule = siteRules.findLast(
    ({ context, selector: known, declarations }) =>
      known === selector &&
      declarations.has(property) &&
      context.find((part) => part.startsWith("@media")) ===
        (from === undefined ? undefined : `@media (min-width: ${from})`),
  );
  return rule?.declarations.get(property) ?? "no rule";
}

describe("look of the frame", () => {
  test("the hidden skip link stands above the page by its own height, also when its text wraps", () => {
    expect(styleOf(".site-skip", "translate")).toStartWith("-50% calc(-100% -");
  });

  test("the docs navigation ends as far above the closing band as the text", () => {
    const text = styleOf(".page-frame", "padding-bottom", "64rem");
    expect(text).toMatch(/^[1-9]\d*rem$/);
    expect(
      styleOf(
        ".docs-layout:has(.page-band) > .docs-rail",
        "padding-bottom",
        "64rem",
      ),
    ).toBe(text);
  });

  test.each([
    ["from a socket to the edge of the window", createElement(NoteCord)],
    ["between two sockets", createElement(PageCord, { family: "docs" })],
  ])("a cord %s is one curve", (_name, cord) => {
    const html = renderToStaticMarkup(cord);
    const curves = [...html.matchAll(/<path d="([^"]+)" class="docs-strand/g)];
    expect(curves).toHaveLength(CORD_STRANDS.length);
    const [curve = "", ...others] = new Set(curves.map(([, d]) => d));
    expect(others).toEqual([]);
    expect(curve).toMatch(/^M[\d.]+ [\d.]+Q[\d.]+ [\d.]+ [\d.]+ [\d.]+$/);
  });

  test.each([
    [
      "from a socket to the edge of the window",
      createElement(NoteCord),
      ".note-cord-plug",
    ],
    [
      "between two sockets",
      createElement(PageCord, { family: "docs" }),
      ".page-cord-joined .note-cord-plug",
    ],
  ])(
    "the plug of a cord %s points along the start of its curve",
    (_name, cord, plug) => {
      const [, startY, bendX, bendY] =
        /<path d="M0 ([\d.]+)Q([\d.]+) ([\d.]+)/.exec(
          renderToStaticMarkup(cord),
        ) ?? [];
      const unitsPerCordWidth = 24;
      const drop =
        ((Number(bendY) - Number(startY)) * (1000 / Number(bendX))) /
        unitsPerCordWidth;
      expect(styleOf(plug, "rotate").replace(/\s+/g, " ")).toBe(
        `calc( atan2(var(--note-cord-size) * ${drop.toFixed(2)}, var(--note-cord-run)) - 17.4deg )`,
      );
    },
  );

  test("the form of the closing band leaves more space for the title on a narrow desktop", () => {
    const formWidth = (from: string) =>
      Number(
        /(\d+)rem\)$/.exec(
          styleOf(".page-band", "grid-template-columns", from),
        )?.[1],
      );
    expect(formWidth("80rem")).toBeLessThan(formWidth("90rem"));
  });

  test("a docs page with more facts than its date gives the date its own row and each other fact its own box", () => {
    expect(
      styleOf(".page-frame-docs .page-facts > :first-child", "flex-basis"),
    ).toBe("100%");
    expect(
      styleOf(".page-frame-docs .page-facts > li + li", "background"),
    ).toBe("var(--nech-color-surface-subtle)");
  });

  test.each([
    ["font-size", ["0.875rem"]],
    ["gap", ["0.25rem 1rem"]],
    ["column-gap", []],
  ])("the facts of each list of pages have the same %s", (property, values) => {
    const rules = siteRules.filter(
      ({ selector, declarations }) =>
        selector.endsWith(".docs-facts") && declarations.has(property),
    );
    expect(rules.map((rule) => rule.declarations.get(property))).toEqual(
      values,
    );
  });

  test("the closed contents row has the same space above and below", () => {
    const below = siteRules.find(
      ({ context, selector }) =>
        context.includes(
          "@media (min-width: 64rem) and (max-width: 79.99rem)",
        ) &&
        selector === ".page-frame-docs > .page-contents-closed ~ .page-body",
    );
    expect(below?.declarations.get("margin-top")).toBe(
      styleOf(".page-contents-closed", "margin-top"),
    );
  });

  test.each<[string, () => string]>([
    ["the contents list", () => markup(DOCS_PAGE)],
    [
      "a row of a reference",
      () =>
        renderToStaticMarkup(
          createElement(ReferenceRow, {
            name: "ask_agent",
            access: "knowledge:write",
          }),
        ),
    ],
  ])(
    "the arrow of %s takes the colour of its text in forced colours",
    (_name, html) => {
      const arrows = html().match(/<svg[^>]*lucide-chevron-down[^>]*>/g);
      expect(arrows).toHaveLength(1);
      expect(arrows?.[0]).toContain("forced-colors:text-inherit");
    },
  );
});
