import { expect, test } from "bun:test";
import { createElement, type ComponentType } from "react";
import Home from "../src/app/(marketing)/page";
import About from "../src/app/about/page";
import { PublicPageView } from "../src/components/public-page-view";
import { PUBLIC_PATHS } from "../src/content/registry";
import { publicPage } from "../src/lib/public-page/page";
import { mainText } from "./page-text";
import { serverHtml } from "./server-html";

test("the company data for search engines has the support address, and no public page shows a personal one", async () => {
  const home = await serverHtml(createElement(Home));
  expect(home).toContain('"email":"support@nech.ai"');
  const pages = await Promise.all(
    PUBLIC_PATHS.filter((path) => path !== "/").map(
      async (path) =>
        [
          path,
          await serverHtml(createElement(PublicPageView, publicPage(path))),
        ] as const,
    ),
  );
  expect(
    [["/", home] as const, ...pages]
      .filter(([, html]) => html.includes("@comonad.co.uk"))
      .map(([path]) => path),
  ).toEqual([]);
});

test.each<[string, ComponentType]>([["the about page", About]])(
  "%s says that a person signs in to Grok, and that only a tool runtime needs a token",
  async (_name, Page) => {
    const text = mainText(await serverHtml(createElement(Page)));
    expect(text).toContain(
      "Grok starts a sign-in when you add Nech as a custom connector on grok.com. A custom tool runtime for Grok uses a bearer personal access token.",
    );
    expect(text).not.toContain("Grok connects with");
  },
);
