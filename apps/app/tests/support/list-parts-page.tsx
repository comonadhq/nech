import { join, resolve } from "node:path";
import tailwind from "@tailwindcss/postcss";
import postcss from "postcss";
import type * as React from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import {
  AnswersScene,
  HomeScene,
  MANY_CHIPS,
  WorkScene,
} from "./list-parts-scenes";

const STYLES_DIR = resolve(
  import.meta.dir,
  "../../../../packages/ui/src/styles",
);

async function compileStyles(): Promise<string> {
  const from = join(STYLES_DIR, "list-parts-page.css");
  const result = await postcss([
    tailwind({ base: STYLES_DIR, optimize: false }),
  ]).process(
    `@import "./ui.css";\n@source "${join(import.meta.dir, "list-parts-*.tsx")}";`,
    { from },
  );
  return result.css;
}

async function bundleLivePage(): Promise<string> {
  const { outputs } = await Bun.build({
    entrypoints: [join(import.meta.dir, "list-parts-live.tsx")],
    target: "browser",
    define: { "process.env.NODE_ENV": '"development"' },
  });
  const [script] = outputs;
  if (script === undefined) throw new Error("The live page has no script");
  return (await script.text()).replaceAll("</script", "<\\/script");
}

function renderPage(
  scheme: "light" | "dark",
  sidebarPx: number,
  content: string,
  script = "",
  scene = "work",
): string {
  return `<!doctype html><html lang="en" data-color-scheme="${scheme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>List parts</title><style>${styles}</style></head><body><div class="flex h-dvh"><div aria-hidden="true" class="shrink-0 bg-sidebar" style="width:${sidebarPx}px"></div><main id="root" data-scene="${scene}" class="min-w-0 flex-1">${content}</main></div>${script === "" ? "" : `<script type="module">${script}</script>`}</body></html>`;
}

const styles = await compileStyles();
const SENT = "Your answer is sent";
const NOT_SENT =
  "Your answer did not go out. Maya Ortiz decided this before you.";

function renderWork(
  scheme: "light" | "dark",
  sidebarPx: number,
  props: Partial<React.ComponentProps<typeof WorkScene>>,
): string {
  return renderPage(
    scheme,
    sidebarPx,
    renderToStaticMarkup(
      <WorkScene
        isPaneOpen={false}
        notice=""
        chips={["#office"]}
        foot="two"
        {...props}
      />,
    ),
  );
}

const pages = (["light", "dark"] as const).flatMap((scheme) =>
  [false, true].map((isPaneOpen) => ({
    scheme,
    isPaneOpen,
    desktop: renderWork(scheme, 264, { isPaneOpen }),
    phone: renderWork(scheme, 0, { isPaneOpen }),
    withNotice: renderWork(scheme, 264, { isPaneOpen, notice: SENT }),
    phoneNotice: renderWork(scheme, 0, { isPaneOpen, notice: NOT_SENT }),
    phoneNoFoot: renderWork(scheme, 0, {
      isPaneOpen,
      notice: SENT,
      chips: [],
      foot: "none",
    }),
    manyChips: renderWork(scheme, 264, {
      isPaneOpen,
      chips: MANY_CHIPS,
    }),
    noChips: renderWork(scheme, 264, { isPaneOpen, chips: [] }),
    wideFoot: renderWork(scheme, 264, { isPaneOpen, foot: "many" }),
    phoneWideFoot: renderWork(scheme, 0, { isPaneOpen, foot: "many" }),
    phoneAnswers: renderPage(scheme, 0, renderToStaticMarkup(<AnswersScene />)),
    withPlot: renderPage(scheme, 264, renderToStaticMarkup(<HomeScene />)),
  })),
);
const liveScript = await bundleLivePage();
const live = renderPage(
  "light",
  264,
  renderToString(
    <WorkScene isPaneOpen={false} notice="" chips={MANY_CHIPS} foot="two" />,
  ),
  liveScript,
);
const liveAnswers = renderPage(
  "light",
  0,
  renderToString(<AnswersScene />),
  liveScript,
  "answers",
);
process.stdout.write(JSON.stringify({ pages, live, liveAnswers }));
