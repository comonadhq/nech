import { expect, test } from "bun:test";
import { createElement } from "react";
import Home from "../src/app/(marketing)/page";
import { PublicPageView } from "../src/components/public-page-view";
import { PUBLIC_PATHS } from "../src/content/registry";
import { publicPage } from "../src/lib/public-page/page";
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
